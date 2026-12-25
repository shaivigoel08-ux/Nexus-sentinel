# NEXUS SENTINEL

An AI-powered defensive cybersecurity intelligence and synthetic incident simulation platform.

> **Synthetic Environment Notice:** All network nodes, telemetry streams, threat detections, and response actions in NEXUS SENTINEL are synthetic. No real infrastructure or production network is contacted or modified.

## Overview

NEXUS SENTINEL combines a FastAPI backend, a scikit-learn anomaly detection pipeline, a deterministic decision-intelligence engine (with an optional LLM explanation layer), and a Next.js dashboard for real-time monitoring via WebSockets.

### Key Capabilities

- **Dashboard (`/`)**: Live operational overview of synthetic network health, active incidents, and simulation status.
- **Network Topology (`/network`)**: Interactive node-and-link visualization powered by Cytoscape.
- **Telemetry (`/telemetry`)**: Synthetic host and network telemetry monitoring.
- **Threat Detection (`/detection`)**: `IsolationForest` + `StandardScaler` anomaly scoring across five synthetic anomaly categories (see [ML Evaluation](docs/ML_EVALUATION.md)).
- **Incidents & Response (`/incidents`)**: Incident lifecycle tracking, audit timelines, and analyst triage notes.
- **Decision Intelligence (`/intelligence`)**: Deterministic risk reasoning, evidence synthesis, and token-gated simulated containment/recovery (`approval_token` in the request body matched against `ANALYST_API_KEY`).
- **Simulation (`/simulation`)**: Configurable synthetic attack/anomaly scenario runner with periodic ticks.
- **Analytics (`/analytics`)**: Detection, risk, and incident metrics visualized with Recharts.

## Tech Stack

- **Backend**: Python, FastAPI, Uvicorn, SQLAlchemy 2.0, Alembic, PostgreSQL 16 (with optional SQLite fallback), scikit-learn, WebSockets
- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Cytoscape, Recharts, Framer Motion
- **Infrastructure**: Docker Compose (`postgres:16-alpine`)

## Repository Structure

```text
Nexus-sentinel/
├── backend/
│   ├── alembic/                  # Database migrations
│   ├── app/
│   │   ├── api/v1/               # FastAPI v1 routers (dashboard, network, telemetry, detection, incidents, intelligence, response, simulation, analytics)
│   │   ├── core/                 # Settings, logging, error handlers, security/rate limiting
│   │   ├── database/             # SQLAlchemy session & initialization
│   │   ├── ml/                   # IsolationForest detector & evaluation script
│   │   ├── models/               # ORM models
│   │   ├── schemas/              # Pydantic schemas
│   │   ├── services/             # Business logic, seeding, risk & intelligence
│   │   ├── simulation/           # Synthetic simulation engine & scenarios
│   │   ├── websocket/            # WebSocket connection manager (/ws)
│   │   └── main.py               # FastAPI entrypoint
│   ├── tests/                    # Pytest test suite
│   ├── .env.example              # Backend environment template
│   ├── requirements.txt          # Production dependencies
│   └── requirements-dev.txt      # Test dependencies (pytest, httpx)
├── frontend/
│   ├── src/
│   │   ├── app/                  # Next.js App Router pages
│   │   ├── components/           # Shared UI & AppShell
│   │   ├── contexts/             # SentinelContext
│   │   ├── hooks/                # API hooks
│   │   ├── services/             # REST & WebSocket clients
│   │   └── ...                   # Feature modules (analytics, dashboards, intelligence, network-map, simulation, threat-detection)
│   ├── .env.example              # Frontend environment template
│   └── package.json
├── docs/
│   ├── ARCHITECTURE.md           # System architecture & data flow
│   ├── API_CONTRACT.md           # REST & WebSocket endpoints
│   ├── DEVELOPMENT.md            # Local setup, migrations & workflows
│   ├── ML_EVALUATION.md          # Synthetic anomaly detection evaluation report
│   └── QUALITY_AUDIT.md          # Verification results & security notes
├── .gitignore
├── docker-compose.yml            # Local PostgreSQL service
└── README.md
```

## Getting Started

### 1. Database (Optional — SQLite Fallback Supported)

To run with PostgreSQL via Docker:

```bash
docker compose up -d
```

If `ALLOW_SQLITE_FALLBACK=true` is set in `backend/.env` and PostgreSQL is unreachable, the backend automatically falls back to `backend/nexus_sentinel.db`.

### 2. Backend Setup

```bash
cd backend
cp .env.example .env
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8010
```

- Health check: `http://127.0.0.1:8010/health`
- Interactive API docs (Swagger UI): `http://127.0.0.1:8010/docs`
- ReDoc: `http://127.0.0.1:8010/redoc`

### 3. Frontend Setup

Ensure `frontend/.env.local` points to your running backend URL and port (e.g., `8010` if running uvicorn on `8010`, or `8000` if using the `.env.example` default):

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Default / Example |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:postgres@localhost:5432/nexus_sentinel` |
| `ALLOW_SQLITE_FALLBACK` | Fall back to `nexus_sentinel.db` if Postgres is unreachable | `true` (in `.env.example`) |
| `FRONTEND_URL` | Primary frontend origin for CORS | `http://localhost:3000` |
| `FRONTEND_ORIGINS` | Comma-separated allowed CORS origins | `http://localhost:3000,http://127.0.0.1:3000` |
| `ANALYST_API_KEY` | Secret matched against `approval_token` for containment/rejection/recovery | change me (local example only) |
| `LLM_API_KEY` | Optional API key for LLM explanation enrichment | *(empty)* |
| `LLM_BASE_URL` | Optional OpenAI-compatible base URL | *(empty)* |
| `LLM_MODEL` | Optional LLM model name | *(empty)* |
| `DETECTION_THRESHOLD` | Anomaly score threshold | `0.35` |
| `SIMULATION_TICK_SECONDS` | Interval between simulation ticks | `2.0` |
| `MAX_REQUEST_BYTES` | Maximum POST/PATCH/PUT body size | `1048576` |

### Frontend (`frontend/.env.local`)

| Variable | Description | Example |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | Backend REST API base URL | `http://127.0.0.1:8010/api/v1` |
| `NEXT_PUBLIC_WS_URL` | Backend WebSocket URL | `ws://127.0.0.1:8010/ws` |
| `NEXT_PUBLIC_ANALYST_TOKEN` | Optional local-dev convenience prefill for the analyst token field (left blank in `.env.example`; do not commit a real secret) | *(empty)* |

## Testing & Verification

### Backend Tests

```bash
cd backend
pip install -r requirements-dev.txt
pytest
```

### ML Model Evaluation

```bash
cd backend
python -m app.ml.evaluation
```

See [docs/ML_EVALUATION.md](docs/ML_EVALUATION.md) for held-out metrics, confusion matrix, and limitations.

### Frontend Checks

```bash
cd frontend
npm run lint
npm run typecheck
npm run build
```

### Further Reading

- [Architecture & Data Flow](docs/ARCHITECTURE.md)
- [API & WebSocket Contract](docs/API_CONTRACT.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Quality Audit & Verification](docs/QUALITY_AUDIT.md)

> **Security note:** `NEXT_PUBLIC_*` variables are embedded in client bundles. `NEXT_PUBLIC_ANALYST_TOKEN` is a sandbox convenience only; a production deployment must issue short-lived approval tokens from a server-side authenticated session and keep the approval secret exclusively on the backend.
