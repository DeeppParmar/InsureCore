import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCurrency, formatStatusLabel, ROLE_WORKSPACE } from './format.ts';

test('formatCurrency formats tabular USD amounts consistently', () => {
  assert.equal(formatCurrency(785.51), '$785.51');
  assert.equal(formatCurrency('100000.00'), '$100,000.00');
  assert.equal(formatCurrency(null), '$0.00');
});

test('formatStatusLabel returns plain-language labels', () => {
  assert.equal(formatStatusLabel('pending_underwriting'), 'Needs underwriter review');
  assert.equal(formatStatusLabel('settled'), 'Paid & settled');
  assert.equal(formatStatusLabel('unpaid'), 'Payment due');
});

test('every role has distinct scoped routes without blending admin into claims adjudication', () => {
  assert.equal(ROLE_WORKSPACE.policyholder.allowedRoutes.includes('/admin'), false);
  assert.equal(ROLE_WORKSPACE.claims_officer.allowedRoutes.includes('/billing'), false);
  assert.equal(ROLE_WORKSPACE.administrator.allowedRoutes.includes('/claims'), false);
  assert.equal(ROLE_WORKSPACE.finance_officer.allowedRoutes.includes('/quotes'), false);
});
