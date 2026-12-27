# NEXUS SENTINEL — Phase 7 E2E Test Strategy

## 1. Isolated Test Stack (`frontend/playwright.config.ts`)
- **Backend**: `uvicorn app.main:app --host 127.0.0.1 --port 8011` with `ENVIRONMENT=development`, `DATABASE_URL=sqlite:///./tmp_phase7_e2e.db`, `ALLOW_SQLITE_FALLBACK=true`, `ANALYST_API_KEY=phase7-e2e-analyst-token`. Never reads production credentials.
- **Frontend**: `next dev -H 127.0.0.1 -p 3011` pointing to `http://127.0.0.1:8011/api/v1` and `ws://127.0.0.1:8011/ws`.
- **Browser**: Playwright Chromium (`workers: 1`, `trace: retain-on-failure`, `screenshot: only-on-failure`).

## 2. Covered Workflows (`frontend/e2e/phase7.spec.ts`)
- **Workflow A**: Unauthenticated gate -> invalid token -> valid `X-Analyst-Token` session.
- **Workflow B**: Live 128-node Digital Twin topology, policies, and reachability trace.
- **Workflow C**: Synthetic Telemetry generation (`POST /api/v1/telemetry/generate` `200` with `credential_storm`, UI table verification) and invalid node error handling (`422` displayed cleanly).
- **Workflows D–H**: Live IOC ingestion -> simulated enrichment -> ML Explainability `/pipeline/process` -> Incident lifecycle `NEW -> TRIAGED` + note + deterministic assessment -> Simulated defensive response (`isolate_node` request -> approve -> rollback) -> Audit trail.
