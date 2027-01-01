// Sends approve(spender, amount) for a token. amount 0 is a revoke.
//
// The transaction is signed locally and broadcast with eth_sendRawTransaction
// through the mixnet, so the RPC node never learns which IP sent it.
//
// Safety rules:
// - mainnet writes are refused unless ALLOW_MAINNET_WRITES=true
// - the tx hash is computed locally BEFORE broadcasting, and a timed-out
//   broadcast is never re-signed: mixFetch cannot cancel a request already in
//   the tunnel, so we wait for the receipt of the same hash instead.

import { encodeFunctionData, erc20Abi, keccak256, type Address, type Hash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAINS, explorerTx, publicClient } from '../chain/clients.js';
import { config, type ChainKey } from '../config.js';

export interface ApproveResult {
  hash: Hash;
  status: 'success' | 'reverted';
  blockNumber: bigint;
  explorer: string;
  from: Address;
}

export class MainnetWriteRefused extends Error {
  override name = 'MainnetWriteRefused';
  constructor() {
    super('Refusing to send a mainnet transaction. Set ALLOW_MAINNET_WRITES=true in .env only if you mean it.');
  }
}

export async function sendApprove(params: {
  chain: ChainKey;
  token: Address;
  spender: Address;
  amount: bigint;
  log?: (line: string) => void;
}): Promise<ApproveResult> {
  const { chain, token, spender, amount } = params;
  const log = params.log ?? console.log;
  if (chain === 'mainnet' && !config.allowMainnetWrites) throw new MainnetWriteRefused();
  if (!config.testnetPrivateKey) throw new Error('TESTNET_PRIVATE_KEY is not set. Run: npm run mixguard -- new-burner --save');

  const account = privateKeyToAccount(config.testnetPrivateKey);
  const client = publicClient(chain);
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });

  log('  preparing (nonce, gas price, gas) in parallel…');
  const [nonce, gasPrice, gasEstimate] = await Promise.all([
    client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    client.getGasPrice(),
    client.estimateGas({ account: account.address, to: token, data }),
  ]);

  const serialized = await account.signTransaction({
    type: 'legacy',
    chainId: CHAINS[chain].id,
    to: token,
    data,
    value: 0n,
    nonce,
    gasPrice,
    gas: (gasEstimate * 12n) / 10n,
  });
  const hash = keccak256(serialized);
  log(`  signed locally, tx ${hash}`);
  log('  broadcasting through the mixnet…');

  try {
    await client.sendRawTransaction({ serializedTransaction: serialized });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already known|known transaction|nonce too low/i.test(msg)) {
      log('  the node already has this transaction; waiting for it to be mined');
    } else if (/timed? ?out|timeout/i.test(msg)) {
      log('  broadcast timed out; the request may still complete inside the tunnel, so we wait for this same hash');
    } else {
      throw err;
    }
  }

  log('  waiting for the receipt (polling through the mixnet)…');
  const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 3_000, timeout: 180_000 });
  return {
    hash,
    status: receipt.status,
    blockNumber: receipt.blockNumber,
    explorer: explorerTx(chain, hash),
    from: account.address,
  };
}
