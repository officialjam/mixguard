// Contract addresses MixGuard checks. Every address here comes from an official
// source (listed in SOURCES) and is checksum-validated by the test suite.

import type { Address } from 'viem';
import type { ChainKey } from '../config.js';

export interface TokenInfo {
  symbol: string;
  address: Address;
  decimals: number;
}

export interface SpenderInfo {
  label: string;
  address: Address;
}

export const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

export const TOKENS: Record<ChainKey, TokenInfo[]> = {
  // PancakeSwap default token list (tokens.pancakeswap.finance/pancakeswap-default.json)
  mainnet: [
    { symbol: 'WBNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18 },
    { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
    { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    { symbol: 'BUSD', address: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56', decimals: 18 },
    { symbol: 'BTCB', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18 },
    { symbol: 'ETH', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18 },
    { symbol: 'CAKE', address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', decimals: 18 },
    { symbol: 'DAI', address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18 },
  ],
  // BNB Chain's WBNB guide and Chainlink's CCIP directory (BNB Chain Testnet)
  testnet: [{ symbol: 'WBNB', address: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', decimals: 18 }],
};

// PancakeSwap developer docs: v2, v3, universal router and Permit2 address pages.
export const SPENDERS: Record<ChainKey, SpenderInfo[]> = {
  mainnet: [
    { label: 'PancakeSwap v2 Router', address: '0x10ED43C718714eb63d5aA57B78B54704E256024E' },
    { label: 'PancakeSwap v3 SwapRouter', address: '0x1b81D678ffb9C0263b24A97847620C99d213eB14' },
    { label: 'PancakeSwap Smart Router', address: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4' },
    { label: 'PancakeSwap Universal Router (v3)', address: '0x1A0A18AC4BECDDbd6389559687d1A73d8927E416' },
    { label: 'PancakeSwap Infinity Universal Router', address: '0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB' },
    { label: 'PancakeSwap Permit2', address: '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768' },
    { label: 'PancakeSwap v3 Position Manager', address: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364' },
  ],
  testnet: [
    { label: 'PancakeSwap v2 Router (testnet)', address: '0xD99D1c33F9fC3444f8101754aBC46c52416550D1' },
    { label: 'PancakeSwap v3 SwapRouter (testnet)', address: '0x1b81D678ffb9C0263b24A97847620C99d213eB14' },
    { label: 'PancakeSwap Smart Router (testnet)', address: '0x9a489505a00cE272eAa5e07Dba6491314CaE3796' },
    { label: 'PancakeSwap Universal Router v3 (testnet)', address: '0x9A082015c919AD0E47861e5Db9A1c7070E81A2C7' },
    { label: 'PancakeSwap Infinity Universal Router (testnet)', address: '0x87FD5305E6a40F378da124864B2D479c2028BD86' },
    { label: 'PancakeSwap Permit2', address: '0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768' },
    { label: 'PancakeSwap v3 Position Manager (testnet)', address: '0x427bF5b37357632377eCbEC9de3626C71A5396c1' },
  ],
};

export const SOURCES = [
  'https://tokens.pancakeswap.finance/pancakeswap-default.json',
  'https://developer.pancakeswap.finance/contracts/v2/addresses',
  'https://developer.pancakeswap.finance/contracts/v3/addresses',
  'https://developer.pancake.xyz/contracts/universal-router/addresses',
  'https://developer.pancake.xyz/contracts/permit2/addresses',
  'https://www.bnbchain.org/en/blog/what-is-wbnb',
  'https://docs.chain.link/ccip/directory/testnet/chain/bsc-testnet',
];

export function spenderLabel(chain: ChainKey, spender: Address): string | undefined {
  return SPENDERS[chain].find((s) => s.address.toLowerCase() === spender.toLowerCase())?.label;
}

export function findToken(chain: ChainKey, symbolOrAddress: string): TokenInfo | undefined {
  const needle = symbolOrAddress.toLowerCase();
  return TOKENS[chain].find((t) => t.symbol.toLowerCase() === needle || t.address.toLowerCase() === needle);
}
