# InsureCore — Digital Insurance Policy, Underwriting & Claims Management Platform

InsureCore is a modular, full-stack insurance platform implementing quoting, underwriting, policy issuance, endorsements, renewals, billing confirmations, claims adjudication, evidence storage, appeals, idempotent settlements, and immutable auditing.

## Architecture
- **Frontend (`web/`)**: Next.js App Router, TypeScript, Tailwind CSS, TanStack Query, and 6 distinct role-scoped workspaces (`Policyholder`, `Insurance Agent`, `Underwriter`, `Claims Officer`, `Finance Officer`, `Administrator`).
- **Core Backend (`backend/`)**: Express.js modular REST API with Zod validation, JWT access/refresh rotation, RBAC + record-level ownership, transactional `SELECT ... FOR UPDATE` state guards, and Swagger/OpenAPI at `/api/v1/docs`. Mounted on Vercel via `web/src/app/api/[[...route]]/route.ts`.
- **Python Service (`py/` + `api/py/index.py`)**: FastAPI + Pydantic + `decimal.Decimal` pricing/eligibility engine and advisory claims analytics.
- **Database (`db/migrations/`)**: PostgreSQL schema across 19 tables with Row-Level Security (`002_rls_hardening.sql`), least-privilege `insurecore_app` role, unique payout guards, and immutable `audit_logs`. Uses Supabase PostgreSQL in cloud or embedded PGlite locally.

## Prerequisites
- Node.js 22+
- Python 3.12+
- Optional: Docker & Docker Compose, PostgreSQL 16 (or Supabase Transaction Pooler URL)

## Local Setup & Commands
1. Copy `.env.example` to `.env` (leave `DATABASE_URL` empty to run locally with embedded PostgreSQL/PGlite).
2. Install dependencies:
   ```bash
   cd backend && npm install
   cd ../web && npm install
   cd ../py && pip install -r requirements.txt
   ```
3. Run migrations & seed (auto-runs on startup as well):
   ```bash
   cd backend && npm run build && npm run migrate && npm run seed
   ```
4. Run tests:
   ```bash
   cd py && python -m pytest -v && python benchmark.py
   cd ../backend && npm test
   cd ../web && npm run typecheck && npm test && npm run build
   node scripts/incident-sim.js
   ```
5. Run production build locally (`http://127.0.0.1:3000`):
   ```bash
   cd web && npm run start
   ```

## Demo Accounts (Password: `InsureCore2026!`)
| Role | Email | Workspace Scope |
|---|---|---|
| Policyholder | `policyholder@insurecore.demo` | Own quotes, policies, billing, claims, appeals |
| Insurance Agent | `agent@insurecore.demo` | Client quotes, policy binding, renewals |
| Underwriter | `underwriter@insurecore.demo` | Quote approvals, endorsements, rating rules |
| Claims Officer | `claims@insurecore.demo` | Evidence checks, eligibility verification, claim & appeal decisions |
| Finance Officer | `finance@insurecore.demo` | Premium billing confirmations & idempotent claim payouts |
| Administrator | `admin@insurecore.demo` | User roles, immutable audit trail, outbox dead-letter replay |

## Deployment
See [docs/DEPLOY.md](docs/DEPLOY.md) for Vercel Serverless + Supabase setup and Docker Compose HTTPS deployment.
