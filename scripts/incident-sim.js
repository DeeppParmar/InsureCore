import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_FALLBACK = 'true';

const backendDist = path.resolve(import.meta.dirname, '..', 'backend', 'dist');
const { createApp } = await import(pathToFileURL(path.join(backendDist, 'app.js')).href);
const { closeDb } = await import(pathToFileURL(path.join(backendDist, 'db', 'pool.js')).href);
const { DEMO_PASSWORD } = await import(pathToFileURL(path.join(backendDist, 'db', 'seed.js')).href);
const { default: request } = await import(
  pathToFileURL(path.resolve(import.meta.dirname, '..', 'backend', 'node_modules', 'supertest', 'index.js')).href
);

const app = createApp();

async function login(email) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
  assert.equal(res.status, 200);
  return res.body.accessToken;
}

async function main() {
  const holder1 = await login('policyholder@insurecore.demo');
  const holder2 = await login('policyholder2@insurecore.demo');
  const agent = await login('agent@insurecore.demo');
  const claimsOfficer = await login('claims@insurecore.demo');
  const financeOfficer = await login('finance@insurecore.demo');
  const admin = await login('admin@insurecore.demo');

  console.log('=== InsureCore Incident Simulation (A15) ===');

  // 1. Duplicate settlement attempt on already settled CLM-2026-1001
  const claimsList = await request(app).get('/api/v1/claims').set('Authorization', `Bearer ${claimsOfficer}`);
  const settledClaim = claimsList.body.claims.find((c) => c.claim_number === 'CLM-2026-1001');
  const dupSettle = await request(app)
    .post(`/api/v1/claims/${settledClaim.id}/settle`)
    .set('Authorization', `Bearer ${financeOfficer}`)
    .send({ idempotencyKey: `inc-sim-dup-${Date.now()}` });
  assert.equal(dupSettle.status, 409);
  console.log('[PASS] Incident 1 (Duplicate Settlement): Blocked with 409', dupSettle.body.error.code);

  // 2. Incorrect premium calculation (deductible >= coverage)
  const prods = await request(app).get('/api/v1/products').set('Authorization', `Bearer ${holder1}`);
  const autoProd = prods.body.products[0];
  const badCalc = await request(app)
    .post('/api/v1/quotes/calculate')
    .set('Authorization', `Bearer ${holder1}`)
    .send({
      productId: autoProd.id,
      coverageAmount: 50000,
      deductibleAmount: 50000,
      riskTier: 'standard',
      termMonths: 12,
      ruleVersion: 'v1.1',
    });
  assert.equal(badCalc.status, 400);
  console.log('[PASS] Incident 2 (Invalid Deductible/Premium): Rejected with 400', badCalc.body.error.code);

  // 3. Missing evidence blocks claim approval
  const pols = await request(app).get('/api/v1/policies').set('Authorization', `Bearer ${holder1}`);
  const pol1 = pols.body.policies[0];
  const newClaim = await request(app)
    .post('/api/v1/claims')
    .set('Authorization', `Bearer ${holder1}`)
    .send({
      policyId: pol1.id,
      claimType: 'collision',
      incidentDate: '2026-06-20',
      incidentLocation: 'Austin, TX',
      incidentRef: `INC-SIM-${Date.now()}`,
      description: 'Incident simulation claim without uploaded evidence',
      claimedAmount: 3000,
    });
  assert.equal(newClaim.status, 201);
  const missingEv = await request(app)
    .post(`/api/v1/claims/${newClaim.body.claim.id}/assess`)
    .set('Authorization', `Bearer ${claimsOfficer}`)
    .send({ decision: 'approve', approvedAmount: 2000, rationale: 'Attempting approval without docs' });
  assert.equal(missingEv.status, 422);
  console.log('[PASS] Incident 3 (Missing Evidence): Blocked with 422', missingEv.body.error.code);

  // 4. Unauthorized document access
  const docUpload = await request(app)
    .post(`/api/v1/claims/${newClaim.body.claim.id}/documents`)
    .set('Authorization', `Bearer ${holder1}`)
    .send({
      fileName: 'private-id.pdf',
      mimeType: 'application/pdf',
      docCategory: 'identity',
      contentBase64: Buffer.from('Private document').toString('base64'),
    });
  const docId = docUpload.body.document.id;
  const unauth1 = await request(app)
    .get(`/api/v1/claims/${newClaim.body.claim.id}/documents/${docId}/download`)
    .set('Authorization', `Bearer ${holder2}`);
  const unauth2 = await request(app)
    .get(`/api/v1/claims/${newClaim.body.claim.id}/documents/${docId}/download`)
    .set('Authorization', `Bearer ${agent}`);
  assert.equal(unauth1.status, 403);
  assert.equal(unauth2.status, 403);
  console.log('[PASS] Incident 4 (Unauthorized Doc Access): Blocked unrelated holder & agent with 403');

  // 5. Failed notification workflow & recovery via dead-letter replay
  const assessWithOutage = await request(app)
    .post(`/api/v1/claims/${newClaim.body.claim.id}/assess`)
    .set('Authorization', `Bearer ${claimsOfficer}`)
    .send({
      decision: 'approve',
      approvedAmount: 2000,
      rationale: 'Verified evidence; simulating SMS outage for DLQ check',
      forceOutage: true,
    });
  assert.equal(assessWithOutage.status, 200);
  const adminOv = await request(app).get('/api/v1/admin/overview').set('Authorization', `Bearer ${admin}`);
  const dlq = adminOv.body.outbox.find((o) => o.status === 'dead_letter');
  assert.ok(dlq);
  const replayed = await request(app)
    .post(`/api/v1/admin/outbox/${dlq.id}/replay`)
    .set('Authorization', `Bearer ${admin}`);
  assert.equal(replayed.status, 200);
  assert.equal(replayed.body.item.status, 'sent');
  console.log('[PASS] Incident 5 (Failed Workflow Outbox Replay): Recovered dead_letter -> sent');

  await closeDb();
}

main().catch(async (err) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
