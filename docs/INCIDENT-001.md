# Incident Simulation & Root Cause Analysis Report (`INCIDENT-001`)

All 5 mandatory Assessment 15 failure modes are reproducibly exercised via `node scripts/incident-sim.js` and captured in `evidence/incident-sim.log`:

1. **Duplicate Settlement Payout Attempt**
   - *Symptom*: Two concurrent settlement requests or a second payout call for an already-settled claim.
   - *Root Cause Guard*: PostgreSQL `claim_settlements(claim_id)` `UNIQUE` constraint + `SELECT ... FOR UPDATE` inside `withTransaction` checking `claim.status === 'approved'`.
   - *Verified Outcome*: First request returns `201 Created`; second request returns `409 CLAIM_ALREADY_SETTLED`; settlement count remains `1`.

2. **Incorrect Premium / Coverage & Deductible Boundary**
   - *Symptom*: Quote calculation requested with `deductible >= coverage` or coverage outside product bounds.
   - *Root Cause Guard*: Pydantic `Decimal` validator in `py/app/engine.py` + Zod/server validation in `quotes/routes.ts`.
   - *Verified Outcome*: Server rejects with `400 INVALID_DEDUCTIBLE` before persisting.

3. **Missing Evidence Blocking Claim Approval**
   - *Symptom*: Claims officer attempts to approve a claim with 0 supporting documents uploaded.
   - *Root Cause Guard*: Server checks `claim_documents` count inside transaction before allowing transition to `approved`.
   - *Verified Outcome*: Server returns `422 MISSING_EVIDENCE` and leaves claim status unchanged.

4. **Unauthorized Claim Document Access (BOLA / Role Boundary)**
   - *Symptom*: Unrelated policyholder or Insurance Agent attempts to download claim evidence.
   - *Root Cause Guard*: Record-level ownership check (`doc.policyholder_id === req.user.id`) + role allowlist (`policyholder`, `claims_officer`, `administrator`).
   - *Verified Outcome*: Server rejects with `403 DOCUMENT_ACCESS_DENIED`.

5. **Failed Claim Notification Workflow & Recovery**
   - *Symptom*: Email/SMS sandbox outage (`forceOutage: true`) during claim assessment.
   - *Root Cause Guard*: Transactional outbox records `dead_letter` status with `last_error` without rolling back claim state, and exposes `POST /api/v1/admin/outbox/:id/replay`.
   - *Verified Outcome*: Outbox item transitions `dead_letter -> sent` upon Administrator replay and records an immutable audit event.
