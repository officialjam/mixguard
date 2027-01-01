// Risk rules for token approvals. Pure functions, unit-tested.

export type Severity = 'critical' | 'high' | 'medium' | 'low';

const ORDER: Severity[] = ['low', 'medium', 'high', 'critical'];

/** Approvals at or above 2^128 base units are effectively unlimited (max-uint256 and uint160-max included). */
export const UNLIMITED_THRESHOLD = 2n ** 128n;

export interface ApprovalInput {
  amount: bigint;
  balance: bigint;
  /** The spender is on MixGuard's list of known protocol contracts. */
  knownSpender: boolean;
  /** true = contract, false = plain wallet (EOA), undefined = not checked. */
  spenderIsContract?: boolean;
}

export interface Assessment {
  severity: Severity;
  unlimited: boolean;
  reasons: string[];
}

export function bump(severity: Severity, steps = 1): Severity {
  return ORDER[Math.min(ORDER.indexOf(severity) + steps, ORDER.length - 1)]!;
}

export function rank(severity: Severity): number {
  return ORDER.indexOf(severity);
}

/** Returns null when there is no live approval (amount 0). */
export function assessApproval(input: ApprovalInput): Assessment | null {
  const { amount, balance, knownSpender, spenderIsContract } = input;
  if (amount === 0n) return null;

  const unlimited = amount >= UNLIMITED_THRESHOLD;
  const reasons: string[] = [];
  let severity: Severity;

  if (unlimited) {
    reasons.push('unlimited approval');
    if (balance > 0n) {
      severity = 'high';
      reasons.push('the spender can move your whole balance of this token');
    } else {
      severity = 'medium';
      reasons.push('no balance today, but any of this token you receive later is exposed');
    }
  } else if (balance > 0n && amount >= balance) {
    severity = 'medium';
    reasons.push('approval covers your whole current balance');
  } else {
    severity = 'low';
    reasons.push('limited approval');
  }

  if (!knownSpender) {
    severity = bump(severity);
    reasons.push('spender is not on the known-protocol list');
  }
  if (spenderIsContract === false) {
    severity = 'critical';
    reasons.push('spender is a plain wallet, not a contract: a common sign of a phishing approval');
  }

  return { severity, unlimited, reasons };
}

export function worst(severities: Severity[]): Severity | null {
  if (severities.length === 0) return null;
  return severities.reduce((a, b) => (rank(b) > rank(a) ? b : a));
}
