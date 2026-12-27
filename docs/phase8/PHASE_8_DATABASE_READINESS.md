# NEXUS SENTINEL — PHASE 8 DATABASE READINESS

## 1. Additive Migration (`0007_phase8_integration_records.py`)
- Revision `b7d4f20a8c31` (`down_revision = "a3c9e12b4f10"`), adding `p8_integration_records` (`FK telemetry_events.id ON DELETE CASCADE`, unique `processing_uid`, unique `idempotency_key`).
- Verified `alembic upgrade head -> downgrade a3c9e12b4f10 -> upgrade head` on isolated temporary SQLite (`test_phase86_alembic_0007_upgrade_downgrade_roundtrip`).

## 2. Production Database Boundary
- Production Neon was **not** accessed, stamped, or migrated during Phase 8.
- Historical Phase 7 finding carried forward: `phase7-concurrency-test` (`neondb`) had `26` tables and `0` rows in `alembic_version`; post-Phase-8 production rollout must inspect `alembic_version` before running `alembic upgrade head`.
