// Day-1 spike: can this machine reach BNB Chain through the Nym mixnet?
//
// 1. Brings up the Nym tunnel and times it.
// 2. Asks an echo service for our IP through the mixnet and directly, and compares them.
//    Our real IP is never printed.
// 3. Reads the latest block from BSC mainnet and testnet through the mixnet.
//
// Run:  npm install && npm run spike

import { setupMixTunnel, mixFetch, getTunnelState, disconnectMixTunnel } from '@nymproject/mix-fetch';
import { createPublicClient, http } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';

// The bypass check later in the build needs these Node versions, so insist on them now.
const [major, minor] = process.versions.node.split('.').map(Number);
const nodeOk = major === 22 ? minor >= 17 : major === 24 ? minor >= 2 : major >= 25;
if (!nodeOk) {
  console.error(`Node.js ${process.versions.node} is too old. Install Node 24.2 or newer.`);
  process.exit(2);
}

const ECHO_SERVICES = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://checkip.amazonaws.com',
  'https://ipinfo.io/ip',
  'https://ifconfig.me/ip',
];
const IP_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:.]+$/i;
const RPCS = [
  [bsc, 'https://bsc-dataseed.bnbchain.org'],
  [bscTestnet, 'https://bsc-testnet-dataseed.bnbchain.org'],
];

const elapsed = (start) => Math.round(performance.now() - start);

async function askIp(fetchFn, url, timeoutMs) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  const ip = (await res.text()).trim();
  if (!IP_PATTERN.test(ip)) throw new Error(`${url} did not return an IP address`);
  return ip;
}

async function main() {
  let start = performance.now();
  console.log('Starting the Nym tunnel (this can take 4–30 s)...');
  await setupMixTunnel();
  console.log(`Tunnel ready in ${elapsed(start)} ms:`, await getTunnelState());

  // Source-IP check: use the first echo service that answers through the mixnet, then ask the same one directly.
  // A failure here is reported but does not stop the BSC reads below.
  let echo;
  let mixIp;
  for (const url of ECHO_SERVICES) {
    try {
      start = performance.now();
      mixIp = await askIp(mixFetch, url, 45_000);
      echo = url;
      console.log(`Mixnet exit IP from ${url}: ${mixIp} (${elapsed(start)} ms)`);
      break;
    } catch (err) {
      console.warn(`  ${url} failed through the mixnet: ${err.message}`);
    }
  }
  if (echo) {
    const directIp = await askIp(fetch, echo, 15_000);
    console.log('Direct IP: (hidden)');
    console.log(mixIp !== directIp ? 'PASS: the echo service saw two different IPs' : 'FAIL: same IP both ways');
  } else {
    console.log('FAIL: no echo service answered through the mixnet (this exit may be slow; the CLI retries with a fresh one)');
  }

  // BNB Chain reads through the mixnet.
  for (const [chain, url] of RPCS) {
    const client = createPublicClient({
      chain,
      transport: http(url, { fetchFn: mixFetch, timeout: 60_000 }),
    });
    start = performance.now();
    const block = await client.getBlockNumber();
    console.log(`${chain.name}: latest block ${block} via mixnet (${elapsed(start)} ms)`);
  }
}

try {
  await main();
  await disconnectMixTunnel();
  process.exit(0);
} catch (err) {
  console.error('Spike failed:', err);
  process.exit(1);
}
