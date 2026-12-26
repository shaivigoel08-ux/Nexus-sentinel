# NEXUS SENTINEL — Phase 1 Telemetry Performance Findings

**Scope**: Read-only investigation of `POST /api/v1/telemetry/generate` latency observed during Neon PostgreSQL runtime validation (`count=5` exceeded a `15s` client timeout; `count=3` completed in `36.428s` over remote WAN RTT).  
**Inspected Modules**:
- `backend/app/services/telemetry.py` (`generate_telemetry_batch`)
- `backend/app/services/detection.py` (`persist_detection_and_incident`, `audit`)
- `backend/app/services/risk.py` (`compute_risk_assessment`, `_degree`, `_neighbor_ids`)
- `backend/app/database/session.py` (`engine`, `SessionLocal`)

---

## 1. Database Round Trips per Generated Event

By inspection of `generate_telemetry_batch(db, count=N, ...)`:

- **Pre-loop**: `2` queries (`SELECT * FROM network_nodes ORDER BY id` and `SELECT count(id) FROM security_incidents`).
- **Normal event (`is_anomaly == False`)**: `1` round trip (`db.add(event); db.flush()`).
- **Anomalous event (`is_anomaly == True`, e.g., all 3 events in `credential_storm`)**:
  1. `db.add(event); db.flush()` → `INSERT INTO telemetry_events ...` (**1 RTT**)
  2. `db.add(detection); db.flush()` → `INSERT INTO threat_detections ...` (**1 RTT**)
  3. `db.scalar(select(SecurityIncident)...)` → lookup open/investigating/contained incident on `source.id` (**1 RTT**)
  4. *(If new incident)* `db.add(incident); db.flush()` → `INSERT INTO security_incidents ...` (**1 RTT**)
  5. `compute_risk_assessment(db, source, detection)`:
     - `_degree`: `SELECT count(id) FROM network_connections WHERE target_id = ...` (**1 RTT**)
     - `_degree`: `SELECT count(id) FROM network_connections WHERE source_id = ...` (**1 RTT**)
     - `_neighbor_ids`: `SELECT target_id FROM network_connections WHERE source_id = ...` (**1 RTT**)
     - `_neighbor_ids`: `SELECT source_id FROM network_connections WHERE target_id = ...` (**1 RTT**)
     - `related`: `SELECT count(id) FROM security_incidents WHERE node_id IN (...) AND status IN (...)` (**1 RTT** when neighbors exist)
  6. `db.scalar(select(RiskAssessment).where(incident_id == ...))` (**1 RTT**)
  7. `db.flush()` → insert/update `RiskAssessment` and `SecurityIncident.risk_score` (**1 RTT**)
  8. *(If new incident without recommendations)* `3 x db.add(AIRecommendation)` + `db.flush()` (**1–3 RTTs** depending on dialect batching)
  9. `audit(...)` → `db.add(AuditLog); db.flush()` (**1 RTT**)
- **Post-loop**: `db.commit()` (**1 RTT**) + `SELECT count(id) FROM security_incidents` (**1 RTT**).

**Total**: **~11 to 14 sequential database round trips per anomalous event** (plus 4 pre/post queries). For `count=3`, this represents roughly ~38–44 sequential SQL round trips; for `count=5`, roughly ~62–72 sequential SQL round trips.

---

## 2. Unnecessarily Repeated Queries

1. **Redundant Topology Queries in `risk.py`**: For every anomalous event, `compute_risk_assessment()` executes 4 separate queries against `network_connections` (`_degree` twice + `_neighbor_ids` twice) for the exact same `node.id`, followed by a `security_incidents` neighbor query.
2. **Repeated Incident & Risk-Assessment Lookups**: When multiple anomalous events target the same node (`NS-SRV-003`) in one batch, `SecurityIncident` and `RiskAssessment` are re-queried and re-flushed on every iteration.
3. **Per-Event `AuditLog` Flush**: `audit()` calls `db.flush()` inside every event iteration rather than buffering audit rows until batch end.

---

## 3. Inherently Sequential vs. Batchable Operations

- **Inherently Sequential (FK Dependencies)**:
  - `TelemetryEvent.id` must be generated before `ThreatDetection.telemetry_event_id`.
  - `ThreatDetection.id` must exist before `SecurityIncident.detection_id` (for new incidents).
  - `SecurityIncident.id` must exist before `RiskAssessment.incident_id` and `AIRecommendation.incident_id`.
- **Batchable**:
  - Preloading `network_connections` degree and neighbor maps once per batch (or once per distinct `source_node_id`).
  - Preloading active `SecurityIncident` and `RiskAssessment` rows for the batch's target nodes.
  - Coalescing `RiskAssessment` updates, `NetworkNode` risk/status updates, and `AuditLog` inserts to flush once at the end of the batch.
  - Batching `TelemetryEvent` inserts (via `returning` / `insert_many` in SQLAlchemy 2.0 + `psycopg` 3).

---

## 4. Transaction Integrity & Batching Compatibility

The Phase 1C transaction design (`commit=False` inside `persist_detection_and_incident` + single `db.commit()` at the end of `generate_telemetry_batch`) **does not constrain batching**—it already holds the entire batch in a single transaction. Intermediate `db.flush()` calls exist only to obtain auto-incremented primary keys and can be consolidated without weakening atomicity or post-commit WebSocket guarantees.

---

## 5. Local SQLite vs. Remote Neon Latency

- **Local SQLite**: In-process disk/memory access (~0.05–0.2 ms per query). In local benchmarks, `generate_telemetry_batch(count=20)` completed in `0.399s`.
- **Remote Neon PostgreSQL (WAN from Local Dev)**: Every `db.flush()` / `SELECT` incurs full internet WAN RTT (~100–800 ms per round trip depending on geographic distance and TLS/pooler overhead). Multiplying WAN RTT by ~40 sequential round trips explains the `36.428s` duration for 3 events.
- **Co-Located Render + Neon (Same Cloud Region)**: Expected RTT drops to ~1–5 ms, though eliminating sequential round trips remains valuable for `count=50–100` batches and simulation ticks.

---

## 6. Instrumentation Required for Reliable Benchmarking

1. SQLAlchemy `before_cursor_execute` / `after_cursor_execute` timing hooks logging query count, total SQL time, and per-statement duration per request.
2. Separate measurement of network RTT (`SELECT 1` baseline) vs. server-side query execution (`EXPLAIN (ANALYZE, BUFFERS)`).
3. End-to-end latency distribution (`p50`, `p95`, `p99`) for `count=1, 5, 25, 100` in both local WAN and co-located Render ↔ Neon environments.

---

## 7. Prioritized Optimization Opportunities (Not Implemented in Phase 1)

| Priority | Opportunity | Expected Impact | Risks / Trade-offs |
|---|---|---|---|
| **P1** | **Combine `_degree` + `_neighbor_ids` in `risk.py`** (1 query on `network_connections` per node, cached per batch) | Eliminates 3–4 RTTs per anomalous event | Low risk; pure read-only helper refactor |
| **P1** | **Batch `AuditLog` and defer `RiskAssessment` / `SecurityIncident` updates to batch end** | Reduces per-event flushes when multiple events hit the same node | Must preserve identical final DB state and `incident.timeline` order |
| **P2** | **Bulk `INSERT ... RETURNING` for `TelemetryEvent` and `ThreatDetection`** | Collapses $N$ insert RTTs into 1–2 RTTs | Slightly more complex error/index mapping between events and detections |
| **P3** | **In-memory topology degree cache with TTL** | Removes repeated `network_connections` reads across simulation ticks | Cache invalidation needed when `approve_containment` / `recover_node` changes `active` links |
