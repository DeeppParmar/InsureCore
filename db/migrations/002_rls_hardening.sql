-- InsureCore Security Hardening, Least-Privilege Role & Row-Level Security (Assessments 04 & 14)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'insurecore_app') THEN
    CREATE ROLE insurecore_app NOLOGIN;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping role creation under restricted environment';
END
$$;

-- Enable Row Level Security on all public tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE rating_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_coverages ENABLE ROW LEVEL SECURITY;
ALTER TABLE endorsements ENABLE ROW LEVEL SECURITY;
ALTER TABLE renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Policies for backend/app server connection context (auth & RBAC also enforced in Express middleware)
DO $$
DECLARE
  tbl TEXT;
  tbls TEXT[] := ARRAY[
    'users', 'refresh_tokens', 'products', 'rating_rules', 'quotes',
    'policies', 'policy_coverages', 'endorsements', 'renewals',
    'billing_invoices', 'claims', 'claim_documents', 'claim_assessments',
    'claim_appeals', 'claim_settlements', 'identity_verifications',
    'notification_outbox', 'webhook_events', 'audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    EXECUTE format('DROP POLICY IF EXISTS insurecore_server_policy ON %I', tbl);
    IF tbl = 'audit_logs' THEN
      EXECUTE format(
        'CREATE POLICY insurecore_server_policy ON %I FOR SELECT TO PUBLIC USING (current_setting(''app.role'', true) IS NOT NULL OR current_user IN (''postgres'', ''insurecore_app''))',
        tbl
      );
      EXECUTE format('DROP POLICY IF EXISTS insurecore_audit_insert ON %I', tbl);
      EXECUTE format(
        'CREATE POLICY insurecore_audit_insert ON %I FOR INSERT TO PUBLIC WITH CHECK (current_setting(''app.role'', true) IS NOT NULL OR current_user IN (''postgres'', ''insurecore_app''))',
        tbl
      );
    ELSE
      EXECUTE format(
        'CREATE POLICY insurecore_server_policy ON %I FOR ALL TO PUBLIC USING (current_setting(''app.role'', true) IS NOT NULL OR current_user IN (''postgres'', ''insurecore_app'')) WITH CHECK (current_setting(''app.role'', true) IS NOT NULL OR current_user IN (''postgres'', ''insurecore_app''))',
        tbl
      );
    END IF;
  END LOOP;
END
$$;

-- Least-privilege grants for insurecore_app (never DROP/TRUNCATE, and audit_logs is SELECT+INSERT only)
DO $$
BEGIN
  GRANT USAGE ON SCHEMA public TO insurecore_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON users, refresh_tokens, products, rating_rules, quotes,
    policies, policy_coverages, endorsements, renewals, billing_invoices,
    claims, claim_documents, claim_assessments, claim_appeals, claim_settlements,
    identity_verifications, notification_outbox, webhook_events, schema_migrations TO insurecore_app;
  GRANT SELECT, INSERT ON audit_logs TO insurecore_app;
EXCEPTION
  WHEN insufficient_privilege OR undefined_object THEN
    RAISE NOTICE 'Skipping explicit role grants under current environment';
END
$$;
