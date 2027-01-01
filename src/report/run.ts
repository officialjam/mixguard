// Runs the real flows, the deliberate leak test and the clearnet baseline, then
// writes reports/ROUTING_REPORT.md and reports/routing-report.json.
//
// Phase order matters (see Nym's Routing Report guide):
//   setup     → tunnel bootstrap (done by the CLI before this runs)
//   app       → every real flow through the mixnet
//   leaktest  → two deliberate direct requests, to prove guard + detector work
//   baseline  → direct requests for the source-IP and latency comparison,
//               AFTER the app flows so a reused socket cannot hide a leak

import net from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { config } from '../config.js';
import { publicClient } from '../chain/clients.js';
import { checkWallets } from '../checkup/checkup.js';
import { telegramGetMe } from '../notify/telegram.js';
import { privateFetch } from '../net/privateFetch.js';
import { blockedAttempts, directFetch, LeakError, NYM_BOOTSTRAP_HOSTS } from '../net/guard.js';
import { nodeSupportsBypassCheck, type BypassDetector } from '../net/bypass.js';
import { listFlows, setFlowPhase } from '../net/flows.js';
import { DOC_IP, renderReport, verdicts, type FlowRow, type LatencyRow, type ReportData, type SourceIp } from './render.js';

// Several echo services, because one can be slow or blocked from a given exit.
// The /ip paths return a bare IP even to the browser-like User-Agent mix-fetch sends.
const ECHO_SERVICES = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://checkip.amazonaws.com',
  'https://ipinfo.io/ip',
  'https://ifconfig.me/ip',
];
const IP_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i;
const RUNS = 3;
const LEAK_PROBE_HOST = 'example.com';

async function askIp(fetchFn: typeof fetch, url: string, timeoutMs: number): Promise<string> {
  const res = await fetchFn(url, { headers: { accept: 'text/plain' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  const ip = (await res.text()).trim();
  if (!IP_PATTERN.test(ip)) throw new Error(`${url} did not return an IP address`);
  return ip;
}

async function times(fn: () => Promise<unknown>, runs: number, log: (s: string) => void, label: string): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    try {
      await fn();
      out.push(Math.round(performance.now() - t0));
    } catch (err) {
      log(`    ${label} run ${i + 1} failed: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    }
  }
  return out;
}

function rawTcpProbe(host: string, port: number, timeoutMs = 8_000): Promise<void> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = () => {
      socket.destroy();
      resolve();
    };
    socket.once('connect', done);
    socket.once('error', done);
    socket.setTimeout(timeoutMs, done);
  });
}

async function mixFetchVersion(): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile('node_modules/@nymproject/mix-fetch/package.json', 'utf8')) as { version: string };
    return pkg.version;
  } catch {
    return 'unknown';
  }
}

function describeHost(host: string): string {
  if (host === new URL(config.rpc.mainnet).host) return 'BSC mainnet RPC';
  if (host === new URL(config.rpc.testnet).host) return 'BSC testnet RPC';
  if ([...config.logsRpcs.mainnet, ...config.logsRpcs.testnet].some((u) => new URL(u).host === host)) return 'Logs RPC (approval discovery)';
  if (host === 'api.telegram.org') return 'Telegram Bot API';
  if (ECHO_SERVICES.some((u) => new URL(u).host === host)) return 'Echo service (source-IP check)';
  return host;
}

export async function runReport(opts: {
  detector: BypassDetector;
  setupMs: number;
  log?: (line: string) => void;
}): Promise<{ markdownPath: string; jsonPath: string; data: ReportData; allPass: boolean }> {
  const { detector, setupMs } = opts;
  const log = opts.log ?? console.log;
  const sample = config.reportSampleAddress;

  // ---------- app phase: real flows through the mixnet ----------
  detector.setPhase('app');
  setFlowPhase('app');
  const blockedBefore = blockedAttempts().length;

  const mm = publicClient('mainnet');
  const tt = publicClient('testnet');
  const flows: Array<{ name: string; mix: () => Promise<unknown>; direct: (() => Promise<unknown>) | null; note?: string }> = [];

  const md = publicClient('mainnet', config.rpc.mainnet, directFetch);
  const td = publicClient('testnet', config.rpc.testnet, directFetch);
  flows.push({
    name: 'BSC mainnet: latest block (eth_blockNumber)',
    mix: () => mm.getBlockNumber({ cacheTime: 0 }),
    direct: () => md.getBlockNumber({ cacheTime: 0 }),
  });
  flows.push({
    name: 'BSC mainnet: full checkup in one Multicall3 eth_call (8 tokens × 7 spenders)',
    mix: () => checkWallets(mm, 'mainnet', [sample]),
    direct: () => checkWallets(md, 'mainnet', [sample]),
  });
  flows.push({
    name: 'BSC testnet: balance (eth_getBalance)',
    mix: () => tt.getBalance({ address: sample }),
    direct: () => td.getBalance({ address: sample }),
  });
  flows.push({
    name: 'BSC testnet: gas price (eth_gasPrice)',
    mix: () => tt.getGasPrice(),
    direct: () => td.getGasPrice(),
  });
  if (config.telegram.token) {
    flows.push({
      name: 'Telegram: getMe',
      mix: () => telegramGetMe(),
      direct: null,
      note: 'not measured on purpose: a direct call would tie the bot to our IP',
    });
  }

  const latency: LatencyRow[] = [];
  log('Part 4 (mixnet side): timing each flow 3 times through the mixnet…');
  for (const f of flows) {
    const mixnetMs = await times(f.mix, RUNS, log, f.name);
    log(`  ${f.name}: ${mixnetMs.join(', ')} ms`);
    latency.push({ flow: f.name, mixnetMs, directMs: null, note: f.note });
  }

  log('Part 2 (mixnet side): asking an echo service for our IP through the mixnet…');
  let echoService: string | null = null;
  let mixnetIp = '';
  let echoError = '';
  for (const url of ECHO_SERVICES) {
    try {
      mixnetIp = await askIp(privateFetch, url, 45_000);
      echoService = url;
      log(`  ${url} saw ${mixnetIp}`);
      break;
    } catch (err) {
      echoError = err instanceof Error ? err.message : String(err);
      log(`  ${url} failed through the mixnet: ${echoError}`);
    }
  }

  const guardBlockedInApp = blockedAttempts()
    .slice(blockedBefore)
    .map(({ host, api }) => ({ host, api }));
  const appBypassHosts = detector.bypassHosts('app', NYM_BOOTSTRAP_HOSTS);
  const appEndpoints = detector.summary('app');
  const udpSocketsInApp = detector.udpSockets('app');

  // ---------- leaktest phase ----------
  log('Part 3b: deliberate leak test…');
  detector.setPhase('leaktest');
  setFlowPhase('leaktest');
  let guardBlocked = false;
  let guardError: string | undefined;
  try {
    await globalThis.fetch(config.rpc.mainnet, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
  } catch (err) {
    guardBlocked = err instanceof LeakError;
    guardError = err instanceof Error ? err.name : String(err);
  }
  log(`  direct fetch(): ${guardBlocked ? 'blocked by the guard' : 'NOT blocked'}`);
  await rawTcpProbe(LEAK_PROBE_HOST, 443);
  const detectorCaught = detector.records().some((r) => r.phase === 'leaktest' && r.host === LEAK_PROBE_HOST);
  log(`  raw TCP socket to ${LEAK_PROBE_HOST}: ${detectorCaught ? 'detected' : 'NOT detected'}`);

  // ---------- baseline phase: direct, after the app flows ----------
  detector.setPhase('baseline');
  setFlowPhase('baseline');
  let sourceIp: SourceIp;
  if (echoService) {
    try {
      const directIp = await askIp(directFetch, echoService, 15_000);
      sourceIp = { ok: true, service: echoService, mixnetIp, directIpShown: DOC_IP, differ: directIp !== mixnetIp };
    } catch (err) {
      sourceIp = { ok: false, error: `direct request failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  } else {
    sourceIp = { ok: false, error: echoError || 'no echo service answered' };
  }

  log('Part 4 (direct side): timing the same flows without the mixnet…');
  for (let i = 0; i < flows.length; i++) {
    const f = flows[i]!;
    if (!f.direct) continue;
    const directMs = await times(f.direct, RUNS, log, `${f.name} (direct)`);
    latency[i]!.directMs = directMs;
    log(`  ${f.name}: ${directMs.join(', ')} ms`);
  }
  detector.setPhase('done');
  setFlowPhase('done');

  // ---------- Part 1: flow table from what actually happened ----------
  const rows: FlowRow[] = [];
  const byHost = new Map<string, Set<string>>();
  for (const f of listFlows().filter((x) => x.phase === 'app' && x.route === 'mixnet')) {
    const labels = byHost.get(f.host) ?? new Set<string>();
    labels.add(f.label);
    byHost.set(f.host, labels);
  }
  for (const [host, labels] of byHost) {
    rows.push({ flow: `${describeHost(host)}: ${[...labels].join(', ')}`, destination: host, route: 'mixnet', reason: '' });
  }
  rows.push({ flow: 'DNS for the hosts above', destination: 'resolved inside the tunnel', route: 'mixnet', reason: '' });
  for (const e of detector.summary('setup')) {
    const port = e.endpoint.split(':').pop();
    rows.push(
      port === '443'
        ? {
            flow: 'Nym topology and exit discovery (nym-api)',
            destination: e.endpoint,
            route: 'clearnet',
            reason: 'The tunnel itself: the client needs the topology before it can send a packet into the mixnet.',
          }
        : {
            flow: 'Nym entry gateway (WebSocket)',
            destination: e.endpoint,
            route: 'clearnet',
            reason: 'The tunnel itself: carries the mixnet packets. Sees our IP, not our destinations.',
          },
    );
  }
  rows.push({
    flow: 'Leak test: direct fetch() (report only)',
    destination: new URL(config.rpc.mainnet).host,
    route: 'clearnet',
    reason: 'Deliberate, to prove the guard blocks it. No socket is opened.',
  });
  rows.push({
    flow: 'Leak test: raw TCP socket (report only)',
    destination: `${LEAK_PROBE_HOST}:443`,
    route: 'clearnet',
    reason: 'Deliberate, to prove the detector catches it. No data is sent.',
  });
  if (echoService) {
    rows.push({
      flow: 'Source-IP baseline (report only)',
      destination: new URL(echoService).host,
      route: 'clearnet',
      reason: 'Direct side of the source-IP comparison. Runs after the app flows.',
    });
  }
  rows.push({
    flow: 'Latency baseline (report only)',
    destination: `${new URL(config.rpc.mainnet).host}, ${new URL(config.rpc.testnet).host}`,
    route: 'clearnet',
    reason: 'Direct side of the latency comparison. Runs after the app flows.',
  });

  const data: ReportData = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.versions.node,
    mixFetchVersion: await mixFetchVersion(),
    setupMs,
    config: {
      failPolicy: 'fail-closed',
      coverTraffic: true,
      poisson: true,
      exit: config.preferredIpr ? 'pinned' : 'automatic discovery',
    },
    flows: rows,
    sourceIp,
    bypass: {
      supported: nodeSupportsBypassCheck(),
      setupEndpoints: detector.summary('setup'),
      appEndpoints,
      appBypassHosts,
      udpSocketsInApp,
      guardBlockedInApp,
      leakTest: { guardBlocked, guardError, detectorCaught, detectorHost: LEAK_PROBE_HOST },
    },
    latency,
    sampleAddress: sample,
  };

  await mkdir('reports', { recursive: true });
  const markdownPath = 'reports/ROUTING_REPORT.md';
  const jsonPath = 'reports/routing-report.json';
  await writeFile(markdownPath, renderReport(data));
  await writeFile(jsonPath, `${JSON.stringify(data, null, 2)}\n`);
  const v = verdicts(data);
  return { markdownPath, jsonPath, data, allPass: Object.values(v).every(Boolean) };
}
