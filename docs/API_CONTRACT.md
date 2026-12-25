# NEXUS SENTINEL — API & WebSocket Contract

Base URL: `http://localhost:8000/api/v1` (configurable via `NEXT_PUBLIC_API_URL`).
Interactive OpenAPI docs: `GET /docs`, schema: `GET /openapi.json`.

## Conventions

- All responses are JSON. Timestamps are UTC ISO-8601 (some naive UTC strings from SQLAlchemy; frontend normalizes to UTC).
- List endpoints returning `Paginated<T>` include `items` and `pagination: {total, page, page_size, pages}`.
- Errors use FastAPI's `{"detail": "..."}` shape.
- Guards: CORS allowlist (`FRONTEND_URL`, `FRONTEND_ORIGINS`), `MAX_REQUEST_BYTES` body cap, per-client rate limiting.

## Health & status

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Liveness plus database connection/dialect/fallback info |
| GET | `/api/v1/status` | Minimal service status |

## Dashboard

| Method | Path | Query | Description |
|---|---|---|---|
| GET | `/api/v1/dashboard/overview` | — | Node health counts, active/critical incidents, detection & telemetry totals, health/risk scores, `severity_distribution`, `recent_events`, `recent_incidents`, `threat_activity`, simulation & model metadata |

## Network

| Method | Path | Query | Description |
|---|---|---|---|
| GET | `/api/v1/network/topology` | — | Full 128-node / 290-connection graph snapshot used by Cytoscape |
| GET | `/api/v1/network/nodes` | `node_type`, `status`, `search`, `page`, `page_size` | Paginated nodes |
| GET | `/api/v1/network/nodes/{node_id}` | — | Single node detail |
| GET | `/api/v1/network/nodes/{node_id}/intelligence` | — | Node + connected systems + anomaly history + recent telemetry + associated incidents + potential exposure |
| GET | `/api/v1/network/connections` | `active`, `page`, `page_size` | Paginated links |

## Telemetry

| Method | Path | Query / Body | Description |
|---|---|---|---|
| GET | `/api/v1/telemetry/events` | `node_code`, `scenario`, `page`, `page_size` | Paginated synthetic telemetry events |
| GET | `/api/v1/telemetry/stats` | — | Totals of all, normal, anomalous-scenario events and ML detections |
| POST | `/api/v1/telemetry/generate` | `{count, scenario, target_node_code?, seed?}` | Generates 1–100 synthetic events, persists them, runs ML scoring/classification/incident correlation and emits WebSocket broadcasts |

Scenario keys: `normal`, `credential_storm`, `exfiltration_surge`, `resource_hijack`, `network_flood`, `packet_loss_anomaly`.

## Detection

| Method | Path | Query | Description |
|---|---|---|---|
| GET | `/api/v1/detection/threats` | `severity`, `category`, `node_code`, `page`, `page_size` | Paginated anomaly detections with feature z-scores, category, severity, explanation and `incident_id` |
| GET | `/api/v1/detection/threats/{threat_id}` | — | Single detection |
| GET | `/api/v1/detection/stats` | — | Totals, severity distribution, mean anomaly score, persisted model metadata |

`confidence` is threshold-margin confidence, **not** a calibrated probability; `feature_contributions.top_features` contains `feature`, `label`, `value`, `z_score`, `abs_z_score`, `direction`.

## Incidents

| Method | Path | Query / Body | Description |
|---|---|---|---|
| GET | `/api/v1/incidents` | `severity`, `status`, `page`, `page_size` | Paginated incidents with audit timeline |
| GET | `/api/v1/incidents/{incident_id}` | — | Single incident |
| PATCH | `/api/v1/incidents/{incident_id}` | `{status?, analyst_decision?}` | Analyst triage only. Setting `status` to `contained` or `recovered` returns `409`; use approved response endpoints. |

Statuses: `open`, `investigating`, `contained`, `recovered`, `dismissed`.

## AI Intelligence

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/intelligence/assessment/{incident_id}` | Composite risk assessment, evidence factors, summary, business impact, prioritized recommendations, recovery guidance, confidence definition and simulation notice |
| GET | `/api/v1/intelligence/model` | Model metadata used for intelligence explanations |

## Response (token-gated, simulated)

All three POST endpoints accept `approval_token` in the JSON body, compared with `ANALYST_API_KEY` using constant-time comparison. Missing or invalid token → `403`. Invalid state transition → `409`. Every executed action produces `response_actions`, `audit_logs` and an incident timeline entry.

| Method | Path | Body | Transition / effect |
|---|---|---|---|
| POST | `/api/v1/response/approve` | `{incident_id, approval_token, actor?, note?, recommendation_id?}` | `open`/`investigating` → `contained`; sets node `isolated`, deactivates its connections, marks containment recommendation `approved` |
| POST | `/api/v1/response/reject` | `{incident_id, approval_token, actor?, reason?, recommendation_id?}` | Records rejection; topology unchanged |
| POST | `/api/v1/response/recover` | `{incident_id, approval_token, actor?, note?}` | `contained` → `recovered`; sets node `healthy`, restores connections |

Response bodies include `simulated: true`, `message`, `incident_status` and details such as `connections_isolated` / `connections_restored`.

| Method | Path | Query | Description |
|---|---|---|---|
| GET | `/api/v1/response/actions` | `incident_id`, `page`, `page_size` | Paginated audit of simulated response actions |

## Simulation

| Method | Path | Body | Description |
|---|---|---|---|
| GET | `/api/v1/simulation/status` | — | Current session state, counters, active incidents, isolated nodes |
| GET | `/api/v1/simulation/scenarios` | — | Catalog with `key`, `name`, `description`, `expected_category`, `default_target`, `synthetic_only` |
| POST | `/api/v1/simulation/start` | `{scenario, target_node_code?, seed?}` | Starts async tick loop (3 normal + 1 scenario event per `SIMULATION_TICK_SECONDS`) |
| POST | `/api/v1/simulation/pause` | — | Cancels loop, marks session `paused` |
| POST | `/api/v1/simulation/resume` | — | Restarts loop with session's scenario/target/seed |
| POST | `/api/v1/simulation/reset` | `{seed?}` | Stops loop, resets and reseeds environment deterministically |

## Analytics

| Method | Path | Query | Description |
|---|---|---|---|
| GET | `/api/v1/analytics/overview` | `hours`, `severity`, `category` | Combined analytics payload |
| GET | `/api/v1/analytics/threat-trends` | `hours`, `severity`, `category` | Hourly events vs detections |
| GET | `/api/v1/analytics/severity-distribution` | `hours`, `severity`, `category` | Severity counts |
| GET | `/api/v1/analytics/top-risk-nodes` | `hours`, `severity`, `category` | Highest-risk nodes |
| GET | `/api/v1/analytics/health-history` | — | Hourly derived health index |
| GET | `/api/v1/analytics/response-performance` | — | Approval/rejection/recovery counts, mean response minutes, audit events |

## WebSocket `/ws`

Client → server frames:

| `type` | Fields | Behavior |
|---|---|---|
| `ping` | — | Server replies `{"type": "pong", ...}` |
| `subscribe` | `channels: string[]` | Subscribes connection to selected channels (`telemetry`, `detection`, `incident`, `node`, `simulation`, `response`) |

Server → client frames:

| `type` | Description |
|---|---|
| `connection` | Sent immediately on connect with connection metadata |
| `pong` | Heartbeat reply |
| `subscribed` | Acknowledges channel subscription |
| `error` | Invalid frame or channel |
| `telemetry`, `detection`, `incident`, `node`, `simulation`, `response` | Broadcasts with `timestamp`, `channel` and `data` payload |

Frontend `SentinelSocket` (`frontend/src/services/ws.ts`) handles exponential-backoff reconnection (0.8s → 12s), heartbeat ping every 20s, state propagation into the header badge, and throttled data refresh on domain events.
