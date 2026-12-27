# NEXUS SENTINEL — PHASE 8 KNOWN LIMITATIONS

1. **Production DB & Migrations Deferred**: Production Neon integration and `alembic upgrade head` (`b7d4f20a8c31`) remain deferred until after Phase 8; `alembic_version` on the Phase 7 Neon child branch had `0` rows.
2. **Process-Local Runtime State**: `SimulationEngine._campaign_cursor` and `SlidingWindowLimiter` are in-memory single-process structures.
3. **ORM-Level Audit Immutability**: `Phase5AuditEvent` append-only enforcement uses SQLAlchemy listeners (`before_update`/`before_delete`), not PostgreSQL triggers/roles.
4. **Shared Analyst Token**: `X-Analyst-Token` uses a single shared secret without per-user RBAC or JWT expiration.
5. **Dual Phase 1 / Phase 5 Incident & Response Tables**: Legacy `SecurityIncident`/`ResponseAction` coexist with Phase 5 `Phase5Incident`/`Phase5ResponseExecution` for backward compatibility.
6. **Synthetic Benchmark Scope**: All telemetry, attacks, and defensive responses are synthetic; real-world SOC generalization is not claimed.
7. **PostgreSQL Concurrency for `p8_integration_records`**: Concurrent duplicate/stale-lease tests for `p8_integration_records` ran on SQLite WAL; PostgreSQL behavior is inferred from `with_for_update()` + unique constraints and not yet executed against Neon.
