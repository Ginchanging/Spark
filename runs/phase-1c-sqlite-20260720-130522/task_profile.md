# Task Profile: phase-1c-sqlite

## Sources

- Task statement: `AGENTS.md`, root `IMPLEMENTATION_PLAN.md` Phase 1C, and the user-approved Phase 1C implementation plan.
- Dataset path: None; tests must use synthetic Demo data and temporary SQLite files.
- Official checker/baseline: Existing Python unittest suite (`python -m unittest discover -v`).
- Rule or AI-assistance source: Repository instructions supplied by the user; AI may inspect, edit, and execute tests but must not commit/push or touch protected infrastructure/private data.

## Data

- Train files: Not applicable.
- Test files: Existing `tests/contracts`, `tests/privacy`, `tests/phase1b`; new `tests/phase1c`.
- Target/label columns: Not applicable.
- ID columns: SQLite `memory_id`, `action_id`, `audit_id`; `session_id` links actions/audit metadata.
- Provided splits/features: Phase 1C persistence rules and fixed Mock scenario.
- External data/model policy: No external data, model calls, media, model weights, or real user data; standard-library `sqlite3` only.

## Metric and Validation

- Official metric: All contract/privacy/Phase 1B/Phase 1C tests pass; persistent fixed Mock E2E succeeds 5/5.
- Local validation strategy: Isolated temporary databases, restart/reopen tests, direct database privacy scans, API contract tests, and full regression.
- Score scale: Pass/fail plus exact unittest sample counts; no P95 because this phase does not schedule 20+ performance samples.
- Public/private split behavior: Not applicable.
- Submission limits: No competition upload in this phase; stop after Phase 1C and wait for review.

## Submission Format

- Required prediction file: Not applicable.
- Required columns: Not applicable.
- Required package name: Not applicable.
- Package contents: Local source/tests only; runtime SQLite/WAL/SHM excluded from Git.
- Format checker command: `git diff --check`; Python unittest discovery is the functional checker.

## Writeup and Evidence Requirements

- Required logs: Exact commands, test counts/results, 5/5 E2E evidence, working-tree checks.
- Required screenshots: None requested for this implementation phase.
- Required failure cases/slices: Invalid memory requests, deletion persistence, migration idempotence, PENDING/APPROVED/EXPIRED/RUNNING restart behavior, success/rejection/failure recovery, privacy-safe audit/action rows.
- Required AI-use statement details: AI inspected and modified local source/tests and ran synthetic tests; it did not access real user media/data, models, infrastructure, or submit/push changes.
- Final artifact hashes to report: Evidence ledger hashes for final test logs and relevant generated evidence, if retained.
