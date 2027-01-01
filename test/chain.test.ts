// Address lists, log parsing and the batched checkup, offline with a fake client.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAddress, keccak256, maxUint256, pad, toBytes, type Address, type Hex } from 'viem';
import { MULTICALL3, SPENDERS, TOKENS } from '../src/chain/addresses.js';
import { APPROVAL_TOPIC, parseApprovalLogs } from '../src/checkup/discover.js';
import { checkWallets } from '../src/checkup/checkup.js';
import type { BscClient } from '../src/chain/clients.js';

test('every hard-coded address has a valid EIP-55 checksum', () => {
  const all = [MULTICALL3, ...Object.values(TOKENS).flat().map((t) => t.address), ...Object.values(SPENDERS).flat().map((s) => s.address)];
  for (const a of all) assert.ok(isAddress(a, { strict: true }), `bad checksum: ${a}`);
});

test('APPROVAL_TOPIC is keccak256 of the ERC-20 Approval signature', () => {
  assert.equal(APPROVAL_TOPIC, keccak256(toBytes('Approval(address,address,uint256)')));
});

test('parseApprovalLogs keeps ERC-20 approvals, drops ERC-721 ones, and keeps the latest per pair', () => {
  const owner = pad('0x1111111111111111111111111111111111111111' as Hex, { size: 32 });
  const spender = pad('0x2222222222222222222222222222222222222222' as Hex, { size: 32 });
  const token = '0x3333333333333333333333333333333333333333' as Address;
  const logs = [
    { address: token, topics: [APPROVAL_TOPIC, owner, spender], blockNumber: '0x10' as Hex },
    { address: token, topics: [APPROVAL_TOPIC, owner, spender], blockNumber: '0x20' as Hex },
    { address: token, topics: [APPROVAL_TOPIC, owner, spender, pad('0x01', { size: 32 })], blockNumber: '0x30' as Hex },
  ];
  const parsed = parseApprovalLogs(logs);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.block, 0x20n);
  assert.equal(parsed[0]!.spender.toLowerCase(), '0x2222222222222222222222222222222222222222');
});

test('checkup reads everything in ONE multicall and ranks the riskiest approval first', async () => {
  const owner = '0x000000000000000000000000000000000000dEaD' as Address;
  const usdt = TOKENS.mainnet.find((t) => t.symbol === 'USDT')!;
  const v2 = SPENDERS.mainnet[0]!;
  const permit2 = SPENDERS.mainnet.find((s) => s.label.includes('Permit2'))!;
  let calls = 0;
  let callCount = 0;
  const fake = {
    multicall: async ({ contracts }: { contracts: Array<{ functionName: string; address: Address; args: Address[] }> }) => {
      calls += 1;
      callCount = contracts.length;
      return contracts.map((c) => {
        if (c.functionName === 'getEthBalance') return { status: 'success', result: 10n ** 18n };
        if (c.functionName === 'balanceOf') return { status: 'success', result: c.address === usdt.address ? 50n * 10n ** 18n : 0n };
        if (c.functionName === 'allowance') {
          if (c.address === usdt.address && c.args[1] === v2.address) return { status: 'success', result: maxUint256 };
          if (c.address === usdt.address && c.args[1] === permit2.address) return { status: 'success', result: 10n ** 18n };
          return { status: 'success', result: 0n };
        }
        return { status: 'failure', error: new Error('unexpected') };
      });
    },
  } as unknown as BscClient;

  const [r] = await checkWallets(fake, 'mainnet', [owner]);
  assert.equal(calls, 1, 'one round trip');
  assert.equal(callCount, 1 + TOKENS.mainnet.length + TOKENS.mainnet.length * SPENDERS.mainnet.length);
  assert.equal(r!.native, 10n ** 18n);
  assert.equal(r!.findings.length, 2);
  assert.equal(r!.findings[0]!.severity, 'high');
  assert.equal(r!.findings[0]!.spenderLabel, v2.label);
  assert.equal(r!.findings[1]!.severity, 'low');
});

test('checkup flags a discovered approval to a plain wallet as CRITICAL', async () => {
  const owner = '0x000000000000000000000000000000000000dEaD' as Address;
  const wbnb = TOKENS.testnet[0]!;
  const drainer = '0x4444444444444444444444444444444444444444' as Address;
  const fake = {
    multicall: async ({ contracts }: { contracts: Array<{ functionName: string; args: Address[] }> }) =>
      contracts.map((c) => {
        if (c.functionName === 'allowance' && c.args[1] === drainer) return { status: 'success', result: maxUint256 };
        return { status: 'success', result: 0n };
      }),
  } as unknown as BscClient;
  const extras = new Map([[owner.toLowerCase(), [{ token: wbnb, spender: drainer, spenderIsContract: false }]]]);
  const [r] = await checkWallets(fake, 'testnet', [owner], extras);
  assert.equal(r!.findings.length, 1);
  assert.equal(r!.findings[0]!.severity, 'critical');
  assert.equal(r!.findings[0]!.spenderLabel, 'Unknown spender');
});

test('discovery halves the block range when a provider says it is too wide', async () => {
  const { discoverApprovals } = await import('../src/checkup/discover.js');
  const seen: number[] = [];
  const fake = {
    getBlockNumber: async () => 9_999n,
    request: async ({ params }: { params: Array<{ fromBlock: Hex; toBlock: Hex }> }) => {
      const span = Number(BigInt(params[0]!.toBlock) - BigInt(params[0]!.fromBlock)) + 1;
      seen.push(span);
      if (span > 2_500) throw Object.assign(new Error('RPC Request failed.'), { shortMessage: 'RPC Request failed.', details: 'block range too large' });
      return [];
    },
  } as unknown as BscClient;
  const r = await discoverApprovals([{ name: 'fake', client: fake }], '0x000000000000000000000000000000000000dEaD', { blocks: 10_000n, chunk: 5_000n });
  assert.equal(r.provider, 'fake');
  assert.equal(r.finalChunk, 2_500n);
  assert.equal(r.fromBlock, 0n);
  assert.deepEqual(seen, [5_000, 2_500, 2_500, 2_500, 2_500]);
  assert.deepEqual(r.errors, []);
});

test('discovery falls back to the next provider and reports why the first failed', async () => {
  const { discoverApprovals } = await import('../src/checkup/discover.js');
  const broken = { getBlockNumber: async () => { throw Object.assign(new Error('x'), { shortMessage: 'RPC Request failed.', details: 'method not allowed' }); } } as unknown as BscClient;
  const ok = { getBlockNumber: async () => 100n, request: async () => [] } as unknown as BscClient;
  const r = await discoverApprovals([{ name: 'a', client: broken }, { name: 'b', client: ok }], '0x000000000000000000000000000000000000dEaD', { blocks: 50n });
  assert.equal(r.provider, 'b');
  assert.deepEqual(r.errors, ['a: RPC Request failed.: method not allowed']);
});

test('discovery returns a clean empty result when every provider fails', async () => {
  const { discoverApprovals } = await import('../src/checkup/discover.js');
  const broken = { getBlockNumber: async () => { throw new Error('offline'); } } as unknown as BscClient;
  const r = await discoverApprovals([{ name: 'a', client: broken }], '0x000000000000000000000000000000000000dEaD');
  assert.equal(r.provider, null);
  assert.equal(r.approvals.length, 0);
  assert.equal(r.errors.length, 1);
});

test('discovery retries with a token filter when the provider demands an address', async () => {
  const { discoverApprovals } = await import('../src/checkup/discover.js');
  const calls: Array<{ address?: unknown }> = [];
  const fake = {
    getBlockNumber: async () => 999n,
    request: async ({ params }: { params: Array<{ address?: unknown }> }) => {
      calls.push(params[0]!);
      if (!params[0]!.address) {
        throw Object.assign(new Error('x'), { shortMessage: 'RPC Request failed.', details: 'Please specify an address in your request' });
      }
      return [];
    },
  } as unknown as BscClient;
  const tokens = TOKENS.mainnet.map((t) => t.address);
  const r = await discoverApprovals([{ name: 'publicnode', client: fake }], '0x000000000000000000000000000000000000dEaD', {
    blocks: 1_000n,
    tokenAddresses: tokens,
  });
  assert.equal(r.provider, 'publicnode (tracked tokens only)');
  assert.equal(r.filteredToTokens, true);
  assert.equal(r.complete, true);
  assert.deepEqual(calls.at(-1)!.address, tokens);
});

test('discovery uses the block limit the provider states, and the request cap keeps the newest blocks', async () => {
  const { discoverApprovals, statedBlockLimit } = await import('../src/checkup/discover.js');
  assert.equal(statedBlockLimit('ranges over 100 blocks are not supported on free plan'), 100n);
  assert.equal(statedBlockLimit('exceed maximum block range: 5000'), 5000n);
  assert.equal(statedBlockLimit('something else'), null);
  const spans: Array<[bigint, bigint]> = [];
  const fake = {
    getBlockNumber: async () => 10_000n,
    request: async ({ params }: { params: Array<{ fromBlock: Hex; toBlock: Hex }> }) => {
      const from = BigInt(params[0]!.fromBlock);
      const to = BigInt(params[0]!.toBlock);
      if (to - from + 1n > 100n) {
        throw Object.assign(new Error('x'), { shortMessage: 'RPC Request failed.', details: 'ranges over 100 blocks are not supported on free plan' });
      }
      spans.push([from, to]);
      return [];
    },
  } as unknown as BscClient;
  const r = await discoverApprovals([{ name: 'drpc', client: fake }], '0x000000000000000000000000000000000000dEaD', {
    blocks: 5_000n,
    maxRequests: 5,
  });
  assert.equal(r.finalChunk, 100n);
  assert.equal(r.complete, false);
  assert.equal(r.toBlock, 10_000n);
  assert.deepEqual(spans[0], [9_901n, 10_000n], 'newest blocks first');
  assert.equal(r.fromBlock, spans.at(-1)![0]);
});
