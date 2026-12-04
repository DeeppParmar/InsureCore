# InsureCore Known Limitations & Assumptions (Project 12)

1. **Synthetic Data & Sandboxes**: All users, policies, payment confirmations (`PAY-SBX-*`), identity verifications (`IDV-*`), and email/SMS outbox notifications use deterministic synthetic sandboxes. No real PII, financial cards, or medical records are processed.
2. **Object Storage**: Claim evidence documents default to private local/tmp disk storage (`STORAGE_DRIVER=local`) with SHA-256 integrity checksums and HMAC-signed short-lived download links. For multi-region persistence in production, wire Supabase Storage or S3 behind `backend/src/services/storage.ts`.
3. **Serverless Background Workers**: In Docker Compose (`docker-compose.yml`), `worker.ts` polls pending outbox items continuously. In Vercel serverless, outbox delivery executes synchronously inside the transaction boundary with dead-letter fallback and Administrator manual replay (`/api/v1/admin/outbox/:id/replay`).
4. **Advisory Analytics**: Python FastAPI claims analytics (`/analytics/claims-summary`) strictly returns `advisory_only: true` operational indicators and never auto-approves or auto-declines underwriting or claim payouts.
