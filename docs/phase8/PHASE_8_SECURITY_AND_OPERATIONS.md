# NEXUS SENTINEL — PHASE 8 SECURITY AND OPERATIONS

## 1. Threat Model Summary
| Asset | Threat Scenario | Existing Controls | Residual Risk / Future Path |
| :--- | :--- | :--- | :--- |
| Phase 8 Integration API | Unauthenticated campaign/event processing | `Depends(_require_analyst)` (`503` fail-closed in prod, `403` invalid/missing) | Single shared token -> post-Phase-8 per-user RBAC/JWT |
| Telemetry Mapping | Ground-truth leakage or malformed input | `TelemetryMappingService` finite/non-negative + `FORBIDDEN_INFERENCE_FIELDS` + `422` scope regex | None observed in inference path |
| Idempotency State | Duplicate/concurrent incident creation | DB unique `idempotency_key` + savepoint claim + atomic retry `UPDATE` | Single-process rate limiter (`SlidingWindowLimiter`) |
| Defensive Response | Unauthorized or real infra mutation | Simulated-only (`simulated=True`), approval gate, rejected actions blocked | None (no real infra adapters) |
| Audit Trail | Tampering with `Phase5AuditEvent` | SQLAlchemy `before_update`/`before_delete` listeners | ORM-only -> post-Phase-8 PostgreSQL trigger/role enforcement |
| Frontend Dependencies | Vulnerable packages | `npm audit --omit=dev` & `npm audit`: `0` vulnerabilities (`next@16.5.3`, `sharp@0.35.6`) | Periodic audit in CI |
