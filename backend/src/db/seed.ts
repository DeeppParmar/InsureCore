import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, sha256Hex } from '../utils/crypto.js';
import { closeDb, rawQuery } from './pool.js';
import { runMigrations } from './migrate.js';

export const DEMO_PASSWORD = 'InsureCore2026!';

export async function seedIfEmpty(): Promise<boolean> {
  const existing = await rawQuery<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
  if (Number(existing.rows[0]?.cnt ?? 0) > 0) {
    return false;
  }

  const pwHash = hashPassword(DEMO_PASSWORD);

  const users = [
    {
      id: '11111111-1111-4111-8111-111111111101',
      email: 'policyholder@insurecore.demo',
      fullName: 'Maya Patel',
      role: 'policyholder',
      phone: '+1-555-0101',
      maskedId: '***-**-4821',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      email: 'policyholder2@insurecore.demo',
      fullName: 'Daniel Brooks',
      role: 'policyholder',
      phone: '+1-555-0102',
      maskedId: '***-**-7390',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111103',
      email: 'agent@insurecore.demo',
      fullName: 'Elena Vance',
      role: 'agent',
      phone: '+1-555-0103',
      maskedId: '***-**-1104',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111104',
      email: 'underwriter@insurecore.demo',
      fullName: 'Marcus Sterling',
      role: 'underwriter',
      phone: '+1-555-0104',
      maskedId: '***-**-2298',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111105',
      email: 'claims@insurecore.demo',
      fullName: 'Priya Nair',
      role: 'claims_officer',
      phone: '+1-555-0105',
      maskedId: '***-**-3319',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111106',
      email: 'finance@insurecore.demo',
      fullName: 'Arthur Pendelton',
      role: 'finance_officer',
      phone: '+1-555-0106',
      maskedId: '***-**-5542',
      verified: true,
    },
    {
      id: '11111111-1111-4111-8111-111111111107',
      email: 'admin@insurecore.demo',
      fullName: 'Nadia Al-Mansoor',
      role: 'administrator',
      phone: '+1-555-0107',
      maskedId: '***-**-9901',
      verified: true,
    },
  ];

  for (const u of users) {
    await rawQuery(
      `INSERT INTO users (id, email, password_hash, full_name, role, phone, national_id_masked, identity_verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [u.id, u.email, pwHash, u.fullName, u.role, u.phone, u.maskedId, u.verified]
    );
  }

  // Rating rules
  await rawQuery(
    `INSERT INTO rating_rules (rule_version, description, risk_multipliers, deductible_credit_rate, underwriting_threshold, active, created_by, reviewed_by, approved_at)
     VALUES
     ('v1.0', 'Initial baseline tariff schedule', '{"low":0.85,"standard":1.00,"elevated":1.35,"high":1.75}'::jsonb, 0.1500, 250000.00, FALSE, $1, $1, NOW() - INTERVAL '90 days'),
     ('v1.1', 'Updated actuarial tier multipliers and deductible credit cap', '{"low":0.88,"standard":1.00,"elevated":1.30,"high":1.65}'::jsonb, 0.1200, 200000.00, TRUE, $1, $2, NOW() - INTERVAL '14 days')`,
    ['11111111-1111-4111-8111-111111111104', '11111111-1111-4111-8111-111111111107']
  );

  // Products
  const products = [
    {
      id: '22222222-2222-4222-8222-222222222201',
      code: 'AUTO-COMP',
      name: 'Auto Comprehensive',
      category: 'auto',
      desc: 'Full collision, theft, weather, and windshield coverage for passenger vehicles.',
      base: 450.0,
      minCov: 25000.0,
      maxCov: 250000.0,
      ded: 1000.0,
      term: 12,
      perils: ['collision', 'theft', 'weather', 'glass'],
      exclusions: ['racing', 'intentional_damage', 'unlicensed_driver'],
    },
    {
      id: '22222222-2222-4222-8222-222222222202',
      code: 'HOME-SHIELD',
      name: 'Home Shield Premier',
      category: 'home',
      desc: 'Residential dwelling and personal contents protection against fire, storms, and theft.',
      base: 680.0,
      minCov: 100000.0,
      maxCov: 750000.0,
      ded: 2500.0,
      term: 12,
      perils: ['fire', 'windstorm', 'theft', 'water_burst'],
      exclusions: ['war', 'neglect', 'earthquake'],
    },
    {
      id: '22222222-2222-4222-8222-222222222203',
      code: 'COMM-LIAB',
      name: 'Commercial General Liability',
      category: 'commercial',
      desc: 'Third-party bodily injury, premises, and property damage cover for operating businesses.',
      base: 1200.0,
      minCov: 250000.0,
      maxCov: 2000000.0,
      ded: 5000.0,
      term: 12,
      perils: ['bodily_injury', 'property_damage', 'premises_liability'],
      exclusions: ['fraud', 'cyber_extortion', 'pollution'],
    },
    {
      id: '22222222-2222-4222-8222-222222222204',
      code: 'HEALTH-GUARD',
      name: 'Health Guard Essential',
      category: 'health',
      desc: 'Inpatient hospitalization, emergency surgery, and diagnostic medical benefit plan.',
      base: 520.0,
      minCov: 50000.0,
      maxCov: 500000.0,
      ded: 500.0,
      term: 12,
      perils: ['hospitalization', 'surgery', 'emergency', 'diagnostics'],
      exclusions: ['cosmetic', 'experimental'],
    },
  ];

  for (const p of products) {
    await rawQuery(
      `INSERT INTO products (id, code, name, category, description, base_annual_rate, min_coverage, max_coverage, default_deductible, term_months, covered_perils, exclusions)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb)`,
      [
        p.id,
        p.code,
        p.name,
        p.category,
        p.desc,
        p.base,
        p.minCov,
        p.maxCov,
        p.ded,
        p.term,
        JSON.stringify(p.perils),
        JSON.stringify(p.exclusions),
      ]
    );
  }

  // Quotes
  const q1 = '33333333-3333-4333-8333-333333333301';
  const q2 = '33333333-3333-4333-8333-333333333302';
  const q3 = '33333333-3333-4333-8333-333333333303';
  const q4 = '33333333-3333-4333-8333-333333333304';

  await rawQuery(
    `INSERT INTO quotes (id, quote_number, product_id, applicant_user_id, agent_user_id, underwriter_user_id, coverage_amount, deductible_amount, risk_tier, term_months, calculated_premium, rule_version, input_hash, breakdown, requires_underwriting, status, expires_at)
     VALUES
     ($1, 'QTE-2026-1001', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 100000.00, 1000.00, 'standard', 12, 785.51, 'v1.1', $5, '{"base_annual_rate":"450.00","coverage_component":"345.00"}'::jsonb, FALSE, 'bound', NOW() + INTERVAL '30 days'),
     ($2, 'QTE-2026-1002', '22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 320000.00, 2500.00, 'standard', 12, 1767.42, 'v1.1', $6, '{"base_annual_rate":"680.00","coverage_component":"1104.00"}'::jsonb, TRUE, 'bound', NOW() + INTERVAL '30 days'),
     ($3, 'QTE-2026-1003', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111102', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 75000.00, 1000.00, 'elevated', 12, 905.33, 'v1.1', $7, '{"base_annual_rate":"450.00","coverage_component":"258.75"}'::jsonb, FALSE, 'bound', NOW() + INTERVAL '30 days'),
     ($4, 'QTE-2026-1004', '22222222-2222-4222-8222-222222222203', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', NULL, 500000.00, 5000.00, 'elevated', 12, 3758.95, 'v1.1', $8, '{"base_annual_rate":"1200.00","coverage_component":"1725.00"}'::jsonb, TRUE, 'pending_underwriting', NOW() + INTERVAL '30 days')`,
    [
      q1,
      q2,
      q3,
      q4,
      sha256Hex('QTE-2026-1001'),
      sha256Hex('QTE-2026-1002'),
      sha256Hex('QTE-2026-1003'),
      sha256Hex('QTE-2026-1004'),
    ]
  );

  // Policies
  const pol1 = '44444444-4444-4444-8444-444444444401';
  const pol2 = '44444444-4444-4444-8444-444444444402';
  const pol3 = '44444444-4444-4444-8444-444444444403';

  await rawQuery(
    `INSERT INTO policies (id, policy_number, quote_id, product_id, policyholder_id, agent_id, underwriter_id, insured_party_name, insured_party_id_masked, coverage_limit, deductible_amount, annual_premium, effective_date, expiry_date, status, rule_version)
     VALUES
     ($1, 'POL-2026-1001', $4, '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 'Maya Patel', '***-**-4821', 100000.00, 1000.00, 785.51, '2026-01-01', '2027-01-01', 'active', 'v1.1'),
     ($2, 'POL-2026-1002', $5, '22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 'Maya Patel', '***-**-4821', 320000.00, 2500.00, 1767.42, '2026-02-01', '2027-02-01', 'active', 'v1.1'),
     ($3, 'POL-2026-1003', $6, '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111102', '11111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111104', 'Daniel Brooks', '***-**-7390', 75000.00, 1000.00, 905.33, '2026-01-15', '2027-01-15', 'active', 'v1.1')`,
    [pol1, pol2, pol3, q1, q2, q3]
  );

  // Policy Coverages
  const coverageSeeds = [
    [pol1, 'collision', 'Vehicle Collision', 100000.0, 1000.0, false],
    [pol1, 'theft', 'Auto Theft', 100000.0, 1000.0, false],
    [pol1, 'weather', 'Hail & Storm Damage', 50000.0, 1000.0, false],
    [pol1, 'racing', 'Track & Competitive Racing', 0.0, 0.0, true],
    [pol2, 'fire', 'Fire & Smoke', 320000.0, 2500.0, false],
    [pol2, 'windstorm', 'Wind & Roof Damage', 320000.0, 2500.0, false],
    [pol2, 'water_burst', 'Pipe Burst Water Damage', 150000.0, 2500.0, false],
    [pol2, 'earthquake', 'Earthquake', 0.0, 0.0, true],
    [pol3, 'collision', 'Vehicle Collision', 75000.0, 1000.0, false],
    [pol3, 'racing', 'Track & Competitive Racing', 0.0, 0.0, true],
  ];
  for (const [pId, code, name, sub, ded, excl] of coverageSeeds) {
    await rawQuery(
      `INSERT INTO policy_coverages (policy_id, peril_code, peril_name, sublimit_amount, deductible_amount, excluded)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [pId, code, name, sub, ded, excl]
    );
  }

  // Endorsements & Renewals
  await rawQuery(
    `INSERT INTO endorsements (endorsement_number, policy_id, requested_by, change_type, description, coverage_delta, deductible_delta, premium_delta, status)
     VALUES ('END-2026-1001', $1, '11111111-1111-4111-8111-111111111101', 'coverage_increase', 'Increase dwelling limit by $50,000 for new home office extension', 50000.00, 0.00, 172.50, 'pending')`,
    [pol2]
  );

  await rawQuery(
    `INSERT INTO renewals (renewal_number, policy_id, requested_by, new_effective_date, new_expiry_date, proposed_premium, rule_version, status)
     VALUES ('REN-2026-1001', $1, '11111111-1111-4111-8111-111111111103', '2027-01-01', '2028-01-01', 798.20, 'v1.1', 'offered')`,
    [pol1]
  );

  // Billing Invoices
  await rawQuery(
    `INSERT INTO billing_invoices (invoice_number, policy_id, policyholder_id, invoice_type, description, amount_due, amount_paid, due_date, status, paid_at, payment_ref, receipt_code, confirmed_by)
     VALUES
     ('INV-2026-1001', $1, '11111111-1111-4111-8111-111111111101', 'initial_premium', 'Annual premium for POL-2026-1001 (Auto Comprehensive)', 785.51, 785.51, '2026-01-01', 'paid', NOW() - INTERVAL '40 days', 'PAY-SBX-88101', 'RCPT-2026-1001', '11111111-1111-4111-8111-111111111106'),
     ('INV-2026-1002', $2, '11111111-1111-4111-8111-111111111101', 'initial_premium', 'Annual premium for POL-2026-1002 (Home Shield Premier)', 1767.42, 0.00, '2026-12-20', 'unpaid', NULL, NULL, NULL, NULL),
     ('INV-2026-1003', $3, '11111111-1111-4111-8111-111111111102', 'initial_premium', 'Annual premium for POL-2026-1003 (Auto Comprehensive)', 905.33, 905.33, '2026-01-15', 'paid', NOW() - INTERVAL '30 days', 'PAY-SBX-88103', 'RCPT-2026-1003', '11111111-1111-4111-8111-111111111106')`,
    [pol1, pol2, pol3]
  );

  // Claims
  const clm1 = '55555555-5555-4555-8555-555555555501';
  const clm2 = '55555555-5555-4555-8555-555555555502';
  const clm3 = '55555555-5555-4555-8555-555555555503';
  const clm4 = '55555555-5555-4555-8555-555555555504';

  await rawQuery(
    `INSERT INTO claims (id, claim_number, policy_id, policyholder_id, assigned_officer_id, claim_type, incident_date, incident_location, incident_ref, description, claimed_amount, calculated_payable_cap, approved_amount, status, completeness_passed, eligibility_passed, eligibility_reasons, rule_version, idempotency_key, version, created_at)
     VALUES
     ($1, 'CLM-2026-1001', $5, '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111105', 'collision', '2026-04-12', 'Austin, TX', 'INC-2026-401', 'Rear bumper and tailgate collision at intersection', 4200.00, 3200.00, 3200.00, 'settled', TRUE, TRUE, '["Policy active, dates verified, peril covered, within coverage limit"]'::jsonb, 'v1.1', 'seed-clm-1001', 4, NOW() - INTERVAL '20 days'),
     ($2, 'CLM-2026-1002', $6, '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111105', 'windstorm', '2026-08-19', 'Austin, TX', 'INC-2026-402', 'Severe hail and windstorm roof shingle damage', 8500.00, 6000.00, 6000.00, 'approved', TRUE, TRUE, '["Policy active, dates verified, peril covered, within coverage limit"]'::jsonb, 'v1.1', 'seed-clm-1002', 3, NOW() - INTERVAL '6 days'),
     ($3, 'CLM-2026-1003', $5, '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111105', 'theft', '2026-11-18', 'Round Rock, TX', 'INC-2026-403', 'Catalytic converter and audio unit theft from parked vehicle', 5900.00, 4900.00, NULL, 'under_review', TRUE, TRUE, '["Policy active, dates verified, peril covered, within coverage limit"]'::jsonb, 'v1.1', 'seed-clm-1003', 2, NOW() - INTERVAL '2 days'),
     ($4, 'CLM-2026-1004', $7, '11111111-1111-4111-8111-111111111102', '11111111-1111-4111-8111-111111111105', 'racing', '2026-10-05', 'Trackway Park', 'INC-2026-404', 'Track day barrier impact during timed lap', 12000.00, 0.00, 0.00, 'rejected', TRUE, FALSE, '["Claim peril racing is explicitly excluded by policy schedule"]'::jsonb, 'v1.1', 'seed-clm-1004', 2, NOW() - INTERVAL '10 days')`,
    [clm1, clm2, clm3, clm4, pol1, pol2, pol3]
  );

  // Claim Documents (Evidence)
  await rawQuery(
    `INSERT INTO claim_documents (claim_id, uploaded_by, file_name, mime_type, file_size_bytes, sha256_checksum, storage_key, doc_category, verified)
     VALUES
     ($1, '11111111-1111-4111-8111-111111111101', 'police-report-401.pdf', 'application/pdf', 184200, $5, 'seed/clm-1001/police-report-401.pdf', 'police_report', TRUE),
     ($2, '11111111-1111-4111-8111-111111111101', 'roof-inspection-invoice.pdf', 'application/pdf', 241900, $6, 'seed/clm-1002/roof-inspection-invoice.pdf', 'invoice', TRUE),
     ($3, '11111111-1111-4111-8111-111111111101', 'theft-police-incident.pdf', 'application/pdf', 152400, $7, 'seed/clm-1003/theft-police-incident.pdf', 'police_report', TRUE),
     ($4, '11111111-1111-4111-8111-111111111102', 'track-photo-404.png', 'image/png', 94000, $8, 'seed/clm-1004/track-photo-404.png', 'photo', TRUE)`,
    [
      clm1,
      clm2,
      clm3,
      clm4,
      sha256Hex('police-report-401.pdf'),
      sha256Hex('roof-inspection-invoice.pdf'),
      sha256Hex('theft-police-incident.pdf'),
      sha256Hex('track-photo-404.png'),
    ]
  );

  // Assessments & Settlement
  await rawQuery(
    `INSERT INTO claim_assessments (claim_id, officer_id, completeness_ok, eligibility_ok, recommended_amount, decision, rationale, rule_version)
     VALUES
     ($1, '11111111-1111-4111-8111-111111111105', TRUE, TRUE, 3200.00, 'approve', 'Police report verified; repair invoice within collision coverage limit minus $1,000 deductible.', 'v1.1'),
     ($2, '11111111-1111-4111-8111-111111111105', TRUE, TRUE, 6000.00, 'approve', 'Contractor roof estimate verified; $8,500 claim minus $2,500 deductible equals $6,000 payable.', 'v1.1'),
     ($3, '11111111-1111-4111-8111-111111111105', TRUE, FALSE, 0.00, 'reject', 'Racing is explicitly excluded under policy schedule POL-2026-1003.', 'v1.1')`,
    [clm1, clm2, clm4]
  );

  await rawQuery(
    `INSERT INTO claim_settlements (settlement_number, claim_id, approved_by_finance_id, payee_name, payout_account_masked, amount, idempotency_key, payment_provider_ref, status, paid_at)
     VALUES ('STL-2026-1001', $1, '11111111-1111-4111-8111-111111111106', 'Maya Patel', 'ACH-****-9412', 3200.00, 'seed-stl-1001', 'PAYOUT-SBX-77001', 'paid', NOW() - INTERVAL '18 days')`,
    [clm1]
  );

  // Identity Verification
  await rawQuery(
    `INSERT INTO identity_verifications (user_id, document_type, masked_document_number, verification_status, reference_code)
     VALUES ('11111111-1111-4111-8111-111111111101', 'drivers_license', 'DL-****-4821', 'verified', 'IDV-2026-1001')`
  );

  // Notification Outbox (1 sent, 1 dead_letter for Admin replay verification)
  await rawQuery(
    `INSERT INTO notification_outbox (event_type, recipient_email, channel, payload, idempotency_key, status, attempts, last_error, sent_at)
     VALUES
     ('settlement.paid', 'policyholder@insurecore.demo', 'email', '{"claimNumber":"CLM-2026-1001","amount":"3200.00"}'::jsonb, 'seed-outbox-1', 'sent', 1, NULL, NOW() - INTERVAL '18 days'),
     ('claim.approved', 'policyholder@insurecore.demo', 'sms', '{"claimNumber":"CLM-2026-1002","amount":"6000.00"}'::jsonb, 'seed-outbox-2', 'dead_letter', 3, 'Simulated SMS gateway timeout (504)', NULL)`
  );

  // Webhook Event
  await rawQuery(
    `INSERT INTO webhook_events (source, event_id, signature_valid, payload)
     VALUES ('payment_sandbox', 'evt_seed_88101', TRUE, '{"type":"payment.succeeded","invoiceNumber":"INV-2026-1001","amount":"785.51"}'::jsonb)`
  );

  // Initial Audit Log
  await rawQuery(
    `INSERT INTO audit_logs (request_id, actor_user_id, actor_role, action, entity_type, entity_id, after_state)
     VALUES
     ('seed-req-1', '11111111-1111-4111-8111-111111111106', 'finance_officer', 'settlement.paid', 'claim', $1, '{"settlementNumber":"STL-2026-1001","amount":"3200.00"}'::jsonb),
     ('seed-req-2', '11111111-1111-4111-8111-111111111105', 'claims_officer', 'claim.approved', 'claim', $2, '{"claimNumber":"CLM-2026-1002","approvedAmount":"6000.00"}'::jsonb)`,
    [clm1, clm2]
  );

  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(() => seedIfEmpty())
    .then((seeded) => {
      console.log(JSON.stringify({ ok: true, seeded }));
      return closeDb();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
