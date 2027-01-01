import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxUint256 } from 'viem';
import { assessApproval, bump, worst, UNLIMITED_THRESHOLD } from '../src/checkup/risk.js';

test('no approval means no finding', () => {
  assert.equal(assessApproval({ amount: 0n, balance: 10n, knownSpender: true }), null);
});

test('unlimited approval with a balance to a known router is HIGH', () => {
  const a = assessApproval({ amount: maxUint256, balance: 5n, knownSpender: true })!;
  assert.equal(a.severity, 'high');
  assert.equal(a.unlimited, true);
});

test('unlimited approval with no balance is MEDIUM', () => {
  assert.equal(assessApproval({ amount: maxUint256, balance: 0n, knownSpender: true })!.severity, 'medium');
});

test('uint160 max (Permit2 style) counts as unlimited', () => {
  assert.equal(assessApproval({ amount: 2n ** 160n - 1n, balance: 0n, knownSpender: true })!.unlimited, true);
  assert.equal(assessApproval({ amount: UNLIMITED_THRESHOLD - 1n, balance: 0n, knownSpender: true })!.unlimited, false);
});

test('limited approval covering the whole balance is MEDIUM, smaller is LOW', () => {
  assert.equal(assessApproval({ amount: 100n, balance: 100n, knownSpender: true })!.severity, 'medium');
  assert.equal(assessApproval({ amount: 10n, balance: 100n, knownSpender: true })!.severity, 'low');
});

test('unknown spender bumps severity one level', () => {
  assert.equal(assessApproval({ amount: maxUint256, balance: 5n, knownSpender: false })!.severity, 'critical');
  assert.equal(assessApproval({ amount: 10n, balance: 100n, knownSpender: false })!.severity, 'medium');
});

test('approval to a plain wallet (EOA) is always CRITICAL', () => {
  const a = assessApproval({ amount: 1n, balance: 0n, knownSpender: false, spenderIsContract: false })!;
  assert.equal(a.severity, 'critical');
  assert.ok(a.reasons.some((r) => r.includes('plain wallet')));
});

test('bump caps at critical and worst picks the highest', () => {
  assert.equal(bump('critical'), 'critical');
  assert.equal(worst(['low', 'high', 'medium']), 'high');
  assert.equal(worst([]), null);
});
