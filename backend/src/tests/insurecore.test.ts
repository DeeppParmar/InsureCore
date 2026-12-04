import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_FALLBACK = 'true';

import { createApp } from '../app.js';
import { closeDb, query } from '../db/pool.js';
import { DEMO_PASSWORD } from '../db/seed.js';
import { signHmacHex } from '../utils/crypto.js';

const app = createApp();

async function loginAs(email: string): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
  return {
    accessToken: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    userId: res.body.user.id,
  };
}

let holder1Token = '';
let holder2Token = '';
let agentToken = '';
let underwriterToken = '';
let claimsToken = '';
let financeToken = '';
let adminToken = '';

before(async () => {
  holder1Token = (await loginAs('policyholder@insurecore.demo')).accessToken;
  holder2Token = (await loginAs('policyholder2@insurecore.demo')).accessToken;
  agentToken = (await loginAs('agent@insurecore.demo')).accessToken;
  underwriterToken = (await loginAs('underwriter@insurecore.demo')).accessToken;
  claimsToken = (await loginAs('claims@insurecore.demo')).accessToken;
  financeToken = (await loginAs('finance@insurecore.demo')).accessToken;
  adminToken = (await loginAs('admin@insurecore.demo')).accessToken;
});

after(async () => {
  await closeDb();
});

test('1. Health, readiness, OpenAPI, and role hierarchy metadata', async () => {
  const health = await request(app).get('/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const ready = await request(app).get('/api/v1/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.ready, true);

  const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${holder1Token}`);
  assert.equal(me.status, 200);
  assert.equal(me.body.user.role, 'policyholder');
  assert.ok(me.body.hierarchy.administrator.tier > me.body.hierarchy.policyholder.tier);
});

test('2. Refresh token rotation and revocation prevents reuse', async () => {
  const session = await loginAs('policyholder@insurecore.demo');
  const refreshed = await request(app)
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: session.refreshToken });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.accessToken);

  // Old refresh token is now revoked
  const replay = await request(app)
    .post('/api/v1/auth/refresh')
    .send({ refreshToken: session.refreshToken });
  assert.equal(replay.status, 401);
});

test('3. Quote -> Underwriting -> Bind -> Policy + Billing Invoice payment & double-pay guard', async () => {
  const prods = await request(app).get('/api/v1/products').set('Authorization', `Bearer ${holder1Token}`);
  assert.equal(prods.status, 200);
  const autoProd = prods.body.products.find((p: { code: string }) => p.code === 'AUTO-COMP');
  assert.ok(autoProd);

  // High risk quote requires underwriter approval
  const qRes = await request(app)
    .post('/api/v1/quotes')
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      productId: autoProd.id,
      coverageAmount: 120000,
      deductibleAmount: 1000,
      riskTier: 'high',
      termMonths: 12,
      ruleVersion: 'v1.1',
    });
  assert.equal(qRes.status, 201);
  assert.equal(qRes.body.quote.status, 'pending_underwriting');

  // Policyholder cannot self-underwrite
  const illegalUw = await request(app)
    .post(`/api/v1/quotes/${qRes.body.quote.id}/underwrite`)
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({ decision: 'approve', notes: 'Self approval attempt' });
  assert.equal(illegalUw.status, 403);

  // Underwriter approves
  const uw = await request(app)
    .post(`/api/v1/quotes/${qRes.body.quote.id}/underwrite`)
    .set('Authorization', `Bearer ${underwriterToken}`)
    .send({ decision: 'approve', notes: 'Clean motor record verified' });
  assert.equal(uw.status, 200);
  assert.equal(uw.body.quote.status, 'approved');

  // Bind quote -> Policy + Invoice
  const bind = await request(app)
    .post(`/api/v1/quotes/${qRes.body.quote.id}/bind`)
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({});
  assert.equal(bind.status, 201);
  assert.ok(bind.body.policy.policy_number.startsWith('POL-'));
  assert.equal(bind.body.invoice.status, 'unpaid');

  // Pay invoice + prevent double pay
  const pay = await request(app)
    .post(`/api/v1/billing/invoices/${bind.body.invoice.id}/pay`)
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({ paymentMethod: 'card_sandbox' });
  assert.equal(pay.status, 200);
  assert.equal(pay.body.invoice.status, 'paid');
  assert.ok(pay.body.invoice.receipt_code);

  const doublePay = await request(app)
    .post(`/api/v1/billing/invoices/${bind.body.invoice.id}/pay`)
    .set('Authorization', `Bearer ${financeToken}`)
    .send({ paymentMethod: 'wire_confirmed' });
  assert.equal(doublePay.status, 409);
});

test('4. Policy expiry, exclusion boundaries, duplicate claim prevention & document authorization', async () => {
  const polRes = await request(app).get('/api/v1/policies').set('Authorization', `Bearer ${holder1Token}`);
  const pol1 = polRes.body.policies.find((p: { policy_number: string }) => p.policy_number === 'POL-2026-1001');
  assert.ok(pol1);

  // Excluded peril & incident after expiry
  const exclClaim = await request(app)
    .post('/api/v1/claims')
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      policyId: pol1.id,
      claimType: 'racing',
      incidentDate: '2028-05-01',
      incidentLocation: 'Circuit X',
      incidentRef: 'INC-TEST-EXCL-1',
      description: 'Attempted claim on excluded peril after expiry',
      claimedAmount: 5000,
    });
  assert.equal(exclClaim.status, 201);
  assert.equal(exclClaim.body.eligibility.eligible, false);
  assert.equal(exclClaim.body.claim.eligibility_passed, false);

  // Valid claim submission
  const validClaim = await request(app)
    .post('/api/v1/claims')
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      policyId: pol1.id,
      claimType: 'collision',
      incidentDate: '2026-06-10',
      incidentLocation: 'Austin, TX',
      incidentRef: 'INC-TEST-DUP-99',
      description: 'Fender collision at traffic light with police report',
      claimedAmount: 4500,
      idempotencyKey: 'key-unique-99a',
    });
  assert.equal(validClaim.status, 201);
  assert.equal(validClaim.body.eligibility.eligible, true);
  assert.equal(validClaim.body.eligibility.payable_cap, '3500.00');

  // Duplicate active claim with same incidentRef but different idempotencyKey -> 409 CONFLICT
  const dupClaim = await request(app)
    .post('/api/v1/claims')
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      policyId: pol1.id,
      claimType: 'collision',
      incidentDate: '2026-06-10',
      incidentLocation: 'Austin, TX',
      incidentRef: 'INC-TEST-DUP-99',
      description: 'Duplicate claim attempt for same incident reference',
      claimedAmount: 4500,
      idempotencyKey: 'key-unique-99b',
    });
  assert.equal(dupClaim.status, 409);

  // Missing evidence blocks approval
  const missingEv = await request(app)
    .post(`/api/v1/claims/${validClaim.body.claim.id}/assess`)
    .set('Authorization', `Bearer ${claimsToken}`)
    .send({ decision: 'approve', approvedAmount: 3500, rationale: 'Trying to approve without evidence' });
  assert.equal(missingEv.status, 422);
  assert.equal(missingEv.body.error.code, 'MISSING_EVIDENCE');

  // Upload evidence as policyholder
  const docRes = await request(app)
    .post(`/api/v1/claims/${validClaim.body.claim.id}/documents`)
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      fileName: 'repair-quote.pdf',
      mimeType: 'application/pdf',
      docCategory: 'invoice',
      contentBase64: Buffer.from('Sample repair estimate PDF bytes').toString('base64'),
    });
  assert.equal(docRes.status, 201);

  // Document authorization: unrelated policyholder & agent cannot download
  const docId = docRes.body.document.id;
  const unauthHolder = await request(app)
    .get(`/api/v1/claims/${validClaim.body.claim.id}/documents/${docId}/download`)
    .set('Authorization', `Bearer ${holder2Token}`);
  assert.equal(unauthHolder.status, 403);

  const unauthAgent = await request(app)
    .get(`/api/v1/claims/${validClaim.body.claim.id}/documents/${docId}/download`)
    .set('Authorization', `Bearer ${agentToken}`);
  assert.equal(unauthAgent.status, 403);

  // Authorized claims officer can download
  const authOfficer = await request(app)
    .get(`/api/v1/claims/${validClaim.body.claim.id}/documents/${docId}/download`)
    .set('Authorization', `Bearer ${claimsToken}`);
  assert.equal(authOfficer.status, 200);
});

test('5. Concurrent approvals & payout idempotency guarantee a claim is never approved or paid twice', async () => {
  const polRes = await request(app).get('/api/v1/policies').set('Authorization', `Bearer ${holder1Token}`);
  const pol1 = polRes.body.policies.find((p: { policy_number: string }) => p.policy_number === 'POL-2026-1001');

  const clm = await request(app)
    .post('/api/v1/claims')
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      policyId: pol1.id,
      claimType: 'glass',
      incidentDate: '2026-07-12',
      incidentLocation: 'Dallas, TX',
      incidentRef: 'INC-CONCUR-77',
      description: 'Cracked windshield from highway gravel impact',
      claimedAmount: 2200,
    });
  assert.equal(clm.status, 201);
  const claimId = clm.body.claim.id;

  await request(app)
    .post(`/api/v1/claims/${claimId}/documents`)
    .set('Authorization', `Bearer ${holder1Token}`)
    .send({
      fileName: 'glass-invoice.pdf',
      mimeType: 'application/pdf',
      docCategory: 'invoice',
      contentBase64: Buffer.from('Glass invoice bytes').toString('base64'),
    });

  // Concurrent approval race
  const [a1, a2] = await Promise.all([
    request(app)
      .post(`/api/v1/claims/${claimId}/assess`)
      .set('Authorization', `Bearer ${claimsToken}`)
      .send({ decision: 'approve', approvedAmount: 1200, rationale: 'Concurrent approval attempt 1' }),
    request(app)
      .post(`/api/v1/claims/${claimId}/assess`)
      .set('Authorization', `Bearer ${claimsToken}`)
      .send({ decision: 'approve', approvedAmount: 1200, rationale: 'Concurrent approval attempt 2' }),
  ]);
  const approveStatuses = [a1.status, a2.status].sort();
  assert.deepEqual(approveStatuses, [200, 409]);

  // Finance officer concurrent settlement payout with different idempotency keys
  const [s1, s2] = await Promise.all([
    request(app)
      .post(`/api/v1/claims/${claimId}/settle`)
      .set('Authorization', `Bearer ${financeToken}`)
      .send({ idempotencyKey: `pay-${claimId}-1` }),
    request(app)
      .post(`/api/v1/claims/${claimId}/settle`)
      .set('Authorization', `Bearer ${financeToken}`)
      .send({ idempotencyKey: `pay-${claimId}-2` }),
  ]);
  const settleStatuses = [s1.status, s2.status].sort();
  assert.deepEqual(settleStatuses, [201, 409]);

  // Same idempotency key replays safely without creating a second payout
  const replay = await request(app)
    .post(`/api/v1/claims/${claimId}/settle`)
    .set('Authorization', `Bearer ${financeToken}`)
    .send({ idempotencyKey: s1.status === 201 ? `pay-${claimId}-1` : `pay-${claimId}-2` });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotentReplay, true);

  const countRes = await query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM claim_settlements WHERE claim_id = $1', [
    claimId,
  ]);
  assert.equal(countRes.rows[0].cnt, '1');
});

test('6. Webhook HMAC verification, outbox dead-letter replay, analytics & immutable audit trail', async () => {
  const badWebhook = await request(app)
    .post('/api/v1/integrations/webhooks/payment')
    .set('x-insurecore-signature', 'sha256=deadbeef')
    .send({ eventId: 'evt_bad_1', type: 'payment.succeeded' });
  assert.equal(badWebhook.status, 401);

  const payload = { eventId: 'evt_valid_101', type: 'payment.succeeded', amount: '785.51' };
  const sig = `sha256=${signHmacHex(JSON.stringify(payload))}`;
  const okWebhook = await request(app)
    .post('/api/v1/integrations/webhooks/payment')
    .set('x-insurecore-signature', sig)
    .send(payload);
  assert.equal(okWebhook.status, 201);

  const analytics = await request(app)
    .get('/api/v1/analytics/claims-summary')
    .set('Authorization', `Bearer ${underwriterToken}`);
  assert.equal(analytics.status, 200);
  assert.equal(analytics.body.summary.advisory_only, true);

  // Admin replays seeded dead_letter outbox item
  const adminOverview = await request(app).get('/api/v1/admin/overview').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminOverview.status, 200);
  const deadItem = adminOverview.body.outbox.find((o: { status: string }) => o.status === 'dead_letter');
  assert.ok(deadItem);

  const replayRes = await request(app)
    .post(`/api/v1/admin/outbox/${deadItem.id}/replay`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.body.item.status, 'sent');

  // Verify audit_logs immutability trigger
  await assert.rejects(async () => {
    await query("UPDATE audit_logs SET action = 'tampered' WHERE actor_role = 'finance_officer'");
  }, /immutable/);
});
