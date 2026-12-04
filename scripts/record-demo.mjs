import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../web/node_modules/playwright');

const ROOT = path.resolve(import.meta.dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'evidence', 'screenshots');
const VIDEO_TMP = path.join(ROOT, 'evidence', 'video-tmp');
const OUT_MP4_EVIDENCE = path.join(ROOT, 'evidence', 'InsureCore_Full_Demo.mp4');
const OUT_MP4_ROOT = path.join(ROOT, 'InsureCore_Full_Demo.mp4');
const BASE_URL = process.env.DEMO_BASE_URL || 'http://127.0.0.1:3000';

async function pause(ms = 850) {
  await new Promise((r) => setTimeout(r, ms));
}

async function signIn(page, email) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await pause(600);
  await page.getByRole('button', { name: new RegExp(email, 'i') }).click();
  await page.waitForURL('**/dashboard');
  await page.waitForLoadState('networkidle');
  await pause(900);
}

async function signOut(page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');
  await pause(500);
}

async function main() {
  await fs.mkdir(SHOTS_DIR, { recursive: true });
  await fs.rm(VIDEO_TMP, { recursive: true, force: true });
  await fs.mkdir(VIDEO_TMP, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: {
      dir: VIDEO_TMP,
      size: { width: 1440, height: 900 },
    },
  });
  const page = await context.newPage();

  try {
    // 1. Login screen
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    await pause(1200);
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-login-roles.png'), fullPage: true });

    // 2. Policyholder end-to-end journey
    await signIn(page, 'policyholder@insurecore.demo');
    await page.screenshot({ path: path.join(SHOTS_DIR, '02-policyholder-dashboard.png'), fullPage: true });

    // Strict role guard check
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await pause(900);

    // Quotes calculator & save
    await page.goto(`${BASE_URL}/quotes`, { waitUntil: 'networkidle' });
    await pause(600);
    await page.getByRole('button', { name: 'Preview estimate' }).click();
    await page.getByText('Estimated total premium').waitFor({ state: 'visible' });
    await pause(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, '03-quotes-calculator.png'), fullPage: true });

    // Policies schedule
    await page.goto(`${BASE_URL}/policies`, { waitUntil: 'networkidle' });
    await pause(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-policies-coverages.png'), fullPage: true });

    // Billing pay & confirm modal -> Official receipt
    await page.goto(`${BASE_URL}/billing`, { waitUntil: 'networkidle' });
    await pause(700);
    const payBtn = page.getByRole('button', { name: 'Pay & confirm' }).first();
    if (await payBtn.isVisible()) {
      await payBtn.click();
      await page.getByRole('dialog').waitFor({ state: 'visible' });
      await pause(800);
      await page.getByRole('button', { name: 'Confirm & pay now' }).click();
      await page.getByText('Payment receipt confirmed').waitFor({ state: 'visible' });
      await pause(1100);
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, '05-billing-confirm.png'), fullPage: true });

    // Claims lifecycle & file claim + evidence
    await page.goto(`${BASE_URL}/claims`, { waitUntil: 'networkidle' });
    await pause(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, '06-claims-lifecycle.png'), fullPage: true });
    await signOut(page);

    // 3. Insurance Agent Desk
    await signIn(page, 'agent@insurecore.demo');
    await page.screenshot({ path: path.join(SHOTS_DIR, '10-agent-desk.png'), fullPage: true });
    await page.goto(`${BASE_URL}/quotes`, { waitUntil: 'networkidle' });
    await pause(700);
    await signOut(page);

    // 4. Underwriter Queue & Decision
    await signIn(page, 'underwriter@insurecore.demo');
    await page.screenshot({ path: path.join(SHOTS_DIR, '11-underwriter-queue.png'), fullPage: true });
    await page.goto(`${BASE_URL}/quotes`, { waitUntil: 'networkidle' });
    await pause(600);
    const uwApprove = page.getByRole('button', { name: 'Approve' }).first();
    if (await uwApprove.isVisible()) {
      await uwApprove.click();
      await page.getByRole('dialog').waitFor({ state: 'visible' });
      await pause(700);
      await page.getByRole('button', { name: 'Approve quote' }).click();
      await pause(800);
    }
    await signOut(page);

    // 5. Claims Officer Workbench & Analytics
    await signIn(page, 'claims@insurecore.demo');
    await page.screenshot({ path: path.join(SHOTS_DIR, '07-claims-officer-workbench.png'), fullPage: true });
    await page.goto(`${BASE_URL}/claims`, { waitUntil: 'networkidle' });
    await pause(900);
    await page.goto(`${BASE_URL}/analytics`, { waitUntil: 'networkidle' });
    await pause(900);
    await page.screenshot({ path: path.join(SHOTS_DIR, '12-analytics-insights.png'), fullPage: true });
    await signOut(page);

    // 6. Finance Officer Treasury & Idempotent Payout
    await signIn(page, 'finance@insurecore.demo');
    await page.goto(`${BASE_URL}/claims`, { waitUntil: 'networkidle' });
    const claimBtn = page.getByRole('button', { name: /CLM-2026-1002/i });
    await claimBtn.waitFor({ state: 'visible' });
    await claimBtn.click();
    await pause(600);
    const settleBtn = page.getByRole('button', { name: 'Issue settlement payout' });
    if (await settleBtn.isVisible()) {
      await settleBtn.click();
      await page.getByRole('dialog').waitFor({ state: 'visible' });
      await pause(800);
      await page.getByRole('button', { name: 'Disburse payout' }).click();
      await page.getByText('Claim settlement payout issued and recorded.').waitFor({ state: 'visible' });
      await pause(1000);
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, '08-finance-payouts.png'), fullPage: true });
    await signOut(page);

    // 7. Administrator Governance & Outbox Replay
    await signIn(page, 'admin@insurecore.demo');
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await pause(800);
    const replayBtn = page.getByRole('button', { name: /Replay/i }).first();
    if (await replayBtn.isVisible()) {
      await replayBtn.click();
      await pause(900);
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, '09-admin-governance.png'), fullPage: true });
    await pause(1000);
  } finally {
    const video = page.video();
    await context.close();
    await browser.close();
    if (video) {
      const webmPath = await video.path();
      execSync(
        `ffmpeg -y -i "${webmPath}" -c:v libx264 -pix_fmt yuv420p -movflags +faststart "${OUT_MP4_EVIDENCE}"`,
        { stdio: 'inherit' }
      );
      await fs.copyFile(OUT_MP4_EVIDENCE, OUT_MP4_ROOT);
      const st = await fs.stat(OUT_MP4_ROOT);
      console.log(`Generated video: ${OUT_MP4_ROOT} (${(st.size / 1024 / 1024).toFixed(2)} MB)`);
    }
    await fs.rm(VIDEO_TMP, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
