// viem clients for BNB Smart Chain. By default every client routes its
// JSON-RPC through privateFetch (the Nym mixnet). The Routing Report passes
// directFetch only for its clearly labelled clearnet baseline.

import { createPublicClient, http, type Hash, type Address } from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import { config, type ChainKey } from '../config.js';
import { privateFetch } from '../net/privateFetch.js';

export const CHAINS = { mainnet: bsc, testnet: bscTestnet } as const;

export function publicClient(
  chain: ChainKey,
  url: string = config.rpc[chain],
  fetchFn: typeof fetch = privateFetch,
  opts: { timeout?: number; retryCount?: number } = {},
) {
  return createPublicClient({
    chain: CHAINS[chain],
    // The first request after tunnel setup can take several seconds, so the timeout sits well above viem's 10 s default.
    transport: http(url, { fetchFn, timeout: opts.timeout ?? 60_000, retryCount: opts.retryCount ?? 1 }),
  });
}

export type BscClient = ReturnType<typeof publicClient>;

export function explorerTx(chain: ChainKey, hash: Hash): string {
  return `${CHAINS[chain].blockExplorers.default.url}/tx/${hash}`;
}

export function explorerAddress(chain: ChainKey, address: Address): string {
  return `${CHAINS[chain].blockExplorers.default.url}/address/${address}`;
}
