# NEXUS SENTINEL — Phase 3 Architecture Audit & Research

**Branch**: `feat/phase3-synthetic-telemetry` (`63625f9`)

**Alembic Head**: `e5f8b23d4c14` (`0004_segmentation_policies.py`)

**Scope**: Stage 3.0 Read-Only Audit & Research Specification (no application code, models, migrations, or configs modified).

---

## 1. Existing Architecture Overview

- **Backend**: Single-worker FastAPI (`backend/app/main.py`), SQLAlchemy 2.x, Alembic (`0001`–`0004`), Pydantic v2, `scikit-learn` (`IsolationForest` + `StandardScaler`), in-process `asyncio` `SimulationEngine` (`backend/app/simulation/engine.py`), and in-memory `ConnectionManager` (`/ws` in `backend/app/websocket/manager.py`).
- **Digital Twin & Segmentation (Phase 2)**:
  - `backend/app/twin/generator.py`: 128 baseline assets (`6` gateways, `14` cloud, `28` servers, `24` databases, `56` endpoints), `6` departments, `5` zones, `10` subnets.
  - `backend/app/twin/policy.py`, `reachability.py`, `classification.py`, `remediation.py`: Zone-to-zone segmentation rules (`SegmentationPolicy`), bounded BFS reachability, non-destructive classification, and analyst-gated remediation.
- **Database**: Neon PostgreSQL (`postgresql+psycopg://`) in production/testing; isolated SQLite for `pytest` (`51 passed`).

---

## 2. Current Telemetry Generation Implementation

Inspected [telemetry.py](../../backend/app/services/telemetry.py), [dataset.py](../../backend/app/ml/dataset.py), and [seed.py](../../backend/app/services/seed.py).

- **Already implemented**:
  - `generate_telemetry_batch(db, count, scenario, target_node_code, seed, simulation_session)` generates `TelemetryEvent` rows, evaluates each via `get_detector().evaluate()`, persists `ThreatDetection`/`SecurityIncident`/`RiskAssessment`/`AIRecommendation`/`AuditLog` atomically (`commit=False` inside loop, single `db.commit()`), and emits post-commit WebSocket frames via `emit_batch()`.
  - `prune_old_records()` bounds `telemetry_events` (`25,000`), `threat_detections` (`10,000`), and `audit_logs` (`50,000`) while preserving incident-linked evidence.
- **Partially implemented**:
  - `NODE_TYPE_PROFILES` in `dataset.py` defines 5 per-`node_type` `(mean, std)` baseline profiles (`gateway`, `server`, `database`, `cloud`, `endpoint`) with a single shared `load` correlation factor.
- **Not implemented**:
  - Topology-aware routing, protocol/port affinity, temporal/diurnal curves, Markov state transitions, and multi-stage attack campaigns.

---

## 3. Existing Simulation Architecture

Inspected [engine.py](../../backend/app/simulation/engine.py) and [scenarios.py](../../backend/app/simulation/scenarios.py).

- **Already implemented**:
  - `SimulationEngine` manages `start`, `pause`, `resume`, `reset`, and `_run_loop` (`asyncio.Task`, ticking every `settings.simulation_tick_seconds=2.0s`).
  - `_tick()` generates `3` `"normal"` + `1` scenario event per tick using deterministic `tick_seed = seed * 1000 + _tick_counter`, runs `prune_old_records()` every 50 ticks, and emits `"simulation"` WebSocket updates.
  - `SCENARIO_CATALOG` defines 5 single-type scenarios (`credential_storm`, `exfiltration_surge`, `resource_hijack`, `network_flood`, `packet_loss_anomaly`).
- **Not implemented**:
  - Multi-stage stateful campaign progression, realistic inter-arrival times (Poisson/NHPP), and topology-constrained propagation.

---

## 4. Digital Twin Integration Points

- **Already implemented**: `NetworkNode` (`zone_id`, `subnet_id`, `department_id`, `service_roles`, `os_name`, `status`), `NetworkConnection` (`active`, `direction`, `allowed_protocols`, `allowed_ports`, `trust_level`, `policy_status`, `enforcement_state`), `evaluate_policy()`, and `compute_reachability()`.
- **Discrepancy / Gap**: `telemetry.py` currently selects `destination_node_id` uniformly at random across all 128 nodes (`nodes[int(rng.integers(0, len(nodes)))]`) and `protocol` uniformly from 6 protocols, **ignoring** `NetworkConnection` edges, `active=False`, `enforcement_state="blocked"`, `node.status == "isolated"`, `allowed_protocols`, and `allowed_ports`.

---

## 5. Existing Database Models and Relationships

Inspected [sentinel.py](../../backend/app/models/sentinel.py).

- **Already implemented**:
  - `TelemetryEvent` stores `event_uid`, `timestamp`, `source_node_id`, `destination_node_id`, 8 numeric ML features (`traffic_bytes`, `connection_frequency`, `failed_connections`, `auth_failures`, `cpu_utilization`, `memory_utilization`, `packet_loss_pct`, `bytes_out_ratio`), `duration_ms`, `protocol`, `scenario_tag`, `synthetic_label`.
- **Not implemented**:
  - `TelemetryEvent` lacks `destination_port`, `campaign_uid`, `campaign_stage`, `arrival_process`, `ground_truth_category`, `is_policy_violation`, and `dataset_id`.
  - No `DatasetSnapshot` / `TelemetryDataset` metadata table exists for dataset versioning and provenance.

---

## 6. Existing ML Pipeline and Feature Engineering

Inspected [features.py](../../backend/app/ml/features.py), [detector.py](../../backend/app/ml/detector.py), [classify.py](../../backend/app/ml/classify.py), and [evaluation.py](../../backend/app/ml/evaluation.py).

- **Already implemented**:
  - `FEATURE_NAMES` (8 numeric observable features), `FEATURE_BOUNDS`, `validate_features()`, `build_feature_dict(event)`.
  - `IsolationForestDetector` (`n_estimators=250`, `max_samples=512`, `StandardScaler`, sigmoid-normalized `anomaly_score`, threshold-margin `confidence`, z-score `explain()`).
  - `classify_detection()` maps top positive z-score features to 5 threat categories and severity tiers.
  - `evaluate_detector()` computes precision, recall, F1, FPR, confusion matrix, and per-category recall.
- **Data-Leakage Observation**: `build_feature_dict()` currently extracts **only** the 8 numeric observable features (`FEATURE_NAMES`), so `synthetic_label` and `scenario_tag` do **not** leak into the Isolation Forest today. Phase 3 must strictly preserve this boundary when adding campaign/ground-truth metadata!

---

## 7. Current Limitations of Synthetic Data Generation

1. **Topology-Blind Routing**: Random `destination_node_id` allows isolated nodes and disconnected zones to communicate freely in normal traffic.
2. **Uniform Protocol & Missing Ports**: Protocols are sampled uniformly; ports are absent.
3. **Stationary Gaussian Features**: No diurnal/weekday cycles, no heavy-tailed traffic bursts, no Poisson arrival rates.
4. **No Asset/Department Differentiation**: All servers (e.g., `idp-auth` vs. `ci-runner` vs. `erp-app`) share identical `server` Gaussian parameters.
5. **Single-Shot Anomalies**: `SimulationEngine._tick()` repeats the same single-category anomaly indefinitely without multi-stage progression.

---

## 8. Statistical Modelling Recommendations *(Proposed for Phase 3)*

- **Event Arrival**: Non-Homogeneous Poisson Process (NHPP) with time-varying intensity $\lambda(t)$ (business hours peak vs. off-hours trough) + exponential inter-arrival times $\Delta t \sim \text{Exp}(\lambda(t))$ and optional burst states.
- **Variable-Appropriate Distributions**:
  - `traffic_bytes` & `duration_ms`: **Log-normal** / **Pareto-clipped** (right-skewed, heavy-tailed enterprise transfers).
  - `connection_frequency`, `failed_connections`, `auth_failures`: **Poisson** / **Negative Binomial** (overdispersed count data).
  - `cpu_utilization`, `memory_utilization`, `packet_loss_pct`, `bytes_out_ratio`: **Beta** or **clipped Gaussian** within `[0, 100]` / `[0, 1]`.
- **Behavioural State Transitions**: 3-state **Markov chain** per asset (`idle` ↔ `active` ↔ `burst`) modulating arrival rate and resource utilization.

---

## 9. Temporal Modelling Recommendations *(Proposed for Phase 3)*

- Deterministic **diurnal curve** $f_{\text{hour}}(h)$ (e.g., 08:00–18:00 UTC peak, 00:00–05:00 low baseline) + **weekday vs. weekend** multiplier (`0.45x` on Sat/Sun).
- Scheduled **legitimate maintenance bursts** (e.g., nightly backup / CI builds) labeled `synthetic_label="normal"` to test false-positive resilience.

---

## 10. Asset-Specific Behaviour Modelling Recommendations *(Proposed for Phase 3)*

- Combine `node_type` + `service_roles` + `department.code` into structured **Behaviour Profiles**:
  - `auth-idp`: high `connection_frequency`, low `bytes_out_ratio`, `HTTPS`/`LDAP`.
  - `pg-vault` / `oltp-store`: `PostgreSQL:5432`, high `memory_utilization`, inbound from `core-services`/`cloud-fabric` only.
  - `eng-ws` / `fin-ws`: business-hours diurnal profile, `HTTPS`/`SSH`/`DNS` to `core-services` and `perimeter` VPN.

---

## 11. Normal Traffic Generation Architecture *(Proposed for Phase 3)*

- Sample `source` from non-isolated, `active` nodes weighted by Markov state & diurnal activity.
- Sample `destination` **only** along active, unblocked `NetworkConnection` edges (`enforcement_state != "blocked"`), respecting `direction` and `policy_status in ("permitted", "restricted")`.
- Sample `protocol` and `destination_port` from the edge's `allowed_protocols` / `allowed_ports`.
- Draw correlated feature vectors from the asset's profile + temporal multiplier using `numpy.random.Generator(PCG64(seed))`.

---

## 12. Anomaly Generation Architecture *(Proposed for Phase 3)*

- **Relative Deviations**: Perturb the asset's own baseline profile rather than fixed global constants.
- **Four Distinct Anomaly Classes**:
  1. *Statistical Anomaly*: Extreme tail draw (e.g., 5$\sigma$ `traffic_bytes` or `cpu_utilization`).
  2. *Behavioural Anomaly*: Unusual protocol/port or off-hours workstation spike.
  3. *Topology / Policy Violation*: Cross-zone attempt over a `prohibited` / legacy edge (`endpoint` → `database`) or unauthorized port.
  4. *Security-Relevant Anomaly*: Coordinated credential storm, lateral probe, or exfiltration surge.
- Represent **ground-truth severity** and **generator intensity/confidence** separately from ML output scores.

---

## 13. Attack Campaign Engine Architecture *(Proposed for Phase 3)*

- **Stateful Multi-Stage Campaigns** (`CampaignDefinition`):
  - `recon_probe` → `credential_access` → `lateral_movement` → `privilege_escalation` → `exfiltration` → `cleanup`
- Traverse actual topology paths (leveraging `compute_reachability()` in `effective` mode so campaigns can exploit legacy/unblocked edges or valid multi-hop paths).
- Correlate events via `campaign_uid` and monotonically increasing timestamps; support partial campaigns (not every campaign needs all stages).

---

## 14. Ground-Truth and Data Leakage Prevention *(Proposed for Phase 3)*

- **Strict 3-Layer Separation**:
  1. *Observable Telemetry*: `timestamp`, `source_node_id`, `destination_node_id`, `protocol`, `destination_port`, and the 8 numeric features (`FEATURE_NAMES`).
  2. *Ground-Truth Labels*: `synthetic_label`, `ground_truth_category`, `anomaly_type`, `campaign_uid`, `campaign_stage`, `is_policy_violation`.
  3. *ML Feature Vector*: Extracted **strictly** via `build_feature_dict()` using `FEATURE_NAMES` only.
- **Leakage Controls**: Unit tests asserting `FEATURE_NAMES` intersection with ground-truth fields is empty (`∅`), plus `evaluate_detector()` metrics (Precision, Recall, F1, FPR, FNR, confusion matrix, detection latency).

---

## 15. Dataset Management & Versioning *(Proposed for Phase 3)*

- `DatasetManifest` metadata (`dataset_uid`, `generator_version="3.0.0"`, `schema_version`, `seed`, `config`, `start_time`, `end_time`, `event_counts`, `label_distribution`, `scenario_provenance`).
- **Export Formats**:
  - **JSONL** & **CSV**: Supported out-of-the-box with Python stdlib / `pandas` using streaming/chunked generators (bounded memory).
  - **Parquet**: *Note*: `pyarrow` / `fastparquet` is **not** in `backend/requirements.txt`; Parquet export should be optional (available if `pyarrow` is installed, or deferred to avoid bloating Render's 512 MB RAM / build footprint).

---

## 16. Performance and Deployment Considerations

- **Render 512 MB RAM & Neon 0.5 GB Storage**:
  - Generate and stream datasets in bounded chunks (`batch_size <= 500`), never materializing 100k+ rows in Python memory.
  - Keep `SimulationEngine` single-worker `asyncio.Task` and Phase 1 `prune_old_records()` intact.
  - Avoid per-event `db.flush()` in bulk dataset generation where possible (use `db.add_all()` + single `db.commit()` for normal batches).

---

## 17. Proposed Module Architecture

Under `backend/app/telemetry_engine/`:
- `profiles.py` — Asset, department, zone, and protocol/port behavioral profiles.
- `distributions.py` — Log-normal, Poisson, Negative Binomial, Beta, and exponential samplers.
- `temporal.py` — Diurnal, weekday/weekend, and maintenance-window intensity curves.
- `normal.py` — Topology-aware normal traffic generator + Markov state model.
- `anomalies.py` — Statistical, behavioral, temporal, and policy-violation anomaly generators.
- `campaigns.py` — Stateful multi-stage attack campaign runner.
- `ground_truth.py` — Ground-truth schema, leakage guard, and evaluation metrics.
- `datasets.py` — Chunked dataset generation, manifest versioning, validation, and CSV/JSONL export.
- `generator.py` — Unified orchestrator integrating with `services/telemetry.py` and `simulation/engine.py`.

---

## 18. Proposed Database Changes *(Additive Migration `0005`, Deferred to Stage 3.1+)*

- **`telemetry_events`** (nullable/defaulted additive columns): `destination_port` (`Integer`), `campaign_uid` (`String(48)`, indexed), `campaign_stage` (`String(32)`), `ground_truth_category` (`String(64)`), `is_policy_violation` (`Boolean`, default `False`), `dataset_uid` (`String(48)`, indexed).
- **`telemetry_datasets`** (new metadata table): `id`, `dataset_uid` (unique, indexed), `generator_version`, `schema_version`, `seed`, `config` (`JSON`), `event_count`, `label_distribution` (`JSON`), `created_at`.

---

## 19. Testing Strategy

- **Unit Tests**: Distribution bounds/moments, NHPP arrival counts, Markov transition probabilities, temporal diurnal ratios, seed reproducibility.
- **Integration Tests**: Topology-constrained routing (isolated/blocked edges emit 0 normal traffic), multi-stage campaign ordering, ground-truth leakage assertions, chunked CSV/JSONL export, backward compatibility with all 51 Phase 1–2 tests.

---

## 20. Stage-by-Stage Implementation Roadmap

- **Stage 3.0**: Architecture Audit & Research *(this document)*
- **Stage 3.1**: Additive Telemetry Schema (`0005`), Behaviour Profiles & Validation
- **Stage 3.2**: Statistical Normal Traffic Generator (Distributions, Temporal, Markov, Topology-Aware)
- **Stage 3.3**: Anomaly Generation Engine (Statistical, Behavioural, Temporal, Policy-Aware)
- **Stage 3.4**: Stateful Multi-Stage Attack Campaign Engine
- **Stage 3.5**: Ground Truth Separation, Dataset Versioning & Chunked Export (CSV/JSONL)
- **Stage 3.6**: Integration with `SimulationEngine`, `telemetry.py`, ML Evaluation & Neon Validation

---

## 21. Risks, Dependencies & Unresolved Architectural Decisions

1. **Parquet Dependency (`pyarrow`)**: `pyarrow` is not in `requirements.txt` and adds significant wheel size/memory on Render 512 MB. *Decision needed*: Keep Parquet optional or omit in favor of CSV/JSONL?
2. **Existing `SCENARIO_CATALOG` & `TelemetryGenerateRequest` Compatibility**: `POST /api/v1/telemetry/generate` validates 6 scenario strings (`normal`, `credential_storm`, etc.). Phase 3 should preserve all 6 keys and add campaign/profile options additively.
3. **Simulation Tick Cost on Neon**: Generating events with `db.flush()` per event incurs WAN RTT on remote Neon; Stage 3.6 should batch normal event inserts cleanly.
