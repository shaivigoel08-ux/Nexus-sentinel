# NEXUS SENTINEL — PHASE 8 MASTER PLAN

## 1. Objective
Complete the final integration, scenario evaluation, research validity, performance/reliability, security/operations, production readiness, and frontend validation for NEXUS SENTINEL on branch `feat/phase8-final-integration` (base `main` at `b89684a`).

## 2. Workstreams
- **8.1 System-Wide Integration**: Connect Phase 3 telemetry to `Phase5Pipeline` via `app/services/phase8_integration/` (`p8_integration_records`, Alembic `0007`, `/api/v1/phase8/*`) without modifying frozen Phase 1–5 source.
- **8.2 Scenario Evaluation**: Deterministic `Phase8ScenarioRunner` covering normal, campaign, IOC-positive/negative, duplicate/concurrent, invalid/failure-recovery, and response approval/rejection/rollback flows.
- **8.3 Research & Scientific Validity**: Post-inference evaluation (`compute_post_inference_metrics`), strict ground-truth exclusion (`FORBIDDEN_INFERENCE_FIELDS`, `assert_no_ground_truth_leakage`), and Phase 4 frozen artifact traceability.
- **8.4 Performance & Reliability**: Latency (`p50`/`p95`/`p99`/`mean`/`max`), `tracemalloc` peak memory, concurrent duplicate safety, Alembic `0007` roundtrip, and WebSocket `ConnectionManager` cleanup.
- **8.5 Security & Operations**: Threat model, fail-closed `X-Analyst-Token` enforcement across all Phase 8 endpoints, simulated-only response isolation, and `0`-vulnerability npm dependency posture.
- **8.6 Production Architecture Readiness**: Render/Vercel/Neon deployment architecture, environment variable matrix, and future migration runbook (no production connection or migration executed).
- **8.7 Frontend Validation**: Zero `act(...)` warnings in `hooks_and_console.test.tsx`, `18/18` Vitest, Next.js `16.5.3` build (`14/14` routes), and `5/5` Playwright E2E workflows (`phase7.spec.ts` + `phase8.spec.ts`).
- **8.8 Final Release Candidate & Acceptance**: Full documentation under `docs/phase8/` and evidence-backed readiness reporting.
