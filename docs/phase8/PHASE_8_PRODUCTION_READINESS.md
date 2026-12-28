# NEXUS SENTINEL — PHASE 8 PRODUCTION READINESS

## 1. Target Deployment Architecture (Future Post-Phase-8)
- **Frontend**: Vercel (Next.js `16.5.3`, React `19.1.1`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`).
- **Backend**: Render (FastAPI + Uvicorn single-worker process due to in-memory `SimulationEngine._campaign_cursor` and `SlidingWindowLimiter`).
- **Database**: Neon PostgreSQL (`DATABASE_URL` with `sslmode=require`, Alembic `0001`–`0007`).

## 2. Environment Variable Matrix
| Variable | Local / Isolated Test | Future Production |
| :--- | :--- | :--- |
| `ENVIRONMENT` | `development` | `production` |
| `DATABASE_URL` | Local SQLite / Docker Postgres | Neon PostgreSQL (`sslmode=require`) |
| `PHASE7_TEST_POSTGRES_URL` | Dedicated Neon child branch (`phase7-concurrency-test`) | Unset |
| `ALLOW_SQLITE_FALLBACK` | `true` (local/CI) | `false` |
| `ANALYST_API_KEY` | Non-empty test token | High-entropy secret (fail-closed `503` if empty) |
| `FRONTEND_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Exact Vercel origin(s) |
| `NEXT_PUBLIC_API_URL` | `http://127.0.0.1:8000/api/v1` | Render HTTPS `/api/v1` |
| `NEXT_PUBLIC_WS_URL` | `ws://127.0.0.1:8000/ws` | Render WSS `/ws` |

## 3. Future Production Migration Runbook
1. Verify `current_database()` and Neon branch identity (never assume from hostname alone).
2. Take a Neon branch snapshot/backup before any DDL.
3. Inspect `alembic_version`: note that the Phase 7 child branch `phase7-concurrency-test` had `0` rows in `alembic_version` despite `26` existing tables — verify whether production `alembic_version` is populated or requires `alembic stamp a3c9e12b4f10` prior to `alembic upgrade head` (`b7d4f20a8c31`).
4. Run `alembic upgrade head` and verify `p8_integration_records` + `/health`.
5. Rollback: `alembic downgrade a3c9e12b4f10` (or restore Neon snapshot).
