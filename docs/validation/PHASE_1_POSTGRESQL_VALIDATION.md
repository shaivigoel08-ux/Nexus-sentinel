# NEXUS SENTINEL — Phase 1 Live PostgreSQL Validation

**Branch**: `feat/phase1-backend-reliability`  
**Approved Phase 1 Baseline Commit**: `d3a3082`  
**Validation Date**: 2026-12-26  
**Target Database**: `nexus-sentinel-testing` (isolated Neon PostgreSQL project; zero production data touched)

---

## A. Environment

- **Backend Framework**: FastAPI (`app.main:app`) served locally via Uvicorn at `127.0.0.1:8010`
- **Database**: Neon PostgreSQL (`nexus-sentinel-testing`)
- **Driver & ORM**: SQLAlchemy with `psycopg` (v3) via `postgresql+psycopg://` URL normalization
- **Fallback Mode**: `ALLOW_SQLITE_FALLBACK=false`
- **Runtime Mode**: `ENVIRONMENT=production`
- **Proxy Headers**: `TRUSTED_PROXY_HEADERS=false`

*(All credentials, connection strings, and tokens were read from `backend/.env` at runtime and are intentionally omitted from this document.)*

---

## B. Migration Verification

Alembic migrations were executed against the isolated `nexus-sentinel-testing` Neon database:

- **Initial sentinel schema**: `b5938ea9f84f` (`0001_initial_sentinel_schema.py`)
- **Phase 1 foreign-key indexes**: `c8a12f4e9102` (`0002_phase1_fk_indexes.py`)
- **Exit code**: `0`
- **Verified PostgreSQL server version**: `PostgreSQL 18.7 (70668ff2) on aarch64-unknown-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.2) 13.3.0, 64-bit`
- **Verified `alembic_version`**: `["c8a12f4e9102"]`

---

## C. Schema Verification (Read-Only)

Direct `SELECT` queries against `information_schema.tables`, `pg_index`, `pg_class`, and `pg_namespace` confirmed:

### Application Tables (11 / 11 Present)
- `ai_recommendations`
- `audit_logs`
- `network_connections`
- `network_nodes`
- `response_actions`
- `risk_assessments`
- `security_incidents`
- `simulation_sessions`
- `telemetry_events`
- `threat_detections`
- `users`
- *(plus `alembic_version`)*

No missing or unexpected tables were found.

### Phase 1 Foreign-Key Indexes (7 / 7 Valid & Ready)

| Index Name | Table | Exists | `indisvalid` | `indisready` |
|---|---|---|---|---|
| `ix_threat_detections_node_id` | `threat_detections` | Yes | `true` | `true` |
| `ix_threat_detections_telemetry_event_id` | `threat_detections` | Yes | `true` | `true` |
| `ix_security_incidents_node_id` | `security_incidents` | Yes | `true` | `true` |
| `ix_security_incidents_detection_id` | `security_incidents` | Yes | `true` | `true` |
| `ix_risk_assessments_incident_id` | `risk_assessments` | Yes | `true` | `true` |
| `ix_ai_recommendations_incident_id` | `ai_recommendations` | Yes | `true` | `true` |
| `ix_response_actions_incident_id` | `response_actions` | Yes | `true` | `true` |

---

## D. Runtime Validation Results

All checks below are **observed runtime results** against `127.0.0.1:8010` backed by `nexus-sentinel-testing`:

1. **Application Startup**:
   - Logged `application_started` with `database: {"connected": true, "dialect": "postgresql", "fallback": false}` and `ml_model` (`IsolationForest-SyntheticBaseline`, `version: 1.0.0`, `loaded: true`).
2. **Health Endpoint (`GET /health`)**:
   - Returned `200 OK` (`1.267s`) with `status: "ok"`, `environment: "production"`, `simulation_status: "idle"`, `active_websockets: 0`.
3. **Telemetry Generation (`POST /api/v1/telemetry/generate`)**:
   - Initial `count=5` run with a 15s HTTP client timeout hit `httpx.ReadTimeout` (investigated in `PHASE_1_PERFORMANCE_FINDINGS.md`).
   - Subsequent run (`count: 3`, `scenario: "credential_storm"`, `target_node_code: "NS-SRV-003"`, `seed: 4242`, 60s client timeout) returned `200 OK` (`36.428s`): `generated: 3`, `detections_created: 3`.
4. **Telemetry Persistence (`GET /api/v1/telemetry/events?node_code=NS-SRV-003&page_size=10`)**:
   - Returned `200 OK` (`0.726s`); all `3` newly generated `event_uid`s were retrieved from Neon PostgreSQL.
5. **Detection Retrieval (`GET /api/v1/detection/threats?node_code=NS-SRV-003&page_size=10`)**:
   - Returned `200 OK`; `9` detection records returned for `NS-SRV-003`.
6. **Analytics Overview (`GET /api/v1/analytics/overview`)**:
   - Returned `200 OK` (`1.735s`); reported `128` nodes, `251` telemetry events, and `11` detections.
7. **Analyst Authentication (`POST /api/v1/response/reject` on `incident_id: 1`)**:
   - No token: `403 Forbidden`
   - Invalid token: `403 Forbidden`
   - Valid local `ANALYST_API_KEY`: passed authentication and reached the existing incident state guard (`409 Conflict` because seeded incident `#1` is already `"contained"`). No incident or node state was modified.
8. **WebSockets (`ws://127.0.0.1:8010/ws`)**:
   - Connected with `Origin: http://localhost:3000`; received `connection` handshake and `pong` response to `ping`.
   - Received `telemetry`, `detection`, and `incident` frames upon batch commit.
   - Disconnected cleanly (`active_websockets` returned to `0` on `GET /health`), and server shut down cleanly.
9. **Application Logs**:
   - Zero database errors, zero unhandled exceptions, and zero leaked WebSocket connections observed.

### Untested / Assumed Behavior
- End-to-end `approve` / `recover` state transitions against Neon were not executed (left `incident_id: 1` untouched); those transitions were covered in the SQLite test suite (`test_incidents_response.py`).
- Co-located Render-to-Neon latency was not measured (validation ran from a local Windows host over WAN).
- Continuous `SimulationEngine` background ticks and `prune_old_records()` execution against Neon were not run during this validation pass.

---

## E. Retained Test Data

The isolated `nexus-sentinel-testing` database retains:
- `128` seeded synthetic network nodes (and seeded connections)
- `240` baseline normal telemetry events
- `3` historical seeded scenarios
- `3` generated `credential_storm` telemetry events (`NS-SRV-003`)
- `3` correlated detections

No production database was touched.
