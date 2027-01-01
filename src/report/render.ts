// Renders the Routing Report as Markdown. Pure: no network, unit-tested.
// Structure follows https://nym.com/docs/developers/routing-report

export interface FlowRow {
  flow: string;
  destination: string;
  route: 'mixnet' | 'clearnet';
  reason: string;
}

export interface LatencyRow {
  flow: string;
  mixnetMs: number[];
  directMs: number[] | null;
  note?: string;
}

export type SourceIp =
  | { ok: true; service: string; mixnetIp: string; directIpShown: string; differ: boolean }
  | { ok: false; error: string };

export interface ReportData {
  generatedAt: string;
  nodeVersion: string;
  mixFetchVersion: string;
  setupMs: number;
  config: { failPolicy: string; coverTraffic: boolean; poisson: boolean; exit: string };
  flows: FlowRow[];
  sourceIp: SourceIp;
  bypass: {
    supported: boolean;
    setupEndpoints: Array<{ endpoint: string; count: number }>;
    appEndpoints: Array<{ endpoint: string; count: number }>;
    appBypassHosts: string[];
    udpSocketsInApp: number;
    guardBlockedInApp: Array<{ host: string; api: string }>;
    leakTest: { guardBlocked: boolean; guardError?: string; detectorCaught: boolean; detectorHost: string };
  };
  latency: LatencyRow[];
  sampleAddress: string;
}

export const DOC_IP = '203.0.113.7';

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export interface Verdicts {
  flows: boolean;
  sourceIp: boolean;
  bypass: boolean;
  leakTest: boolean;
  latency: boolean;
}

export function verdicts(d: ReportData): Verdicts {
  const clearnetWithoutReason = d.flows.some((f) => f.route === 'clearnet' && !f.reason.trim());
  return {
    flows: d.flows.length > 0 && !clearnetWithoutReason,
    sourceIp: d.sourceIp.ok && d.sourceIp.differ,
    bypass: d.bypass.supported && d.bypass.appBypassHosts.length === 0 && d.bypass.guardBlockedInApp.length === 0,
    leakTest: d.bypass.leakTest.guardBlocked && d.bypass.leakTest.detectorCaught,
    latency: d.latency.filter((l) => l.mixnetMs.length > 0 && l.directMs && l.directMs.length > 0).length >= 3,
  };
}

const pass = (ok: boolean) => (ok ? 'PASS' : 'FAIL');

export function renderReport(d: ReportData): string {
  const v = verdicts(d);
  const out: string[] = [];
  const row = (...cells: string[]) => out.push(`| ${cells.join(' | ')} |`);

  out.push('# Routing Report: MixGuard', '');
  out.push(`Generated ${d.generatedAt} by \`npm run report\`. Node ${d.nodeVersion}, @nymproject/mix-fetch ${d.mixFetchVersion}.`);
  out.push(`Tunnel ready after **${d.setupMs} ms** (set up once per process).`, '');
  out.push(
    `Configuration: failure policy **${d.config.failPolicy}**, cover traffic **${d.config.coverTraffic ? 'on' : 'off'}**, ` +
      `Poisson sending **${d.config.poisson ? 'on' : 'off'}**, exit **${d.config.exit}**.`,
    '',
  );

  out.push('## Summary', '');
  row('Part', 'Result');
  row('---', '---');
  row('1. Outbound flows', pass(v.flows));
  row('2. Source IP', pass(v.sourceIp));
  row('3. Bypass check (app flows)', pass(v.bypass));
  row('3b. Deliberate leak caught by guard and detector', pass(v.leakTest));
  row('4. Latency (3+ flows, mixnet vs direct)', pass(v.latency));
  out.push('');

  out.push('## 1. Outbound flows', '');
  row('Flow', 'Destination', 'Route', 'Reason for clearnet');
  row('---', '---', '---', '---');
  for (const f of d.flows) row(f.flow, `\`${f.destination}\``, f.route, f.route === 'clearnet' ? f.reason : '');
  out.push('');
  out.push(
    'Every app request goes through `privateFetch`, which refuses plain `http://` and refuses to run while the tunnel is down. ' +
      'This table is generated from the flow registry that `privateFetch` writes, not written by hand.',
    '',
  );

  out.push('## 2. Source IP seen by an echo service', '');
  if (d.sourceIp.ok) {
    out.push(`Echo service: ${d.sourceIp.service}`, '');
    row('Path', 'IP');
    row('---', '---');
    row('Mixnet', d.sourceIp.differ ? d.sourceIp.mixnetIp : DOC_IP);
    row('Direct', d.sourceIp.directIpShown);
    out.push('');
    out.push(`Result: **${pass(v.sourceIp)}**, ${d.sourceIp.differ ? 'the IPs differ' : 'the IPs are the same'}.`);
    out.push(`The direct IP is replaced with the documentation address ${DOC_IP}. The mixnet IP is a Nym exit gateway's address.`, '');
  } else {
    out.push(`Result: **FAIL**. No echo service answered: ${d.sourceIp.error}`, '');
  }

  out.push('## 3. Bypass check', '');
  out.push('Two layers:', '');
  out.push(
    '- **Enforcement (in-process guard).** After setup, the global `fetch` and `node:http` / `node:https` request functions throw for any host that is not part of the Nym tunnel.',
  );
  out.push(
    '- **Detection (`net.client.socket` diagnostics channel).** Every new TCP client socket is recorded with the phase it opened in. After setup, a connection to a host the tunnel did not use is a bypass.',
    '',
  );
  if (!d.bypass.supported) out.push('**This Node.js version does not publish every socket. The check is not valid on it.**', '');
  out.push('Connections the tunnel made during setup:', '');
  row('Endpoint', 'Connections');
  row('---', '---');
  for (const e of d.bypass.setupEndpoints) row(`\`${e.endpoint}\` (setup)`, String(e.count));
  out.push('');
  out.push('New TCP connections while the app flows ran:', '');
  if (d.bypass.appEndpoints.length === 0) out.push('_None. All app traffic rode the existing gateway connection._', '');
  else {
    row('Endpoint', 'Connections');
    row('---', '---');
    for (const e of d.bypass.appEndpoints) row(`\`${e.endpoint}\` (app)`, String(e.count));
    out.push('');
  }
  out.push(
    `Result: **${pass(v.bypass)}**${
      v.bypass
        ? ', no direct connection to a non-tunnel host, and the guard blocked nothing'
        : `. Bypass hosts: ${d.bypass.appBypassHosts.join(', ') || 'none'}; blocked by guard: ${
            d.bypass.guardBlockedInApp.map((b) => `${b.host} (${b.api})`).join(', ') || 'none'
          }`
    }.`,
  );
  out.push(`UDP sockets opened during the app flows: ${d.bypass.udpSocketsInApp}.`, '');

  out.push('### 3b. Deliberate leak test', '');
  out.push('To prove both layers work, the report then makes two direct requests on purpose:', '');
  row('Test', 'Expected', 'Result');
  row('---', '---', '---');
  row(
    'Direct `fetch()` to `bsc-dataseed.bnbchain.org`',
    'Guard throws before any socket opens',
    d.bypass.leakTest.guardBlocked ? `PASS: blocked (${d.bypass.leakTest.guardError ?? 'LeakError'})` : 'FAIL: not blocked',
  );
  row(
    `Raw TCP socket to \`${d.bypass.leakTest.detectorHost}:443\` (not covered by the guard)`,
    'Detector records the connection',
    d.bypass.leakTest.detectorCaught ? 'PASS: detected' : 'FAIL: not detected',
  );
  out.push('');

  out.push('### Limits of these checks', '');
  out.push('- The detector sees new TCP connections only. A reused keep-alive socket would not show, so the direct baseline runs **after** the app flows and the leak test uses a host the app never contacts.');
  out.push('- No UDP visibility beyond counting `node:dgram` sockets; operating-system DNS lookups do not show.');
  out.push('- Tunnel hosts (the nym-api and the entry gateway) are allowed after setup, so an app request to those hosts would not count as a bypass.');
  out.push('- One thread only. MixGuard keeps all network code on the main thread.');
  out.push('- The guard does not cover raw `node:net` / `node:tls` sockets or WebSockets; the detector does.', '');

  out.push('## 4. Latency', '');
  row('Flow', 'Mixnet median ms', 'Direct median ms', 'Runs (mixnet / direct)');
  row('---', '---', '---', '---');
  for (const l of d.latency) {
    const m = median(l.mixnetMs);
    const dm = l.directMs ? median(l.directMs) : null;
    row(
      l.flow,
      m === null ? 'n/a' : String(m),
      dm === null ? (l.note ?? 'n/a') : String(dm),
      `${l.mixnetMs.join(', ') || '-'} / ${l.directMs ? l.directMs.join(', ') : '-'}`,
    );
  }
  out.push('');
  out.push('Mixnet times include Sphinx mixing delays, Poisson sending and cover traffic, which are the privacy mechanism, not overhead to remove.', '');

  out.push('## What the destinations still see', '');
  out.push('- The RPC node sees which addresses are queried and when, but not who asked.');
  out.push('- Transactions are public on-chain by design.');
  out.push('- Telegram sees the bot token and message text.');
  out.push(`- This report queries the sample address \`${d.sampleAddress}\`, not a personal wallet.`, '');

  return out.join('\n');
}
