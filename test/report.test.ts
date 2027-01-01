import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOC_IP, median, renderReport, verdicts, type ReportData } from '../src/report/render.js';

const REAL_IP = '198.18.0.42';

function fixture(overrides: Partial<ReportData> = {}): ReportData {
  return {
    generatedAt: '2027-01-08T12:00:00.000Z',
    nodeVersion: '24.21.0',
    mixFetchVersion: '3.1.2',
    setupMs: 8_758,
    config: { failPolicy: 'fail-closed', coverTraffic: true, poisson: true, exit: 'automatic discovery' },
    flows: [
      { flow: 'BSC mainnet RPC: eth_blockNumber', destination: 'bsc-dataseed.bnbchain.org', route: 'mixnet', reason: '' },
      { flow: 'Nym topology', destination: 'validator.nymtech.net:443', route: 'clearnet', reason: 'The tunnel itself.' },
    ],
    sourceIp: { ok: true, service: 'https://api.ipify.org', mixnetIp: '198.51.100.24', directIpShown: DOC_IP, differ: true },
    bypass: {
      supported: true,
      setupEndpoints: [{ endpoint: 'validator.nymtech.net:443', count: 3 }],
      appEndpoints: [],
      appBypassHosts: [],
      udpSocketsInApp: 0,
      guardBlockedInApp: [],
      leakTest: { guardBlocked: true, guardError: 'LeakError', detectorCaught: true, detectorHost: 'example.com' },
    },
    latency: [
      { flow: 'a', mixnetMs: [600, 700, 650], directMs: [100, 110, 105] },
      { flow: 'b', mixnetMs: [1500, 1600, 1550], directMs: [100, 120, 110] },
      { flow: 'c', mixnetMs: [800, 900, 850], directMs: [90, 95, 92] },
      { flow: 'tg', mixnetMs: [900, 950, 1000], directMs: null, note: 'not measured on purpose' },
    ],
    sampleAddress: '0x000000000000000000000000000000000000dEaD',
    ...overrides,
  };
}

test('a clean run passes every part and the report has all four sections', () => {
  const d = fixture();
  assert.ok(Object.values(verdicts(d)).every(Boolean));
  const md = renderReport(d);
  for (const h of ['## 1. Outbound flows', '## 2. Source IP', '## 3. Bypass check', '### 3b. Deliberate leak test', '## 4. Latency']) {
    assert.ok(md.includes(h), `missing ${h}`);
  }
  assert.ok(md.includes(`| Direct | ${DOC_IP} |`));
  assert.ok(md.includes('| a | 650 | 105 |'));
});

test('the real IP never appears, even when the mixnet and direct IPs match', () => {
  const d = fixture({ sourceIp: { ok: true, service: 'x', mixnetIp: REAL_IP, directIpShown: DOC_IP, differ: false } });
  const md = renderReport(d);
  assert.ok(!md.includes(REAL_IP));
  assert.equal(verdicts(d).sourceIp, false);
});

test('a bypass or a guard block fails part 3', () => {
  const base = fixture();
  assert.equal(verdicts({ ...base, bypass: { ...base.bypass, appBypassHosts: ['leak.example'] } }).bypass, false);
  assert.equal(verdicts({ ...base, bypass: { ...base.bypass, guardBlockedInApp: [{ host: 'x', api: 'fetch' }] } }).bypass, false);
  assert.equal(verdicts({ ...base, bypass: { ...base.bypass, supported: false } }).bypass, false);
});

test('a clearnet flow without a reason fails part 1', () => {
  const d = fixture({ flows: [{ flow: 'x', destination: 'y', route: 'clearnet', reason: ' ' }] });
  assert.equal(verdicts(d).flows, false);
});

test('latency needs at least three flows with both sides measured', () => {
  const d = fixture();
  assert.equal(verdicts({ ...d, latency: d.latency.slice(0, 2) }).latency, false);
});

test('median', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([]), null);
});
