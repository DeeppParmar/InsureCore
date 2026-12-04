# InsureCore Architecture & Data Diagrams

## 1. System Architecture
```mermaid
flowchart LR
  User["Browser (Next.js App Router)"] -->|"HTTPS /api/v1/*"| Express["Express REST API (Node.js / Vercel Bridge)"]
  Express -->|"Decimal rating & eligibility"| FastAPI["FastAPI Pricing & Analytics (/api/py/*)"]
  Express -->|"SQL + Row-Level Security"| Postgres["PostgreSQL (Supabase / PGlite)"]
  Express -->|"Outbox & Dead-Letter Queue"| Outbox["Notification Outbox / Redis Worker"]
  Sandbox["Payment & Identity Sandboxes"] -->|"HMAC-SHA256 Webhook"| Express
```

## 2. Database Entity-Relationship Diagram
```mermaid
erDiagram
  users ||--o{ quotes : applies
  products ||--o{ quotes : prices
  rating_rules ||--o{ quotes : governs
  quotes ||--o| policies : binds_to
  policies ||--o{ policy_coverages : defines
  policies ||--o{ endorsements : modifies
  policies ||--o{ renewals : extends
  policies ||--o{ billing_invoices : bills
  policies ||--o{ claims : covers
  claims ||--o{ claim_documents : requires
  claims ||--o{ claim_assessments : evaluated_by
  claims ||--o{ claim_appeals : appealed_by
  claims ||--o| claim_settlements : paid_once
  users ||--o{ audit_logs : audited_in
```

## 3. Claim Lifecycle & Double-Payout Guard Flow
```mermaid
flowchart TD
  S["Submitted (Eligibility + Dedup Check)"] --> E["Completeness Check (Evidence Uploaded)"]
  E --> R["Under Officer Review"]
  R -->|"Eligible + Evidence OK"| A["Approved (Locked Payable Cap)"]
  R -->|"Excluded / Ineligible"| X["Rejected"]
  X -->|"Policyholder Appeal"| AP["Appealed"]
  AP -->|"Overturned"| A
  AP -->|"Upheld"| CL["Closed"]
  A -->|"Finance Idempotent Payout (UNIQUE claim_id)"| P["Paid & Settled"]
```
