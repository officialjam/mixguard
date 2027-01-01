// The wallet checkup. Everything for every wallet is read in ONE Multicall3
// eth_call: native balance, token balances and every (token, spender) allowance.
// Over the mixnet each round trip costs 0.6–2.6 s, so batching is what makes
// the checkup usable.

import { erc20Abi, type Address } from 'viem';
import { MULTICALL3, SPENDERS, TOKENS, spenderLabel, type TokenInfo } from '../chain/addresses.js';
import type { BscClient } from '../chain/clients.js';
import type { ChainKey } from '../config.js';
import { assessApproval, rank, type Severity } from './risk.js';

export const multicall3Abi = [
  {
    type: 'function',
    name: 'getEthBalance',
    stateMutability: 'view',
    inputs: [{ name: 'addr', type: 'address' }],
    outputs: [{ name: 'balance', type: 'uint256' }],
  },
] as const;

/** A (token, spender) pair found outside the known lists, e.g. by log discovery. */
export interface ExtraPair {
  token: TokenInfo;
  spender: Address;
  spenderIsContract?: boolean;
}

export interface Finding {
  token: TokenInfo;
  spender: Address;
  spenderLabel: string;
  known: boolean;
  spenderIsContract?: boolean;
  amount: bigint;
  balance: bigint;
  severity: Severity;
  unlimited: boolean;
  reasons: string[];
}

export interface WalletCheckup {
  owner: Address;
  chain: ChainKey;
  native: bigint | null;
  balances: Array<{ token: TokenInfo; balance: bigint }>;
  findings: Finding[];
  pairsChecked: number;
  failedCalls: number;
}

type Meta =
  | { kind: 'native'; owner: Address }
  | { kind: 'balance'; owner: Address; token: TokenInfo }
  | { kind: 'allowance'; owner: Address; token: TokenInfo; spender: Address; known: boolean; spenderIsContract?: boolean };

type CallResult = { status: 'success'; result: unknown } | { status: 'failure'; error: unknown };

const lower = (a: string) => a.toLowerCase();

export async function checkWallets(
  client: BscClient,
  chain: ChainKey,
  owners: Address[],
  extraPairs: Map<string, ExtraPair[]> = new Map(),
): Promise<WalletCheckup[]> {
  const contracts: unknown[] = [];
  const meta: Meta[] = [];

  for (const owner of owners) {
    contracts.push({ address: MULTICALL3, abi: multicall3Abi, functionName: 'getEthBalance', args: [owner] });
    meta.push({ kind: 'native', owner });

    const extras = extraPairs.get(lower(owner)) ?? [];
    const tokens = [...TOKENS[chain]];
    for (const pair of extras) {
      if (!tokens.some((t) => lower(t.address) === lower(pair.token.address))) tokens.push(pair.token);
    }
    for (const token of tokens) {
      contracts.push({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
      meta.push({ kind: 'balance', owner, token });
    }

    const seen = new Set<string>();
    for (const token of TOKENS[chain]) {
      for (const spender of SPENDERS[chain]) {
        seen.add(`${lower(token.address)}|${lower(spender.address)}`);
        contracts.push({ address: token.address, abi: erc20Abi, functionName: 'allowance', args: [owner, spender.address] });
        meta.push({ kind: 'allowance', owner, token, spender: spender.address, known: true });
      }
    }
    for (const pair of extras) {
      const key = `${lower(pair.token.address)}|${lower(pair.spender)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      contracts.push({ address: pair.token.address, abi: erc20Abi, functionName: 'allowance', args: [owner, pair.spender] });
      meta.push({
        kind: 'allowance',
        owner,
        token: pair.token,
        spender: pair.spender,
        known: spenderLabel(chain, pair.spender) !== undefined,
        spenderIsContract: pair.spenderIsContract,
      });
    }
  }

  // batchSize 0: one eth_call for everything, however many calls it holds.
  const results = (await client.multicall({
    contracts: contracts as never,
    allowFailure: true,
    batchSize: 0,
  })) as CallResult[];

  const byOwner = new Map<string, WalletCheckup>();
  for (const owner of owners) {
    byOwner.set(lower(owner), { owner, chain, native: null, balances: [], findings: [], pairsChecked: 0, failedCalls: 0 });
  }

  // Balances first, so approvals can be judged against them.
  meta.forEach((m, i) => {
    const r = results[i]!;
    const report = byOwner.get(lower(m.owner))!;
    if (r.status === 'failure') {
      report.failedCalls += 1;
      return;
    }
    if (m.kind === 'native') report.native = r.result as bigint;
    if (m.kind === 'balance') report.balances.push({ token: m.token, balance: r.result as bigint });
  });

  meta.forEach((m, i) => {
    if (m.kind !== 'allowance') return;
    const r = results[i]!;
    const report = byOwner.get(lower(m.owner))!;
    report.pairsChecked += 1;
    if (r.status === 'failure') return;
    const amount = r.result as bigint;
    const balance = report.balances.find((b) => lower(b.token.address) === lower(m.token.address))?.balance ?? 0n;
    const assessment = assessApproval({ amount, balance, knownSpender: m.known, spenderIsContract: m.spenderIsContract });
    if (!assessment) return;
    report.findings.push({
      token: m.token,
      spender: m.spender,
      spenderLabel: spenderLabel(chain, m.spender) ?? 'Unknown spender',
      known: m.known,
      spenderIsContract: m.spenderIsContract,
      amount,
      balance,
      ...assessment,
    });
  });

  for (const report of byOwner.values()) {
    report.findings.sort((a, b) => rank(b.severity) - rank(a.severity));
  }
  return owners.map((o) => byOwner.get(lower(o))!);
}
