# InsureCore Emergency Hotfix Procedure (Assessment 10)

1. Create a `hotfix/<issue-id>` branch from the latest release tag (e.g. `v1.0.0`).
2. Never edit previously applied SQL files in `db/migrations/`; add a new forward-only migration (`003_...sql`).
3. Any change to rating/eligibility rules (`py/app/engine.py`) requires bumping `rule_version` (`v1.2`) and updating `rating_rules`.
4. Run `python -m pytest`, `npm --prefix backend test`, and `npm --prefix web run build` before opening PR.
5. Tag patch release (`v1.0.1`) after approval and review.
