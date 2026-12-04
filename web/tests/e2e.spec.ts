import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const SHOTS_DIR = path.resolve(process.cwd(), '..', 'evidence', 'screenshots');

async function signInAs(page: import('@playwright/test').Page, email: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(email, 'i') }).click();
  await page.waitForURL('**/dashboard');
}

async function checkAxe(page: import('@playwright/test').Page, label: string) {
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  assert.equal(severe.length, 0, `Axe violations on ${label}: ${JSON.stringify(severe, null, 2)}`);
}

test('End-to-end role workspaces, billing confirmation, claims lifecycle, and accessibility', async ({ page }) => {
  await fs.mkdir(SHOTS_DIR, { recursive: true });

  // 1. Login screen + Axe
  await page.goto('/login');
  await expect(page.getByText('InsureCore', { exact: true })).toBeVisible();
  await checkAxe(page, 'login');
  await page.screenshot({ path: path.join(SHOTS_DIR, '01-login-roles.png'), fullPage: true });

  // 2. Policyholder workspace, Quote, Policy, Billing payment confirmation & Claim view
  await signInAs(page, 'policyholder@insurecore.demo');
  await expect(page.getByText('Your protection overview')).toBeVisible();
  await checkAxe(page, 'policyholder-dashboard');
  await page.screenshot({ path: path.join(SHOTS_DIR, '02-policyholder-dashboard.png'), fullPage: true });

  // Strict route guard: Policyholder blocked from /admin
  await page.goto('/admin');
  await expect(page.getByText('Access restricted for your role')).toBeVisible();

  // Quotes calculator
  await page.goto('/quotes');
  await page.getByRole('button', { name: 'Preview estimate' }).click();
  await expect(page.getByText('Estimated total premium')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS_DIR, '03-quotes-calculator.png'), fullPage: true });

  // Policies schedule
  await page.goto('/policies');
  await expect(page.getByText('Covered perils & exclusions')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS_DIR, '04-policies-coverages.png'), fullPage: true });

  // Billing payment + confirmation modal + receipt
  await page.goto('/billing');
  const payBtn = page.getByRole('button', { name: 'Pay & confirm' }).first();
  await expect(payBtn).toBeVisible();
  await payBtn.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm & pay now' }).click();
  await expect(page.getByText('Payment receipt confirmed')).toBeVisible();
  await checkAxe(page, 'billing');
  await page.screenshot({ path: path.join(SHOTS_DIR, '05-billing-confirm.png'), fullPage: true });

  // Claims lifecycle graph
  await page.goto('/claims');
  await expect(page.getByText('Claim progress map')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS_DIR, '06-claims-lifecycle.png'), fullPage: true });

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');

  // 3. Claims Officer distinct workbench
  await signInAs(page, 'claims@insurecore.demo');
  await expect(page.getByText('Claims adjudication workbench')).toBeVisible();
  await checkAxe(page, 'claims-officer-dashboard');
  await page.screenshot({ path: path.join(SHOTS_DIR, '07-claims-officer-workbench.png'), fullPage: true });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');

  // 4. Finance Officer distinct treasury & payout confirmation
  await signInAs(page, 'finance@insurecore.demo');
  await expect(page.getByText('Treasury & settlement control')).toBeVisible();
  await page.goto('/claims');
  const claimBtn = page.getByRole('button', { name: /CLM-2026-1002/i });
  await expect(claimBtn).toBeVisible();
  await claimBtn.click();
  const settleBtn = page.getByRole('button', { name: 'Issue settlement payout' });
  await expect(settleBtn).toBeVisible();
  await settleBtn.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Disburse payout' }).click();
  await expect(page.getByText('Claim settlement payout issued and recorded.')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS_DIR, '08-finance-payouts.png'), fullPage: true });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');

  // 5. Administrator distinct governance & audit trail
  await signInAs(page, 'admin@insurecore.demo');
  await expect(page.getByText('System governance & reliability')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByText('Users & least-privilege role hierarchy')).toBeVisible();
  await checkAxe(page, 'admin-governance');
  await page.screenshot({ path: path.join(SHOTS_DIR, '09-admin-governance.png'), fullPage: true });
});
