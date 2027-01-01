// Fail-closed behaviour, the leak guard and the bypass detector, all offline.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { request as namedHttpsRequest } from 'node:https';
import { privateFetch, InsecureUrlError } from '../src/net/privateFetch.js';
import { TunnelDownError, __setStatusForTests } from '../src/tunnel/tunnel.js';
import { armGuard, disarmGuard, LeakError, blockedAttempts } from '../src/net/guard.js';
import { BypassDetector, nodeSupportsBypassCheck } from '../src/net/bypass.js';
import { labelFromRequest, listFlows, resetFlows } from '../src/net/flows.js';

test('privateFetch fails closed when the tunnel is down, and never touches global fetch', async () => {
  const realFetch = globalThis.fetch;
  let directCalls = 0;
  globalThis.fetch = (async () => {
    directCalls += 1;
    return new Response('leaked');
  }) as typeof fetch;
  try {
    for (const status of ['down', 'failed', 'starting'] as const) {
      __setStatusForTests(status);
      await assert.rejects(privateFetch('https://bsc-dataseed.bnbchain.org'), TunnelDownError);
    }
    assert.equal(directCalls, 0, 'no clearnet fallback');
  } finally {
    globalThis.fetch = realFetch;
    __setStatusForTests('down');
  }
});

test('privateFetch refuses plain http even before checking the tunnel', async () => {
  await assert.rejects(privateFetch('http://example.com'), InsecureUrlError);
});

test('flow labels name the JSON-RPC method and never include the Telegram bot token', () => {
  const rpc = new URL('https://bsc-dataseed.bnbchain.org');
  assert.equal(labelFromRequest(rpc, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [] })), 'eth_call');
  assert.equal(
    labelFromRequest(rpc, JSON.stringify([{ method: 'eth_call' }, { method: 'eth_call' }, { method: 'eth_chainId' }])),
    'batch[3] eth_call,eth_chainId',
  );
  const tg = labelFromRequest(new URL('https://api.telegram.org/bot123456:SECRET-token/sendMessage'), '{}');
  assert.equal(tg, 'telegram sendMessage');
  assert.ok(!tg.includes('SECRET'));
});

test('guard blocks fetch, http and https to non-tunnel hosts, including named ESM imports', async () => {
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as net.AddressInfo;
  armGuard(['127.0.0.1']);
  try {
    await assert.rejects(globalThis.fetch('https://bsc-dataseed.bnbchain.org'), LeakError);
    assert.throws(() => http.get('http://leak.example/'), LeakError);
    assert.throws(() => namedHttpsRequest('https://leak.example/'), LeakError);
    // An allowed (tunnel) host still works.
    const res = await globalThis.fetch(`http://127.0.0.1:${port}/`);
    assert.equal(await res.text(), 'ok');
    // Tunnel bootstrap hosts are always allowed.
    assert.ok(!blockedAttempts().some((b) => b.host === 'validator.nymtech.net'));
    assert.deepEqual(
      blockedAttempts().map((b) => b.host),
      ['bsc-dataseed.bnbchain.org', 'leak.example', 'leak.example'],
    );
  } finally {
    disarmGuard();
    server.close();
  }
});

test('bypass detector records a new TCP connection after setup as a bypass', async () => {
  const server = net.createServer((s) => s.end());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as net.AddressInfo;
  const detector = new BypassDetector();
  detector.start();
  try {
    detector.setPhase('app');
    await new Promise<void>((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => {
        s.destroy();
        resolve();
      });
    });
    assert.deepEqual(detector.bypassHosts('app'), ['127.0.0.1']);
    assert.deepEqual(detector.bypassHosts('app', ['127.0.0.1']), []);
    assert.equal(detector.summary('app')[0]?.count, 1);
  } finally {
    detector.stop();
    server.close();
  }
});

test('Node version gate for the bypass check matches Nym guidance', () => {
  assert.equal(nodeSupportsBypassCheck('22.16.0'), false);
  assert.equal(nodeSupportsBypassCheck('22.17.0'), true);
  assert.equal(nodeSupportsBypassCheck('24.1.0'), false);
  assert.equal(nodeSupportsBypassCheck('24.2.0'), true);
  assert.equal(nodeSupportsBypassCheck('26.0.0'), true);
});

test('flow registry starts empty in tests', () => {
  resetFlows();
  assert.equal(listFlows().length, 0);
});
