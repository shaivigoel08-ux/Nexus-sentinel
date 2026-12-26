# NEXUS SENTINEL — Phase 1 Production Readiness Assessment

**Branch**: `feat/phase1-backend-reliability` (`d3a3082`)  
**Target Deployment**: Vercel (`https://nexus-sentinel-nine.vercel.app`) + Render (`https://nexus-sentinel-395b.onrender.com`) + Neon PostgreSQL

> This assessment distinguishes **verified** behavior from **partially verified** or **unverified** runtime assumptions. Passing functional validation on a testing database does not imply full production load or operational readiness.

---

## 1. Verified

- **PostgreSQL / Neon Schema & Migrations**: Alembic `upgrade head` (`b5938ea9f84f` → `c8a12f4e9102`) succeeded (`exit 0`) on Neon PostgreSQL 18.7; all 11 tables and all 7 Phase 1 FK indexes verified valid and ready.
- **URL Normalization & `psycopg` 3**: `postgres://` and `postgresql://` normalize to `postgresql+psycopg://`; `ALLOW_SQLITE_FALLBACK=false` connects strictly to PostgreSQL.
- **Fail-Closed Analyst Auth**: Missing or invalid `ANALYST_API_KEY` returns `403` (and `503` in `ENVIRONMENT=production` if unset).
- **N+1 Elimination & SQL Aggregations**: Paginated list endpoints execute `<= 6` SQL queries; analytics aggregations run in SQL (`COUNT`, `AVG`, `GROUP BY`).
- **Transaction & WebSocket Consistency**: Failed commits roll back and emit zero WS events; post-commit `emit_batch()` isolates per-client failures and deduplicates node updates; UTF-8 byte-length limit (`4096` bytes) enforced.
- **Frontend Build Integrity**: `npm ci`, `npm run lint`, `npm run typecheck`, and `npm run build` (Next.js 15.5.31, 12/12 routes) all exited `0` without modifying frontend contracts.
- **Backend Automated Suite**: `33 passed` (`pytest -q --tb=short`), `git diff --check` clean.

---

## 2. Partially Verified

- **Database Connection Pooling**: `pool_size=5`, `max_overflow=5`, `pool_recycle=280`, `pool_timeout=15`, `connect_timeout=10`, `pool_pre_ping=True` verified during single-client Neon testing; concurrent multi-client pool saturation and Neon 5-minute auto-suspend wake-up were not stress-tested.
- **Telemetry Generation Performance**: Confirmed functional on Neon (`3` events in `36.428s` over local WAN RTT), but `count=5` exceeded a `15s` timeout due to sequential per-event `db.flush()` + risk queries; co-located Render ↔ Neon latency is not yet measured.
- **Trusted Proxy Headers**: `TRUSTED_PROXY_HEADERS=false` (default) safely ignores spoofed headers in unit tests; Render's actual `True-Client-IP` / `X-Forwarded-For` header behavior has not yet been observed in live Render logs.

---

## 3. Not Yet Verified

- **Live Render & Vercel Production Deployment**: Backend has not yet been deployed to `https://nexus-sentinel-395b.onrender.com` or connected to `https://nexus-sentinel-nine.vercel.app`.
- **Render 512 MB RAM Headroom**: Actual process RSS under sustained simulation ticks and concurrent WebSocket clients has not been measured on Render.
- **WebSocket Concurrency at Cap**: `max_websocket_connections=100` is a conservative limit, not a load-tested capacity guarantee.
- **Sustained Simulation & Retention on Neon**: Continuous `SimulationEngine` ticks and `prune_old_records()` execution on Neon have not been observed over multi-hour runs.

---

## 4. Known Limitations

1. **Single-Worker Architecture (`--workers 1`)**: `SimulationEngine`, `ConnectionManager`, and `SlidingWindowLimiter` are in-memory; horizontal scaling or multiple Uvicorn workers is unsupported without external state (e.g., Redis).
2. **Free-Tier Hosting Constraints**:
   - **Render Free Tier**: Idle spin-down terminates active `/ws` connections and simulation loops, and adds cold-start latency.
   - **Neon Free Tier**: `0.5 GB` storage requires retention pruning; 5-minute compute auto-suspend adds ~1–3s wake-up latency on idle requests.
3. **Open Sandbox Endpoints**: `POST /api/v1/telemetry/generate`, `POST /api/v1/simulation/*`, and `PATCH /api/v1/incidents/{id}` remain unauthenticated to preserve existing frontend compatibility; only `/api/v1/response/{approve,reject,recover}` are token-gated.
4. **Static Shared Analyst Secret**: `ANALYST_API_KEY` is a shared static secret entered in the UI (never set `NEXT_PUBLIC_ANALYST_TOKEN` in Vercel).
5. **No Automated Backup/PITR Verification**: Neon branch/snapshot recovery procedures have not been tested end-to-end.

---

## 5. Recommended Next Steps

1. **Pre-Deploy**: Create a Neon snapshot/branch of the production database before running `alembic upgrade head`.
2. **Deploy Backend to Render** (`--workers 1`, `ENVIRONMENT=production`, `ALLOW_SQLITE_FALLBACK=false`, `TRUSTED_PROXY_HEADERS=false`, `ANALYST_API_KEY` set, `FRONTEND_URL`/`FRONTEND_ORIGINS` set to `https://nexus-sentinel-nine.vercel.app`).
3. **Post-Deploy Smoke Test & Monitoring**:
   - Verify `GET /health` (`connected: true`, `dialect: postgresql`).
   - Measure `POST /api/v1/telemetry/generate` (`count=5` and `count=20`) latency between Render and Neon.
   - Monitor Render memory RSS (< 512 MB), Neon storage (< 0.5 GB), and Render HTTP logs for `True-Client-IP` / `X-Forwarded-For` before considering `TRUSTED_PROXY_HEADERS=true`.
4. **Phase 2+ Roadmap**: Batch `risk.py` / `telemetry.py` round trips (per `PHASE_1_PERFORMANCE_FINDINGS.md`), add per-analyst session auth, and advance the enterprise digital twin.
