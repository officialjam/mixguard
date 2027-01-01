// MixGuard CLI.
//
//   npm run mixguard -- checkup [--chain mainnet|testnet] [--address 0x…]… [--discover] [--blocks N] [--notify]
//   npm run demo                              (testnet: approve → catch → revoke → re-check, one run)
//   npm run mixguard -- demo-setup            (testnet: creates two approvals to revoke)
//   npm run mixguard -- revoke --token WBNB --spender 0x… [--chain testnet]
//   npm run mixguard -- report                (writes reports/ROUTING_REPORT.md)
//   npm run mixguard -- telegram-chats        (finds your TELEGRAM_CHAT_ID)
//   npm run mixguard -- new-burner [--save]   (testnet burner wallet, no network)

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { getAddress, isAddress, maxUint256, parseEther, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { config, logConfig, type ChainKey } from './config.js';
import { SPENDERS, TOKENS, findToken } from './chain/addresses.js';
import { explorerAddress, publicClient } from './chain/clients.js';
import { checkWallets, type ExtraPair } from './checkup/checkup.js';
import { describeError, discoverApprovals, enrichDiscovered } from './checkup/discover.js';
import { fmtAmount, formatCheckup, short, telegramSummary } from './checkup/format.js';
import { sendApprove } from './revoke/approve.js';
import { sendTelegram, telegramChats } from './notify/telegram.js';
import { runReport } from './report/run.js';
import { BypassDetector, nodeSupportsBypassCheck } from './net/bypass.js';
import { allowedHosts, armGuard, blockedAttempts } from './net/guard.js';
import { listFlows, setFlowPhase } from './net/flows.js';
import { startTunnel, stopTunnel } from './tunnel/tunnel.js';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'help';
const has = (name: string) => argv.includes(`--${name}`);
const values = (name: string): string[] => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]!] : []));
const value = (name: string): string | undefined => values(name)[0];
const log = (line = '') => console.log(line);

function chainArg(fallback: ChainKey): ChainKey {
  const c = value('chain') ?? fallback;
  if (c !== 'mainnet' && c !== 'testnet') throw new Error(`--chain must be mainnet or testnet, not "${c}"`);
  return c;
}

function addressArg(raw: string, what: string): Address {
  if (!isAddress(raw, { strict: false })) throw new Error(`${what} is not a valid address: ${raw}`);
  return getAddress(raw);
}

// ---------- bootstrap: detector → tunnel → guard → warm-up ----------
//
// A Nym tunnel cannot be set up twice in one process, and now and then a
// gateway drops the connection or an exit passes no traffic. So if setup or
// the warm-up request fails, the CLI starts itself again as a fresh process
// (new Nym identity, new gateway and exit), up to MAX_ATTEMPTS. This only
// happens before any real request or transaction, so a retry is always safe.

const MAX_ATTEMPTS = 3;
const attempt = Number(process.env.MIXGUARD_ATTEMPT ?? '1');

class BootstrapError extends Error {
  override name = 'BootstrapError';
}

async function bootstrap(warmChain: ChainKey): Promise<{ detector: BypassDetector; setupMs: number }> {
  if (!nodeSupportsBypassCheck()) {
    throw new Error(`Node.js ${process.versions.node} is too old for the bypass check. Install Node 24.2 or newer.`);
  }
  if (attempt === 1) {
    logConfig(log);
    log();
  }
  const detector = new BypassDetector();
  detector.start(); // must subscribe before the tunnel opens its first socket
  log(`Starting the Nym tunnel (usually 4–30 s)${attempt > 1 ? `, attempt ${attempt} of ${MAX_ATTEMPTS}` : ''}…`);
  let setupMs: number;
  try {
    setupMs = await startTunnel({
      preferredIpr: config.preferredIpr,
      onProgress: (ms) => log(`  still connecting… ${Math.round(ms / 1000)} s`),
    });
  } catch (err) {
    throw new BootstrapError(`tunnel setup failed: ${describeError(err)}`);
  }
  detector.setPhase('app');
  setFlowPhase('app');
  armGuard(detector.tunnelHosts());
  log(`Tunnel ready in ${setupMs} ms. Leak guard armed (${allowedHosts().length} tunnel hosts allowed).`);

  // Warm-up and health check: a request that changes no state. If the exit passes
  // no traffic, we find out here, before anything real is sent.
  const t0 = performance.now();
  try {
    await publicClient(warmChain, undefined, undefined, { timeout: 45_000, retryCount: 0 }).request({ method: 'eth_chainId' });
  } catch (err) {
    throw new BootstrapError(`warm-up request through the mixnet failed: ${describeError(err)}`);
  }
  log(`Warm-up eth_chainId on BSC ${warmChain} through the mixnet: ${Math.round(performance.now() - t0)} ms`);
  log();
  return { detector, setupMs };
}

function respawn(nextAttempt: number): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      stdio: 'inherit',
      env: { ...process.env, MIXGUARD_ATTEMPT: String(nextAttempt) },
    });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

function printNetworkSummary(): void {
  const mixnet = listFlows().filter((f) => f.route === 'mixnet' && f.phase === 'app');
  const total = mixnet.reduce((n, f) => n + f.count, 0);
  const hosts = [...new Set(mixnet.map((f) => f.host))];
  log();
  log(`Network: ${total} requests, all through the Nym mixnet (${hosts.join(', ') || 'none'}).`);
  const blocked = blockedAttempts();
  if (blocked.length) log(`Leak guard blocked ${blocked.length} direct request(s): ${blocked.map((b) => b.host).join(', ')}`);
}

// ---------- commands ----------

async function cmdCheckup(): Promise<number> {
  const chain = chainArg('mainnet');
  const raw = values('address').length ? values('address') : config.watchAddresses;
  if (raw.length === 0) throw new Error('No wallet given. Use --address 0x… or set WATCH_ADDRESSES in .env');
  const owners = raw.map((a) => addressArg(a, 'Wallet'));
  await bootstrap(chain);

  const client = publicClient(chain);
  const extras = new Map<string, ExtraPair[]>();
  if (has('discover')) {
    const blocks = BigInt(value('blocks') ?? '20000');
    const providers = config.logsRpcs[chain].map((url) => ({ name: new URL(url).host, client: publicClient(chain, url) }));
    for (const owner of owners) {
      log(`Scanning the last ${blocks} blocks for approvals by ${short(owner)} (eth_getLogs via the mixnet)…`);
      const found = await discoverApprovals(providers, owner, { blocks, tokenAddresses: TOKENS[chain].map((t) => t.address) });
      for (const e of found.errors) log(`  provider declined (${e}); trying another way`);
      if (found.provider) {
        log(
          `  ${found.provider}: blocks ${found.fromBlock}–${found.toBlock}${found.complete ? '' : ` (newest ${found.toBlock - found.fromBlock + 1n} blocks only: request cap reached)`}, ` +
            `${found.requests} request(s), ${found.approvals.length} approval(s) found`,
        );
        if (found.filteredToTokens) log('  note: this provider only allows filtered queries, so unknown tokens were not scanned');
      } else {
        log('  no logs provider answered, so the checkup covers known spenders only');
      }
      const pairs = await enrichDiscovered(client, TOKENS[chain], found.approvals);
      extras.set(owner.toLowerCase(), pairs);
    }
    log();
  }

  log(`Checking ${owners.length} wallet(s) on BSC ${chain} in one Multicall3 call through the mixnet…`);
  const t0 = performance.now();
  const reports = await checkWallets(client, chain, owners, extras);
  log(`Done in ${Math.round(performance.now() - t0)} ms.`);
  log();
  for (const r of reports) {
    for (const line of formatCheckup(r)) log(line);
    log(`  explorer    : ${explorerAddress(chain, r.owner)}`);
    log();
  }

  if (has('notify')) {
    await sendTelegram(telegramSummary(reports));
    log('Sent the summary to Telegram through the mixnet.');
  }
  printNetworkSummary();
  return 0;
}

async function cmdDemoSetup(): Promise<number> {
  const chain: ChainKey = 'testnet';
  if (!config.testnetPrivateKey) throw new Error('TESTNET_PRIVATE_KEY is not set. Run: npm run mixguard -- new-burner --save');
  const token = TOKENS.testnet[0]!;
  const router = SPENDERS.testnet[0]!;
  // A random address nobody holds the key to stands in for a drainer's wallet.
  const fakeDrainer = privateKeyToAccount(generatePrivateKey()).address;
  await bootstrap(chain);

  log(`Demo setup on BSC testnet, from ${privateKeyToAccount(config.testnetPrivateKey).address}`);
  log(`1/2 Unlimited ${token.symbol} approval to ${router.label} (a normal DEX approval)`);
  const a = await sendApprove({ chain, token: token.address, spender: router.address, amount: maxUint256 });
  log(`    ${a.status} in block ${a.blockNumber}: ${a.explorer}`);
  log(`2/2 Unlimited ${token.symbol} approval to ${fakeDrainer} (simulated phishing approval to a plain wallet)`);
  const b = await sendApprove({ chain, token: token.address, spender: fakeDrainer, amount: maxUint256 });
  log(`    ${b.status} in block ${b.blockNumber}: ${b.explorer}`);
  log();
  log('Next:');
  log(`  npm run mixguard -- checkup --chain testnet --address ${a.from} --discover --blocks 2000`);
  log(`  npm run mixguard -- revoke --chain testnet --token ${token.symbol} --spender ${fakeDrainer}`);
  printNetworkSummary();
  return 0;
}

// The whole demo in one run and one tunnel, for the video:
// approve (normal + simulated phishing) → checkup with discovery → revoke CRITICAL → checkup again.
async function cmdDemo(): Promise<number> {
  const chain: ChainKey = 'testnet';
  if (!config.testnetPrivateKey) throw new Error('TESTNET_PRIVATE_KEY is not set. Run: npm run mixguard -- new-burner --save');
  const owner = privateKeyToAccount(config.testnetPrivateKey).address;
  const token = TOKENS.testnet[0]!;
  const router = SPENDERS.testnet[0]!;
  // A random address nobody holds the key to stands in for a drainer's wallet.
  const fakeDrainer = privateKeyToAccount(generatePrivateKey()).address;
  await bootstrap(chain);
  const client = publicClient(chain);

  const balance = await client.getBalance({ address: owner });
  log(`Burner wallet ${owner} holds ${fmtAmount(balance, 18)} test BNB.`);
  if (balance < parseEther('0.001')) throw new Error('Not enough test BNB for gas. Fund the burner wallet on BSC testnet first.');
  log();

  log('STEP 1/4  Create two approvals, both broadcast through the mixnet');
  log(`  a) unlimited ${token.symbol} approval to ${router.label}: a normal DEX approval`);
  const a = await sendApprove({ chain, token: token.address, spender: router.address, amount: maxUint256 });
  log(`     ${a.status}, block ${a.blockNumber}: ${a.explorer}`);
  log(`  b) unlimited ${token.symbol} approval to ${fakeDrainer}: a simulated phishing approval to a plain wallet`);
  const b = await sendApprove({ chain, token: token.address, spender: fakeDrainer, amount: maxUint256 });
  log(`     ${b.status}, block ${b.blockNumber}: ${b.explorer}`);
  log();

  log('STEP 2/4  Checkup with approval discovery');
  const providers = config.logsRpcs[chain].map((url) => ({ name: new URL(url).host, client: publicClient(chain, url) }));
  const tokenAddresses = TOKENS[chain].map((t) => t.address);
  const sameAddress = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
  let found = await discoverApprovals(providers, owner, { blocks: 1_000n, tokenAddresses });
  if (!found.approvals.some((ap) => sameAddress(ap.spender, fakeDrainer))) {
    log('  the logs provider has not indexed the new blocks yet; waiting 8 s and scanning again…');
    await new Promise((r) => setTimeout(r, 8_000));
    found = await discoverApprovals(providers, owner, { blocks: 1_000n, tokenAddresses });
  }
  for (const e of found.errors) log(`  provider declined (${e}); trying another way`);
  log(`  ${found.provider ?? 'no provider'}: ${found.approvals.length} approval event(s) in blocks ${found.fromBlock}–${found.toBlock}`);
  const extras = new Map([[owner.toLowerCase(), await enrichDiscovered(client, TOKENS[chain], found.approvals)]]);
  let [report] = await checkWallets(client, chain, [owner], extras);
  log();
  for (const line of formatCheckup(report!)) log(line);
  log();
  if (config.telegram.token && config.telegram.chatId) {
    await sendTelegram(telegramSummary([report!]));
    log('  summary sent to Telegram through the mixnet');
    log();
  }

  log('STEP 3/4  Revoke every CRITICAL approval, signed locally and broadcast through the mixnet');
  let targets = report!.findings.filter((f) => f.severity === 'critical').map((f) => ({ token: f.token, spender: f.spender }));
  if (targets.length === 0) {
    log('  discovery did not flag the simulated phishing approval, so revoking it by address');
    targets = [{ token, spender: fakeDrainer }];
  }
  for (const t of targets) {
    const r = await sendApprove({ chain, token: t.token.address, spender: t.spender, amount: 0n });
    log(`  revoked ${t.token.symbol} → ${short(t.spender)}: ${r.status}, block ${r.blockNumber}: ${r.explorer}`);
  }
  log();

  log('STEP 4/4  Checkup again');
  [report] = await checkWallets(client, chain, [owner], extras);
  for (const line of formatCheckup(report!)) log(line);
  const stillThere = report!.findings.some((f) => sameAddress(f.spender, fakeDrainer));
  log();
  log(stillThere ? 'The phishing approval is STILL live. Check the revoke transaction.' : 'The phishing approval is gone. Every step above went through the Nym mixnet.');
  printNetworkSummary();
  return stillThere ? 1 : 0;
}

async function cmdRevoke(): Promise<number> {
  const chain = chainArg('testnet');
  const tokenArg = value('token');
  const spenderArg = value('spender');
  if (!tokenArg || !spenderArg) throw new Error('Usage: revoke --token <symbol|address> --spender <address> [--chain testnet]');
  const token = findToken(chain, tokenArg)?.address ?? addressArg(tokenArg, 'Token');
  const spender = addressArg(spenderArg, 'Spender');
  await bootstrap(chain);
  log(`Revoking ${tokenArg} approval for ${spender} on BSC ${chain}…`);
  const r = await sendApprove({ chain, token, spender, amount: 0n });
  log(`Revoke ${r.status} in block ${r.blockNumber}`);
  log(`  ${r.explorer}`);
  printNetworkSummary();
  return r.status === 'success' ? 0 : 1;
}

async function cmdReport(): Promise<number> {
  const { detector, setupMs } = await bootstrap('mainnet');
  const { markdownPath, jsonPath, allPass } = await runReport({ detector, setupMs, log });
  detector.stop();
  log();
  log(`Routing Report written to ${markdownPath} and ${jsonPath}`);
  log(allPass ? 'All parts PASS.' : 'Some parts FAILED. Open the report for details.');
  return allPass ? 0 : 1;
}

async function cmdTelegramChats(): Promise<number> {
  await bootstrap('mainnet');
  const chats = await telegramChats();
  if (chats.length === 0) log('No chats yet. Send any message to your bot in Telegram, then run this again.');
  for (const c of chats) log(`  TELEGRAM_CHAT_ID=${c.id}   (${c.name})`);
  return 0;
}

async function cmdNewBurner(): Promise<number> {
  const key = generatePrivateKey();
  const address = privateKeyToAccount(key).address;
  if (!has('save')) {
    log('New TESTNET burner wallet (never send real funds to it):');
    log(`  address : ${address}`);
    log(`  key     : ${key}`);
    log('Re-run with --save to write the key into .env instead of printing it.');
    return 0;
  }
  const source = existsSync('.env') ? '.env' : '.env.example';
  let text = await readFile(source, 'utf8');
  const current = /^TESTNET_PRIVATE_KEY=(.*)$/m.exec(text)?.[1]?.trim();
  if (current && !has('force')) throw new Error('.env already has a TESTNET_PRIVATE_KEY. Use --force to replace it.');
  text = /^TESTNET_PRIVATE_KEY=.*$/m.test(text)
    ? text.replace(/^TESTNET_PRIVATE_KEY=.*$/m, `TESTNET_PRIVATE_KEY=${key}`)
    : `${text.trimEnd()}\nTESTNET_PRIVATE_KEY=${key}\n`;
  await writeFile('.env', text, { mode: 0o600 });
  log(`Saved a new testnet burner wallet to .env`);
  log(`  address: ${address}`);
  log('Get test BNB for it: https://testnet.bnbchain.org/faucet-smart');
  return 0;
}

function help(): number {
  log(`MixGuard: a private wallet security checkup for BNB Chain over the Nym mixnet

Commands (run with: npm run mixguard -- <command>)
  checkup         Check balances and token approvals. Options:
                    --chain mainnet|testnet   (default mainnet)
                    --address 0x…             (repeatable; default WATCH_ADDRESSES)
                    --discover                also scan recent Approval events for unknown spenders
                    --blocks N                blocks to scan with --discover (default 20000)
                    --notify                  send the summary to Telegram
  demo            Testnet: the whole story in one run (approve, catch, revoke, re-check)
  demo-setup      Testnet only: create a normal and a simulated phishing approval to revoke
  revoke          Revoke an approval: --token <symbol|address> --spender <address> [--chain testnet]
  report          Generate the Routing Report (reports/ROUTING_REPORT.md)
  telegram-chats  Show chat IDs that have messaged your bot
  new-burner      Create a testnet burner wallet (--save writes it to .env)`);
  return 0;
}

const commands: Record<string, () => Promise<number> | number> = {
  checkup: cmdCheckup,
  demo: cmdDemo,
  'demo-setup': cmdDemoSetup,
  revoke: cmdRevoke,
  report: cmdReport,
  'telegram-chats': cmdTelegramChats,
  'new-burner': cmdNewBurner,
  help,
};

let code = 1;
let retry = false;
try {
  const run = commands[command];
  if (!run) {
    help();
    throw new Error(`Unknown command: ${command}`);
  }
  code = await run();
} catch (err) {
  if (err instanceof BootstrapError && attempt < MAX_ATTEMPTS) {
    console.error(`\nNym tunnel problem: ${err.message}`);
    console.error('Nothing was sent. Starting again with a fresh Nym identity, gateway and exit…\n');
    retry = true;
  } else {
    console.error(`\nError: ${err instanceof Error ? err.message : String(err)}`);
    if (err instanceof BootstrapError) console.error(`Gave up after ${MAX_ATTEMPTS} attempts. Nothing was sent over the open internet.`);
    code = 1;
  }
} finally {
  await stopTunnel();
}
if (retry) code = await respawn(attempt + 1);
// In Node, the tunnel keeps timers pending, so exit explicitly.
process.exit(code);
