// Resolved configuration. Read once at startup and printed by logConfig() so the
// failure policy and routing are visible even when something goes wrong.

import { existsSync } from 'node:fs';
import type { Address } from 'viem';

if (existsSync('.env')) process.loadEnvFile('.env');

export type ChainKey = 'mainnet' | 'testnet';

const list = (value?: string): string[] =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const env = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
};

export const config = {
  rpc: {
    mainnet: env('BSC_RPC_URL') ?? 'https://bsc-dataseed.bnbchain.org',
    testnet: env('BSC_TESTNET_RPC_URL') ?? 'https://bsc-testnet-dataseed.bnbchain.org',
  } satisfies Record<ChainKey, string>,
  // The public BNB Chain mainnet dataseed endpoints disable eth_getLogs, so
  // approval discovery tries these providers in order. All routed through the mixnet.
  logsRpcs: {
    mainnet: [env('BSC_LOGS_RPC_URL') ?? 'https://bsc-rpc.publicnode.com', 'https://bsc.drpc.org'],
    testnet: [
      env('BSC_TESTNET_LOGS_RPC_URL') ?? 'https://bsc-testnet-rpc.publicnode.com',
      'https://bsc-testnet-dataseed.bnbchain.org',
    ],
  } satisfies Record<ChainKey, string[]>,
  watchAddresses: list(env('WATCH_ADDRESSES')),
  testnetPrivateKey: env('TESTNET_PRIVATE_KEY') as `0x${string}` | undefined,
  telegram: {
    token: env('TELEGRAM_BOT_TOKEN'),
    chatId: env('TELEGRAM_CHAT_ID'),
  },
  preferredIpr: env('NYM_PREFERRED_IPR'),
  // Writes to mainnet are refused unless this is set on purpose.
  allowMainnetWrites: env('ALLOW_MAINNET_WRITES') === 'true',
  // The Routing Report checks this address instead of a personal wallet,
  // so the report never links a real person to the run.
  reportSampleAddress: (env('REPORT_SAMPLE_ADDRESS') ?? '0x000000000000000000000000000000000000dEaD') as Address,
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return `(invalid URL: ${url})`;
  }
};

export function logConfig(log: (line: string) => void = console.log): void {
  log('MixGuard configuration');
  log(`  failure policy      : fail-closed (no clearnet fallback)`);
  log(`  leak guard          : on (direct fetch / http / https requests throw)`);
  log(`  cover traffic       : on`);
  log(`  Poisson sending     : on`);
  log(`  Nym exit (IPR)      : ${config.preferredIpr ? `pinned ${config.preferredIpr.slice(0, 12)}…` : 'automatic discovery'}`);
  log(`  BSC mainnet RPC     : ${hostOf(config.rpc.mainnet)}`);
  log(`  BSC testnet RPC     : ${hostOf(config.rpc.testnet)}`);
  log(`  logs RPC (discovery): ${config.logsRpcs.mainnet.map(hostOf).join(' → ')} / ${config.logsRpcs.testnet.map(hostOf).join(' → ')}`);
  log(`  Telegram            : ${config.telegram.token ? 'configured' : 'not configured'}`);
  log(`  mainnet writes      : ${config.allowMainnetWrites ? 'ALLOWED' : 'refused'}`);
}
