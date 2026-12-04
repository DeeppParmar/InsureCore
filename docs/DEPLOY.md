# InsureCore Deployment Guide (Vercel Serverless + Supabase & Docker HTTPS)

## Option A: Vercel Serverless Deployment + Supabase PostgreSQL
1. Push the `insurecore` directory to a GitHub repository.
2. **Supabase (Provisioned)**: Project `insurecore` (`uvnhkbwrkyrhmkfgxcwp`, region `ap-south-1`) already has all 19 tables, RLS hardening, `insurecore_app` least-privilege role, migration checksums, and synthetic seed data applied.
   - In Supabase Dashboard → **Connect** → **Transaction pooler**, copy the IPv4-compatible URI on port `6543`:
     `postgresql://postgres.uvnhkbwrkyrhmkfgxcwp:[YOUR-DB-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`
3. Import the repository in Vercel with Root Directory `.` (or `insurecore` if inside a monorepo). `vercel.json` automatically configures:
   - `installCommand`: installs root, `backend`, and `web` dependencies.
   - `buildCommand`: builds `backend` (`dist/`) and Next.js `web` (`.next/`).
   - `api/py/index.py`: mounts Python 3 FastAPI pricing & analytics service at `/api/py/*`.
   - `web/src/app/api/[[...route]]/route.ts`: mounts Express REST API at `/api/v1/*` and Swagger UI at `/api/v1/docs`.
4. Set Environment Variables in Vercel Project Settings:
   - `DATABASE_URL`: Supabase Transaction Pooler URL (port `6543`)
   - `JWT_SECRET`, `JWT_REFRESH_SECRET`, `WEBHOOK_SECRET`, `DOCUMENT_SIGNING_SECRET`: 32+ random characters each
   - `PY_SERVICE_URL`: leave unset on Vercel so `env.ts` automatically resolves `https://${VERCEL_URL}/api/py` (or set explicitly to your production domain `https://<your-app>.vercel.app/api/py`)
   - `NODE_ENV`: `production`
5. Verify live endpoints:
   - `GET https://<your-domain>/api/v1/health`
   - `GET https://<your-domain>/api/v1/ready`
   - `GET https://<your-domain>/api/py/health`
   - `GET https://<your-domain>/api/v1/docs`

## Option B: Docker Compose + Caddy HTTPS (Self-Hosted / VM)
1. Copy `.env.example` to `.env` and populate strong secrets.
2. Start the full stack (`postgres`, `redis`, `py`, `backend`, `worker`, `web`, `caddy`):
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. Encrypted backup & restore drill:
   ```bash
   ./scripts/backup.sh ./backups
   ./scripts/restore.sh ./backups/insurecore-<timestamp>.sql.enc
   ```
