# NEXUS SENTINEL — Phase 7 Concurrency Results

## 1. SQLite Deterministic Concurrency & Idempotency
- **Passed** (`test_phase5_improvements.py`, `test_phase5_complete.py`):
  - Savepoint (`begin_nested()`) conflict recovery for duplicate source creation, IOC ingestion, correlation, incident creation, and response idempotency keys.
  - Atomic `_claim_execution_transition()` (`SELECT ... FOR UPDATE` + conditional `UPDATE ... WHERE id == exe.id AND status == expected_status` checking `rowcount == 1`) preventing double-approval, approve-then-reject, and duplicate rollback.

## 2. PostgreSQL Row-Lock Contention
- **Status**: **PASSED (2-Run Repeatability Verified)** via `test_phase73_postgres_row_lock_contention` against dedicated Neon child branch `phase7-concurrency-test` (`ep-proud-truth-bsjurhtq.c-7.ap-southeast-1.aws.neon.tech`, `neondb`, PostgreSQL `18.7`, `sslmode=require`).
- **Methodology**: Verified existing schema via `inspect(eng)` without DDL/migrations, created unique per-run `p5_incidents` + `p5_response_executions` fixtures, and raced `approve_and_execute` vs `reject_action` across 2 sessions synchronized with `threading.Barrier(2, timeout=15.0)` inside `ThreadPoolExecutor(max_workers=2)`.
- **Observed Outcomes & Repeatability**:
  - Run 1 (`53aee3b8d14b`): `['approve:conflict', 'reject:ok']`, final `exe_status=REJECTED`, `inc_status=NEW` (`1 passed in 136.32s`).
  - Run 2 (`66213ff15a6d`): `['approve:conflict', 'reject:ok']`, final `exe_status=REJECTED`, `inc_status=NEW` (`1 passed in 140.09s`).
- **Cleanup & Post-Test Verification**: `try/finally` Core SQL cleanup removed only the run's `inc_uid`/`exe_uid` rows and verified `0` leftovers; post-test read-only check confirmed `26` tables, `0` `alembic_version` rows, and `0` leftover `p7-pg-lock-*` rows.
