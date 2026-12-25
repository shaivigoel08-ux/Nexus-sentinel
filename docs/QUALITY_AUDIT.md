# NEXUS SENTINEL — Quality Audit & Verification Record

All results below were produced by actually running the commands on the workspace copy (`C:\Users\goelf\OneDrive\Desktop\Nexus-sentinel`). Nothing is claimed without a corresponding run.

## Verified checks

### Backend unit & integration suite

```powershell
& "C:\Users\goelf\AppData\Local\Python\pythoncore-3.14-64\python.exe" -m pytest -q --tb=no
```

Result: **16 passed, 102 warnings in 62.77s**. Warnings are non-blocking Starlette/FastAPI deprecation notices (`anyio.abc.BlockingPortal`, `asyncio.iscoroutinefunction` on Python 3.14).

### Live REST, security, simulation and WebSocket regression

Against `uvicorn app.main:app --host 127.0.0.1 --port 8010` with `ALLOW_SQLITE_FALLBACK=true`:

```powershell
& "C:\Users\goelf\AppData\Local\Python\pythoncore-3.14-64\python.exe" -u <e2e_verify.py>
```

Result: **36 / 36 passed**, covering:

- `GET /health`, `/docs`, `/openapi.json`, `/api/v1/status`, dashboard, topology, analytics, simulation status/scenarios, detection stats/threats, telemetry stats/events, incidents, response actions, node intelligence — all `200`.
- CORS preflight from `http://localhost:3000` → `200` with matching `access-control-allow-origin`.
- `POST /api/v1/telemetry/generate` (6 `credential_storm` events) → 6 new ML detections with CRITICAL severity, feature contributions and explanations.
- `GET /api/v1/intelligence/assessment/{id}` → recommendations and risk evidence present.
- Token gate: invalid token → `403`, missing token → `403`, direct `PATCH /api/v1/incidents/{id}` to `contained` → `409`, duplicate approval → `409`.
- Approved simulated containment → `200` (`simulated: true`), approved simulated recovery → `200` (`simulated: true`), both recorded in `response_actions` and audit timeline.
- Simulation `start` → `running`; after 4.5s (2s ticks) → `events_processed >= 8` and `detections_created >= 1`; `pause`, `resume`, `reset` → `200`.
- WebSocket `/ws`: `connection` hello, `ping` → `pong`, `subscribe` ack and live `telemetry` broadcast after generating a batch.

### Frontend quality gates

```powershell
cd frontend
npm run typecheck     # tsc --noEmit → 0 errors
npm run lint          # eslint . → 0 problems
npm run build         # Next.js 15.5.31 → compiled successfully, 12 static routes
```

### Browser end-to-end UI check

Using the in-app Chromium browser against `http://localhost:3000` connected to the live backend on port `8010`:

- All 8 pages (`/`, `/network`, `/telemetry`, `/detection`, `/incidents`, `/intelligence`, `/simulation`, `/analytics`) rendered real backend data with **zero console errors** after adding the app icon/favicon.
- Header showed `LIVE STREAM` WebSocket state and live event counter.
- **AI Intelligence** interactive flow: selected the open incident, entered the analyst approval token, clicked **Approve Simulated Containment** (status transitioned to `CONTAINED`, Recovery button enabled, audit action `isolate_node` appeared), then clicked **Execute Simulated Recovery** (status `RECOVERED`, `simulated_recovery` audit action appeared).
- **Simulation Control** interactive flow: Start button transitioned session to `SIM RUNNING`, ticks processed telemetry and detections, and lifecycle controls reflected state.

## Defects discovered and fixed during verification

| Area | Defect | Fix |
|---|---|---|
| ORM | Ambiguous foreign key between `NetworkNode.telemetry` and detections | Explicit `foreign_keys` on relationship |
| Schemas | Pydantic computed-field defaults on `ThreatDetectionOut` / `SecurityIncidentOut` | Explicit `model_config` / field definitions |
| WebSockets | Sync worker-thread services could not broadcast from their thread | `ConnectionManager.bind_loop()` + `broadcast_sync()` via `run_coroutine_threadsafe` |
| Time handling | Naive/aware datetime comparison errors in dashboard/analytics | `as_utc` normalization at serialization boundaries |
| Detection | Detections not consistently correlated to incidents | Deterministic detection→incident correlation |
| Seed | Historical contained/recovered incidents had no matching response/audit actions | Seeding executes real `approve_containment` / `recover_node` with `settings.analyst_api_key` |
| ML classification | Simulation tick crash (`TypeError: 'NoneType' object is not subscriptable` in `classify.py` when an anomaly had no positive z-score feature) | Guarded `primary` / `z_score` formatting in `backend/app/ml/classify.py`; simulation then ran 16 events / 4 detections cleanly |
| Frontend API mapping | Scenario catalog uses `name`, evidence uses `source`/`fact`/`contribution`, feature contributions use `abs_z_score`/`label`, unzoned UTC timestamps | Updated `types/sentinel.ts`, simulation, intelligence and detection views, and `formatTime` UTC normalization |
| Frontend UX | Missing favicon produced 404 console errors | Added `public/favicon.ico` and `src/app/icon.svg` |
| Environment | Stale nested-copy servers bound ports 8000/3000 | Stopped stale processes; only workspace servers used for final verification |

## Known limitations & security notes

- **PostgreSQL via Docker was not executable on this host** (`docker` command unavailable). The primary `DATABASE_URL` and `docker-compose.yml` (PostgreSQL 16, health check, persistent volume) are configured, and Alembic `upgrade head` succeeded on SQLite fallback; live PostgreSQL connectivity remains unverified here.
- **Optional LLM narrative enrichment** (`LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL`) was not exercised; all verified assessments used the deterministic explanation path.
- **`NEXT_PUBLIC_ANALYST_TOKEN`** is a browser-visible sandbox convenience. The authoritative gate is the backend `ANALYST_API_KEY` check; production deployments must issue short-lived server-side approval tokens and keep the secret out of client bundles.
- Anomaly score is a bounded monotonic transform of Isolation Forest `-score_samples` (a deviation index, not a probability), and confidence is threshold-margin confidence. See `docs/ML_EVALUATION.md`.
- Synthetic telemetry and responses modify only local database rows; no real network action is ever performed.
