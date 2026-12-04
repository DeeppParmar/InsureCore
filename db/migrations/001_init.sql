-- InsureCore Initial PostgreSQL Schema (Assessment 03)
-- Covers products, coverage, rating rules, quotes, policies, endorsements, renewals,
-- billing invoices, claims, evidence documents, assessments, appeals, settlements,
-- identity verifications, webhook events, notification outbox, and immutable audit trail.

-- Uses built-in PostgreSQL 13+ gen_random_uuid() (compatible with Supabase & PGlite)

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'policyholder',
    'agent',
    'underwriter',
    'claims_officer',
    'finance_officer',
    'administrator'
  )),
  phone TEXT,
  national_id_masked TEXT,
  identity_verified BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('auto', 'home', 'commercial', 'health')),
  description TEXT NOT NULL,
  base_annual_rate NUMERIC(12, 2) NOT NULL CHECK (base_annual_rate > 0),
  min_coverage NUMERIC(12, 2) NOT NULL CHECK (min_coverage > 0),
  max_coverage NUMERIC(12, 2) NOT NULL CHECK (max_coverage >= min_coverage),
  default_deductible NUMERIC(12, 2) NOT NULL CHECK (default_deductible >= 0),
  term_months INTEGER NOT NULL DEFAULT 12 CHECK (term_months BETWEEN 1 AND 36),
  covered_perils JSONB NOT NULL DEFAULT '[]'::jsonb,
  exclusions JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rating_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_version TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  risk_multipliers JSONB NOT NULL,
  deductible_credit_rate NUMERIC(5, 4) NOT NULL CHECK (deductible_credit_rate >= 0 AND deductible_credit_rate <= 0.5000),
  underwriting_threshold NUMERIC(12, 2) NOT NULL CHECK (underwriting_threshold > 0),
  active BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id),
  reviewed_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_number TEXT NOT NULL UNIQUE,
  product_id UUID NOT NULL REFERENCES products(id),
  applicant_user_id UUID NOT NULL REFERENCES users(id),
  agent_user_id UUID REFERENCES users(id),
  underwriter_user_id UUID REFERENCES users(id),
  coverage_amount NUMERIC(12, 2) NOT NULL CHECK (coverage_amount > 0),
  deductible_amount NUMERIC(12, 2) NOT NULL CHECK (deductible_amount >= 0),
  risk_tier TEXT NOT NULL CHECK (risk_tier IN ('low', 'standard', 'elevated', 'high')),
  term_months INTEGER NOT NULL CHECK (term_months BETWEEN 1 AND 36),
  calculated_premium NUMERIC(12, 2) NOT NULL CHECK (calculated_premium > 0),
  rule_version TEXT NOT NULL REFERENCES rating_rules(rule_version),
  input_hash TEXT NOT NULL,
  breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  requires_underwriting BOOLEAN NOT NULL DEFAULT FALSE,
  underwriting_notes TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'quoted',
    'pending_underwriting',
    'approved',
    'declined',
    'bound',
    'expired'
  )),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_number TEXT NOT NULL UNIQUE,
  quote_id UUID NOT NULL UNIQUE REFERENCES quotes(id),
  product_id UUID NOT NULL REFERENCES products(id),
  policyholder_id UUID NOT NULL REFERENCES users(id),
  agent_id UUID REFERENCES users(id),
  underwriter_id UUID REFERENCES users(id),
  insured_party_name TEXT NOT NULL,
  insured_party_id_masked TEXT NOT NULL,
  coverage_limit NUMERIC(12, 2) NOT NULL CHECK (coverage_limit > 0),
  deductible_amount NUMERIC(12, 2) NOT NULL CHECK (deductible_amount >= 0),
  annual_premium NUMERIC(12, 2) NOT NULL CHECK (annual_premium > 0),
  effective_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'endorsed', 'expired', 'cancelled')),
  rule_version TEXT NOT NULL REFERENCES rating_rules(rule_version),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT policies_dates_valid CHECK (expiry_date > effective_date)
);

CREATE TABLE IF NOT EXISTS policy_coverages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id UUID NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  peril_code TEXT NOT NULL,
  peril_name TEXT NOT NULL,
  sublimit_amount NUMERIC(12, 2) NOT NULL CHECK (sublimit_amount >= 0),
  deductible_amount NUMERIC(12, 2) NOT NULL CHECK (deductible_amount >= 0),
  excluded BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (policy_id, peril_code)
);

CREATE TABLE IF NOT EXISTS endorsements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endorsement_number TEXT NOT NULL UNIQUE,
  policy_id UUID NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  approved_by UUID REFERENCES users(id),
  change_type TEXT NOT NULL CHECK (change_type IN ('coverage_increase', 'coverage_decrease', 'deductible_change', 'insured_detail')),
  description TEXT NOT NULL,
  coverage_delta NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deductible_delta NUMERIC(12, 2) NOT NULL DEFAULT 0,
  premium_delta NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS renewals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  renewal_number TEXT NOT NULL UNIQUE,
  policy_id UUID NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  reviewed_by UUID REFERENCES users(id),
  new_effective_date DATE NOT NULL,
  new_expiry_date DATE NOT NULL,
  proposed_premium NUMERIC(12, 2) NOT NULL CHECK (proposed_premium > 0),
  rule_version TEXT NOT NULL REFERENCES rating_rules(rule_version),
  status TEXT NOT NULL CHECK (status IN ('offered', 'pending_underwriting', 'accepted', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  CONSTRAINT renewals_dates_valid CHECK (new_expiry_date > new_effective_date)
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number TEXT NOT NULL UNIQUE,
  policy_id UUID NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  policyholder_id UUID NOT NULL REFERENCES users(id),
  invoice_type TEXT NOT NULL CHECK (invoice_type IN ('initial_premium', 'endorsement', 'renewal')),
  description TEXT NOT NULL,
  amount_due NUMERIC(12, 2) NOT NULL CHECK (amount_due > 0),
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  due_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unpaid', 'paid', 'void')),
  paid_at TIMESTAMPTZ,
  payment_ref TEXT,
  receipt_code TEXT,
  confirmed_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_number TEXT NOT NULL UNIQUE,
  policy_id UUID NOT NULL REFERENCES policies(id),
  policyholder_id UUID NOT NULL REFERENCES users(id),
  assigned_officer_id UUID REFERENCES users(id),
  claim_type TEXT NOT NULL,
  incident_date DATE NOT NULL,
  incident_location TEXT NOT NULL,
  incident_ref TEXT NOT NULL,
  description TEXT NOT NULL,
  claimed_amount NUMERIC(12, 2) NOT NULL CHECK (claimed_amount > 0),
  calculated_payable_cap NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (calculated_payable_cap >= 0),
  approved_amount NUMERIC(12, 2) CHECK (approved_amount IS NULL OR approved_amount >= 0),
  status TEXT NOT NULL CHECK (status IN (
    'submitted',
    'completeness_check',
    'under_review',
    'approved',
    'rejected',
    'appealed',
    'settled',
    'closed'
  )),
  completeness_passed BOOLEAN NOT NULL DEFAULT FALSE,
  eligibility_passed BOOLEAN NOT NULL DEFAULT FALSE,
  eligibility_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  rule_version TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate active claims for the same policy and incident reference
CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_unique_active_incident
  ON claims (policy_id, incident_ref)
  WHERE status NOT IN ('rejected', 'closed');

CREATE TABLE IF NOT EXISTS claim_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES users(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0),
  sha256_checksum TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  doc_category TEXT NOT NULL CHECK (doc_category IN ('police_report', 'photo', 'invoice', 'medical', 'identity')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS claim_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  officer_id UUID NOT NULL REFERENCES users(id),
  completeness_ok BOOLEAN NOT NULL,
  eligibility_ok BOOLEAN NOT NULL,
  recommended_amount NUMERIC(12, 2) NOT NULL CHECK (recommended_amount >= 0),
  decision TEXT NOT NULL CHECK (decision IN ('request_info', 'approve', 'reject')),
  rationale TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS claim_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appeal_number TEXT NOT NULL UNIQUE,
  claim_id UUID NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  policyholder_id UUID NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  additional_notes TEXT,
  reviewed_by UUID REFERENCES users(id),
  decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'upheld_rejection', 'overturned_approved')),
  decision_notes TEXT,
  revised_amount NUMERIC(12, 2) CHECK (revised_amount IS NULL OR revised_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS claim_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_number TEXT NOT NULL UNIQUE,
  claim_id UUID NOT NULL UNIQUE REFERENCES claims(id),
  approved_by_finance_id UUID NOT NULL REFERENCES users(id),
  payee_name TEXT NOT NULL,
  payout_account_masked TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  payment_provider_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('national_id', 'passport', 'drivers_license')),
  masked_document_number TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'manual_review', 'failed')),
  reference_code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  payload JSONB NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  signature_valid BOOLEAN NOT NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id),
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is immutable: % is forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- Query performance indexes
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_quotes_applicant_status ON quotes (applicant_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_policies_policyholder_status ON policies (policyholder_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_policyholder_status ON billing_invoices (policyholder_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_claims_status_created ON claims (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_policyholder ON claims (policyholder_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_officer ON claims (assigned_officer_id, status);
CREATE INDEX IF NOT EXISTS idx_claim_docs_claim ON claim_documents (claim_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_status_retry ON notification_outbox (status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
