# NEXUS SENTINEL — Architecture

## Design principles

1. **Synthetic by construction.** All 128 assets (`NS-GW-*`, `NS-CLD-*`, `NS-SRV-*`, `NS-DB-*`, `NS-EPT-*`), 290 links, telemetry, IPs (`10.x.x.x`), scenarios and response effects live in a local database. No real network device, firewall, DNS or endpoint is contacted.
2. **Real pipeline, simulated effects.** Telemetry ingestion, feature scaling, Isolation Forest scoring, classification, risk scoring, incident correlation, audit logging and WebSocket fan-out execute genuine code. Only the containment/recovery *effects* are simulated (node status and link `active` flags in the database).
3. **Explicit human approval.** Destructive state transitions cannot be reached via ordinary incident PATCH; `approve`, `reject` and `recover` require `approval_token` matching `ANALYST_API_KEY`.
4. **Observable states.** Every page renders backend data with explicit loading, error, empty and WebSocket disconnected/reconnecting states; no fabricated success states.

## Component topology

```text
                        ┌──────────────────────────────┐
                        │ Next.js 15 App Router (3000) │
                        │ 8 pages · Tailwind · Framer  │
                        │ Cytoscape · Recharts · Lucide│
                        └────────┬───────────┬─────────┘
                    REST /api/v1 │           │ /ws (WebSocket)
                                 ▼           ▼
                        ┌──────────────────────────────┐
                        │ FastAPI (8010 / configured)  │
                        │  middleware: CORS · rate ·    │
                        │  body size · error handlers   │
                        └────────┬───────────┬─────────┘
                                 │           │
              ┌──────────────────┘           └───────────────────┐
              ▼                                                  ▼
 ┌─────────────────────────────┐                   ┌────────────────────────┐
 │ Application services        │                   │ ConnectionManager      │
 │  seed · telemetry · detection│                  │  channel subscriptions │
 │  risk · intelligence ·       │ ──broadcast_sync─▶│  ping/pong · fan-out   │
 │  response · dashboard ·      │   (thread-safe)   └────────────────────────┘
 │  analytics · queries         │
 └──────────┬───────────────────┘
            │
            ▼
 ┌─────────────────────────────┐       ┌──────────────────────────────┐
 │ SQLAlchemy 2 ORM (11 tables)│◀─────▶│ PostgreSQL 16 (Docker)       │
 │ Alembic migration 0001      │       │ or SQLite local fallback      │
 └─────────────────────────────┘       └──────────────────────────────┘
            │
            ▼
 ┌─────────────────────────────┐
 │ Persisted ML artifacts      │
 │ StandardScaler +            │
 │ IsolationForest + metrics   │
 │ (app/ml/artifacts)          │
 └─────────────────────────────┘
```

## Data model (`backend/app/models/sentinel.py`)

| Table | Purpose |
|---|---|
| `network_nodes` | 128 synthetic assets: type, status, zone, criticality, exposure, synthetic IP, risk score, tier |
| `network_connections` | 290 directed links with `link_type`, bandwidth, latency, `active` (set false on simulated isolation) |
| `simulation_sessions` | Lifecycle (`idle`/`running`/`paused`), scenario, target, seed, counters |
| `telemetry_events` | 10 engineered features + `scenario_tag`, `synthetic_label`, protocol, timestamps |
| `threat_detections` | ML anomaly score, threshold, confidence, category, severity, explanation, feature contributions |
| `security_incidents` | Correlated detection → incident, status, risk score, analyst decision, JSON timeline |
| `risk_assessments` | Deterministic 0-100 score plus evidence factor contributions |
| `ai_recommendations` | Prioritized action suggestions and approval status |
| `response_actions` | Token-gated simulated actions, actor, approval note, `details` and `result` JSON |
| `audit_logs` | Append-only-style operational audit trail (seed, telemetry, detection, response, simulation) |
| `ml_model_metadata` | Persisted model version, training parameters and evaluation metrics |

## End-to-end data flow

1. **Seed** (`services/seed.py`): Creates 128 nodes across six tiers (gateway → cloud → server/database → endpoint), 290 connections, one simulation session, 240 baseline normal events, three historical scenarios and their complete response/audit chain (one contained, one recovered, one open).
2. **Telemetry generation** (`services/telemetry.py`, `simulation/scenarios.py`):
   - Manual batch via `POST /api/v1/telemetry/generate` or async ticks via `simulation/engine.py`.
   - Normal events sample a synthetic baseline; scenario events inject deviations (auth failures, egress ratio, CPU/memory, connection frequency, packet loss).
   - Every event is persisted first, then scored.
3. **ML detection** (`ml/features.py`, `ml/detector.py`, `ml/classify.py`):
   - `StandardScaler` + `IsolationForest` persisted via joblib; threshold `0.35` from held-out evaluation (see [ML_EVALUATION.md](ML_EVALUATION.md)).
   - `anomaly_score` is a bounded monotonic transform of `-score_samples` (deviation index, not a probability).
   - `confidence` is threshold-margin confidence: `0.5 + 0.5*tanh((score - threshold)/0.25)` clamped to `[0.05, 0.99]`.
   - Feature contributions are baseline z-scores (`value`, `z_score`, `abs_z_score`, `direction`) mapped to one of five deterministic threat categories and a severity tier.
4. **Incident & risk** (`services/detection.py`, `services/risk.py`, `services/queries.py`):
   - Anomalies are correlated to an open incident for the affected node (avoiding duplicate open incidents per node).
   - Composite risk score combines ML deviation, severity weight, node criticality/exposure and topology context; stored in `risk_assessments`.
5. **Decision intelligence** (`services/intelligence.py`):
   - Synthesizes summary, business impact, evidence factors, prioritized `ai_recommendations` and recovery guidance.
   - Default explanation source is `deterministic`; optional OpenAI-compatible enrichment is available when `LLM_*` env vars are configured, with deterministic fallback.
6. **Approved response** (`services/response.py`):
   - `approve` (status `open`/`investigating` → `contained`): validates `approval_token`, sets node `isolated`, marks incident-link connections inactive, updates recommendations and writes `response_actions` + `audit_logs` + incident timeline.
   - `reject`: records rejection with reason, leaves topology unchanged.
   - `recover` (status `contained` → `recovered`): validates token, sets node `healthy`, restores connections, writes audit trail.
   - Invalid transitions return `409`; missing/invalid token returns `403`; direct `PATCH` to `contained`/`recovered` returns `409`.
7. **Live updates** (`websocket/manager.py`):
   - `/ws` sends `connection` hello, accepts `ping`/`pong` and `subscribe`, and broadcasts `telemetry`, `detection`, `incident`, `node`, `simulation`, `response` events.
   - `bind_loop()` + `broadcast_sync()` bridges synchronous worker-thread services onto the asyncio event loop via `asyncio.run_coroutine_threadsafe`.
8. **Frontend**:
   - `SentinelProvider` owns the single WebSocket lifecycle (exponential backoff reconnect, heartbeat, bounded event feed, throttled cache invalidation).
   - `useApi` fetches REST data with `AbortController`, loading/error states and refresh triggered by `refreshToken`.
   - All eight pages are client components over a dark operational design system; Cytoscape graph is dynamically imported client-side.

## Security boundaries

- CORS allowlist from `FRONTEND_URL` / `FRONTEND_ORIGINS`.
- Request body cap (`MAX_REQUEST_BYTES`) and per-client rate limiting (`app/core/security.py`).
- Secret configuration through environment variables; `.env` is gitignored; `.env.example` contains no real secret.
- Response actions are token-gated and audit logged.
- **Deployment caveat:** `NEXT_PUBLIC_ANALYST_TOKEN` is embedded in browser JavaScript and is only a sandbox convenience. A production deployment must authenticate analysts server-side and issue short-lived scoped approval tokens; never ship a long-lived approval secret in a public frontend bundle.
