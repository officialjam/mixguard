// Approval discovery: finds approvals to spenders that are NOT on the known
// list, by scanning recent ERC-20 Approval events for the wallet. This is how
// MixGuard catches a phishing approval to an unknown contract or wallet.
//
// The public BNB Chain mainnet dataseed endpoints disable eth_getLogs, so this
// tries the providers in config.logsRpcs in order, all through the mixnet.
// Providers cap the block range of one eth_getLogs call at different sizes, so
// the range halves whenever a provider says it is too wide.

import { erc20Abi, getAddress, pad, toHex, type Address, type Hex } from 'viem';
import type { TokenInfo } from '../chain/addresses.js';
import type { BscClient } from '../chain/clients.js';
import type { ExtraPair } from './checkup.js';

/** keccak256("Approval(address,address,uint256)"), checked in the tests. */
export const APPROVAL_TOPIC: Hex = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';

export interface DiscoveredApproval {
  token: Address;
  spender: Address;
  block: bigint;
}

export interface DiscoveryResult {
  /** The provider that answered, or null if none did. */
  provider: string | null;
  /** Oldest and newest block actually scanned. */
  fromBlock: bigint;
  toBlock: bigint;
  /** False when the request cap stopped the scan before the full window. */
  complete: boolean;
  /** True when the provider required a contract filter, so only tracked tokens were scanned. */
  filteredToTokens: boolean;
  approvals: DiscoveredApproval[];
  requests: number;
  finalChunk: bigint;
  /** One line per provider attempt that failed. */
  errors: string[];
}

export interface LogsProvider {
  name: string;
  client: BscClient;
}

interface RawLog {
  address: Address;
  topics: Hex[];
  blockNumber: Hex | null;
}

/** The most useful one-line description of a viem or fetch error. */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const e = err as Error & { shortMessage?: string; details?: string };
  const parts = [e.shortMessage, e.details].filter((p): p is string => Boolean(p && p.trim()));
  const text = parts.length ? [...new Set(parts)].join(': ') : e.message;
  return text.split('\n')[0]!.slice(0, 240);
}

const RANGE_ERROR = /range|limit|too (large|many|wide|big)|exceed|more than|max(imum)? (block|result)/i;
const NEEDS_ADDRESS = /specify an address|address (is )?required|must (specify|include|provide) (an |a contract )?address/i;
const MIN_CHUNK = 100n;

/** The block limit a provider states in its error, e.g. "ranges over 100 blocks" → 100. */
export function statedBlockLimit(message: string): bigint | null {
  const m = /(\d{2,7})\s*blocks?/i.exec(message) ?? /(?:range|limit)[^\d]{0,30}(\d{2,7})/i.exec(message);
  return m ? BigInt(m[1]!) : null;
}

class ScanError extends Error {
  constructor(
    message: string,
    readonly needsAddress: boolean,
  ) {
    super(message);
  }
}

export function parseApprovalLogs(logs: RawLog[]): DiscoveredApproval[] {
  const latest = new Map<string, DiscoveredApproval>();
  for (const log of logs) {
    // ERC-20 Approval has 3 topics. ERC-721 Approval shares topic0 but has 4 (tokenId is indexed).
    if (log.topics.length !== 3 || log.topics[0]?.toLowerCase() !== APPROVAL_TOPIC) continue;
    const spender = getAddress(`0x${log.topics[2]!.slice(26)}`);
    const token = getAddress(log.address);
    const block = log.blockNumber ? BigInt(log.blockNumber) : 0n;
    const key = `${token}|${spender}`;
    const prev = latest.get(key);
    if (!prev || block >= prev.block) latest.set(key, { token, spender, block });
  }
  return [...latest.values()];
}

/** Scans newest → oldest, so the most recent approvals are covered even if the request cap stops the scan early. */
async function scanWith(
  client: BscClient,
  owner: Address,
  blocks: bigint,
  startChunk: bigint,
  maxRequests: number,
  addresses?: Address[],
) {
  const toBlock = await client.getBlockNumber({ cacheTime: 0 });
  const floor = toBlock >= blocks ? toBlock - blocks + 1n : 0n;
  const topics = [APPROVAL_TOPIC, pad(owner.toLowerCase() as Hex, { size: 32 })];
  const logs: RawLog[] = [];
  let chunk = startChunk;
  let requests = 0;
  let end = toBlock;
  let coveredFrom = toBlock + 1n;
  while (end >= floor && requests < maxRequests) {
    const start = end - chunk + 1n < floor ? floor : end - chunk + 1n;
    try {
      requests += 1;
      const result = await client.request({
        method: 'eth_getLogs',
        params: [{ fromBlock: toHex(start), toBlock: toHex(end), topics, ...(addresses ? { address: addresses } : {}) }],
      });
      logs.push(...(result as unknown as RawLog[]));
      coveredFrom = start;
      if (start === 0n) break;
      end = start - 1n;
    } catch (err) {
      const msg = describeError(err);
      if (chunk > MIN_CHUNK && RANGE_ERROR.test(msg) && !NEEDS_ADDRESS.test(msg)) {
        const stated = statedBlockLimit(msg);
        chunk = stated !== null && stated < chunk ? stated : chunk / 2n;
        if (chunk < MIN_CHUNK) chunk = MIN_CHUNK;
        continue; // retry the same window, narrower
      }
      throw new ScanError(msg, NEEDS_ADDRESS.test(msg));
    }
  }
  return {
    fromBlock: coveredFrom > toBlock ? toBlock : coveredFrom,
    toBlock,
    complete: coveredFrom <= floor,
    approvals: parseApprovalLogs(logs),
    requests,
    finalChunk: chunk,
  };
}

export async function discoverApprovals(
  providers: LogsProvider[],
  owner: Address,
  opts: { blocks?: bigint; chunk?: bigint; maxRequests?: number; tokenAddresses?: Address[] } = {},
): Promise<DiscoveryResult> {
  const blocks = opts.blocks ?? 20_000n;
  const chunk = opts.chunk ?? 5_000n;
  const maxRequests = opts.maxRequests ?? 30;
  const errors: string[] = [];
  for (const p of providers) {
    try {
      const r = await scanWith(p.client, owner, blocks, chunk, maxRequests);
      return { provider: p.name, ...r, filteredToTokens: false, errors };
    } catch (err) {
      const needsAddress = err instanceof ScanError && err.needsAddress;
      errors.push(`${p.name}: ${describeError(err)}`);
      // Some providers refuse topic-only queries. Ask again, limited to the tracked tokens.
      if (needsAddress && opts.tokenAddresses?.length) {
        try {
          const r = await scanWith(p.client, owner, blocks, chunk, maxRequests, opts.tokenAddresses);
          return { provider: `${p.name} (tracked tokens only)`, ...r, filteredToTokens: true, errors };
        } catch (err2) {
          errors.push(`${p.name} (tracked tokens only): ${describeError(err2)}`);
        }
      }
    }
  }
  return {
    provider: null,
    fromBlock: 0n,
    toBlock: 0n,
    complete: false,
    filteredToTokens: false,
    approvals: [],
    requests: 0,
    finalChunk: chunk,
    errors,
  };
}

/** Looks up token symbol/decimals and whether each spender is a contract, so the checkup can judge the pairs. */
export async function enrichDiscovered(
  client: BscClient,
  knownTokens: TokenInfo[],
  approvals: DiscoveredApproval[],
): Promise<ExtraPair[]> {
  if (approvals.length === 0) return [];
  const known = new Map(knownTokens.map((t) => [t.address.toLowerCase(), t]));
  const unknownTokens = [...new Set(approvals.map((a) => a.token))].filter((t) => !known.has(t.toLowerCase()));

  const tokenInfo = new Map<string, TokenInfo>(known);
  if (unknownTokens.length > 0) {
    const calls = unknownTokens.flatMap((address) => [
      { address, abi: erc20Abi, functionName: 'symbol' },
      { address, abi: erc20Abi, functionName: 'decimals' },
    ]);
    const res = (await client.multicall({ contracts: calls as never, allowFailure: true, batchSize: 0 })) as Array<
      { status: 'success'; result: unknown } | { status: 'failure' }
    >;
    unknownTokens.forEach((address, i) => {
      const sym = res[i * 2];
      const dec = res[i * 2 + 1];
      tokenInfo.set(address.toLowerCase(), {
        address,
        symbol: sym?.status === 'success' ? String(sym.result).slice(0, 16) : `${address.slice(0, 8)}…`,
        decimals: dec?.status === 'success' ? Number(dec.result) : 18,
      });
    });
  }

  const spenders = [...new Set(approvals.map((a) => a.spender))];
  const isContract = new Map<string, boolean | undefined>();
  for (let i = 0; i < spenders.length; i += 3) {
    const batch = spenders.slice(i, i + 3);
    const codes = await Promise.allSettled(batch.map((address) => client.getCode({ address })));
    batch.forEach((s, j) => {
      const c = codes[j]!;
      isContract.set(s.toLowerCase(), c.status === 'fulfilled' ? Boolean(c.value && c.value !== '0x') : undefined);
    });
  }

  return approvals.map((a) => ({
    token: tokenInfo.get(a.token.toLowerCase())!,
    spender: a.spender,
    spenderIsContract: isContract.get(a.spender.toLowerCase()),
  }));
}
