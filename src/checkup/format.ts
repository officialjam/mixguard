// Human-readable output for the CLI and Telegram.

import { formatUnits } from 'viem';
import type { ChainKey } from '../config.js';
import type { Finding, WalletCheckup } from './checkup.js';
import { worst, type Severity } from './risk.js';

export const short = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function fmtAmount(value: bigint, decimals: number): string {
  const s = formatUnits(value, decimals);
  if (!s.includes('.')) return s;
  const [whole, frac] = s.split('.') as [string, string];
  const trimmed = frac.slice(0, 4).replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export const fmtAllowance = (f: Finding): string => (f.unlimited ? 'UNLIMITED' : fmtAmount(f.amount, f.token.decimals));

const TAG: Record<Severity, string> = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW' };
const CHAIN_NAME: Record<ChainKey, string> = { mainnet: 'BSC mainnet', testnet: 'BSC testnet' };

export function formatCheckup(r: WalletCheckup): string[] {
  const lines: string[] = [];
  lines.push(`Wallet ${r.owner} (${CHAIN_NAME[r.chain]})`);
  lines.push(`  BNB balance : ${r.native === null ? 'unavailable' : fmtAmount(r.native, 18)}`);
  const held = r.balances.filter((b) => b.balance > 0n).map((b) => `${b.token.symbol} ${fmtAmount(b.balance, b.token.decimals)}`);
  lines.push(`  tokens held : ${held.length ? held.join(', ') : 'none of the tracked tokens'}`);
  lines.push(`  approvals   : ${r.findings.length} live, out of ${r.pairsChecked} token/spender pairs checked`);
  for (const f of r.findings) {
    lines.push(`    [${TAG[f.severity]}] ${f.token.symbol} → ${f.spenderLabel} ${short(f.spender)}: ${fmtAllowance(f)}`);
    lines.push(`        ${f.reasons.join('; ')}`);
  }
  if (r.failedCalls > 0) lines.push(`  note        : ${r.failedCalls} balance calls failed (token may not exist on this chain)`);
  const verdict = worst(r.findings.map((f) => f.severity));
  lines.push(`  verdict     : ${verdict ? `${TAG[verdict]}. Review the approvals above.` : 'no live approvals to known spenders'}`);
  return lines;
}

export function telegramSummary(reports: WalletCheckup[]): string {
  const parts = ['MixGuard checkup (sent through the Nym mixnet)'];
  for (const r of reports) {
    const verdict = worst(r.findings.map((f) => f.severity));
    parts.push('');
    parts.push(`${CHAIN_NAME[r.chain]} wallet ${short(r.owner)}: ${verdict ? TAG[verdict] : 'OK'}`);
    for (const f of r.findings.slice(0, 8)) {
      parts.push(`• [${TAG[f.severity]}] ${f.token.symbol} → ${f.spenderLabel} (${short(f.spender)}): ${fmtAllowance(f)}`);
    }
    if (r.findings.length > 8) parts.push(`• …and ${r.findings.length - 8} more`);
    if (r.findings.length === 0) parts.push('• no live approvals found');
  }
  return parts.join('\n');
}
