# NEXUS SENTINEL — Development Guide

## Prerequisites

- Python 3.11+ (validated on 3.14 with pinned wheels in `backend/requirements.txt`)
- Node.js 20+ and npm (validated on Node 26.13 / npm 11.20)
- Docker + Docker Compose for PostgreSQL 16 (optional locally if SQLite fallback is enabled)

## First-time setup

```bash
# 1. Database (PostgreSQL via Compose)
docker compose up -d

# 2. Backend
cd backend
cp .env.example .env
# Edit .env: set ANALYST_API_KEY to a local development secret.
python -m venv .venv
# Windows: .venv\Scripts\activate  |  POSIX: source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
alembic upgrade head
uvicorn app.main:app --host 127.0.0.1 --port 8000

# 3. Frontend (second terminal)
cd frontend
cp .env.example .env.local
# Set NEXT_PUBLIC_API_URL=http://127.0.0.1:8000/api/v1
#     NEXT_PUBLIC_WS_URL=ws://127.0.0.1:8000/ws
#     NEXT_PUBLIC_ANALYST_TOKEN= (leave blank; enter token in the UI)
npm install
npm run dev
```

If PostgreSQL is unavailable, set `ALLOW_SQLITE_FALLBACK=true` in `backend/.env` (already the example default). On first startup the backend creates `backend/nexus_sentinel.db` and seeds 128 nodes, 290 links, baseline telemetry and three historical scenarios.

> On this development machine Docker was not installed; the live verification used `ALLOW_SQLITE_FALLBACK=true` with `backend/nexus_sentinel.db`. `docker-compose.yml` is configured for PostgreSQL 16 with health check and persistent volume, but `docker compose config` could not be executed locally.

## Configuration reference

See `backend/.env.example` and `frontend/.env.example`. Never commit `.env`, `.env.local` or real secrets; `.gitignore` excludes them together with the SQLite database and trained ML artifacts.

Key backend variables:

- `DATABASE_URL`, `ALLOW_SQLITE_FALLBACK`
- `FRONTEND_URL`, `FRONTEND_ORIGINS`
- `ANALYST_API_KEY` ( gates `approve`/`reject`/`recover`)
- `DETECTION_THRESHOLD` (default `0.35`)
- `SIMULATION_TICK_SECONDS` (default `2.0`)
- `MODEL_ARTIFACT_DIR` (default `app/ml/artifacts`)
- `MAX_REQUEST_BYTES`, `DEBUG`, `ENVIRONMENT`
- `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (optional narrative enrichment; deterministic fallback)

## Database migrations

Alembic configuration in `backend/alembic.ini` and `backend/alembic/env.py` resolves the URL from `settings.effective_database_url`.

```bash
cd backend
alembic upgrade head
alembic revision --autogenerate -m "describe change"
```

Initial migration: `backend/alembic/versions/0001_initial_sentinel_schema.py` (revision `b5938ea9f84f`).

## ML artifacts & evaluation

The persisted `StandardScaler`, `IsolationForest` and evaluation metadata live in `backend/app/ml/artifacts/` (gitignored) and are created on demand from deterministic synthetic training data.

```bash
cd backend
python -m app.ml.evaluation
```

See `docs/ML_EVALUATION.md` for held-out precision/recall/F1/FPR and interpretation of anomaly score and confidence.

## Quality commands

```bash
# Backend
cd backend
pytest -q

# Frontend
cd frontend
npm run typecheck
npm run lint
npm run build
npm run start
```

## Recommended local workflow

1. Open `http://localhost:3000` and verify the header shows `LIVE STREAM` (WebSocket connected).
2. On **Simulation Control**, start `Credential Storm`, observe ticks in the live WebSocket feed, then pause/resume.
3. On **Incidents**, select an open incident and inspect its audit timeline.
4. On **AI Intelligence**, enter your `ANALYST_API_KEY` in the token field, approve simulated containment, then execute simulated recovery; verify the node status and connection states change on **Network Topology** and the actions appear in **Response Audit Trail**.
5. On **Telemetry Stream**, generate a manual batch and watch detections/incidents and analytics update.
6. Use **Reset Environment** on Simulation Control to restore the deterministic seeded state.

## Project conventions

- Backend: SQLAlchemy 2 sessions via `SessionLocal` context managers, Pydantic v2 schemas, UTC-naive DB timestamps normalized to aware UTC at serialization boundaries (`as_utc`), structured JSON logging (`app/core/logging.py`).
- Frontend: TypeScript strict mode, `@/*` path alias to `src/*`, Tailwind design tokens in `tailwind.config.ts`, client data fetching through `useApi`, live state through `SentinelContext`.
- No fake UI success states; every view reflects a backend response or explicit error/loading/empty/disconnected state.
