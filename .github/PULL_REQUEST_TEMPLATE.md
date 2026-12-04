## Summary
Describe the change, linked issue (`#...`), and which assessment or module is affected.

## Governance Checklist
- [ ] Rating/eligibility rule changes (`py/app/engine.py`, `rating_rules`) include a rule version bump and unit tests.
- [ ] Database schema changes use forward-only migrations in `db/migrations/` (never mutate prior applied SQL files).
- [ ] RBAC & record-level ownership tests pass (`npm --prefix backend test`).
- [ ] No secrets, `.env` files, or real policyholder PII committed.
