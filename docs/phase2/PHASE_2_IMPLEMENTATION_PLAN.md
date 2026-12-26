# NEXUS SENTINEL — Phase 2 Implementation Plan

**Scope**: Backend, database, Alembic migrations, deterministic enterprise twin generator, and backward-compatible APIs. **Zero frontend modifications.**

---

## 1. Implementation Stages

### Stage 2A — Database Models & Additive Migration (`0003_enterprise_digital_twin`)
- **Files**: `backend/app/models/sentinel.py`, `backend/alembic/versions/0003_enterprise_digital_twin.py`
- **Work**:
  - Add ORM models: `Department`, `NetworkZone`, `NetworkSubnet`, `TopologySnapshot`.
  - Add additive columns and FK indexes to `NetworkNode` and `NetworkConnection` (all nullable or defaulted for zero-downtime upgrade).
  - Create Alembic migration `0003` (`down_revision = "c8a12f4e9102"`), verifying both `upgrade` and `downgrade` on SQLite and a disposable Neon branch.

### Stage 2B — Deterministic Enterprise Twin Generator & Seeding
- **Files**: `backend/app/twin/__init__.py`, `backend/app/twin/generator.py`, `backend/app/services/seed.py`
- **Work**:
  - Build deterministic generator (`seed`, `node_count=128` default, configurable for 500–1,000 scale tests) creating:
    - 6 `Department`s, 5 `NetworkZone`s, 10 `NetworkSubnet`s with VLAN IDs and gateway assignments.
    - 128 realistic assets preserving `NS-GW-*`, `NS-CLD-*`, `NS-SRV-*`, `NS-DB-*`, `NS-EPT-*` codes, with zone-aligned IPv4s, deterministic MACs, FQDNs, OS names, service roles, and department ownership.
    - Policy-compliant directed `NetworkConnection` edges (`allowed_protocols`, `allowed_ports`, `direction`, `purpose`, `trust_level`) enforcing segmentation boundaries (e.g., no direct `workforce` → `data-vault` links).
    - `TopologySnapshot` row recording version `"2.0.0"`, seed, and generation parameters.
  - Update `clear_demo_data()` and `reset_and_reseed()` in `seed.py` to handle the new tables in safe FK order, and ensure `ensure_seeded()` backfills Phase 2 twin metadata if an existing Phase 1 DB has nodes without `subnet_id`.

### Stage 2C — Schemas, Bulk Serializers & Additive API Endpoints
- **Files**: `backend/app/schemas/sentinel.py`, `backend/app/services/queries.py`, `backend/app/api/v1/network.py`
- **Work**:
  - Add optional Phase 2 fields to `NetworkNodeOut` and `NetworkConnectionOut` (preserving all existing fields and types).
  - Update `build_topology()`, `nodes_to_out()`, and `connections_to_out()` to batch-load `Department`, `NetworkZone`, and `NetworkSubnet` metadata without introducing N+1 queries (`<= 6` queries per endpoint).
  - Add read-only additive endpoints:
    - `GET /api/v1/network/zones`
    - `GET /api/v1/network/subnets`
    - `GET /api/v1/network/departments`
    - `GET /api/v1/network/topology/metadata`

### Stage 2D — Testing, Scale Benchmarking & Neon Verification
- **Files**: `backend/tests/test_phase2_digital_twin.py`
- **Work**:
  - Migration `upgrade` / `downgrade` tests on disposable SQLite + Neon testing DB.
  - Reproducibility tests: two `reset_and_reseed(seed=42)` runs produce identical hostnames, IPs, MACs, subnets, and edges.
  - Segmentation tests: verify zero direct `workforce` → `data-vault` connections; verify every node IP belongs to its assigned subnet CIDR.
  - Query-count tests: verify all `/network/*` endpoints stay `<= 6` SQL queries.
  - Scale test: generate 500–1,000 assets in a disposable test DB and measure seeding + `/network/topology` latency and RSS memory.

---

## 2. Testing Strategy & Acceptance Criteria

- **Backward Compatibility**: All existing 33 Phase 1 tests pass unmodified.
- **Reproducibility**: Identical `seed` yields 100% identical topology graph, IP/MAC assignments, and `TopologySnapshot` parameters.
- **Segmentation Integrity**: 100% of node `synthetic_ip` values fall within their `NetworkSubnet.cidr`; zero `workforce` nodes connect directly to `data-vault` nodes.
- **Performance**: `GET /api/v1/network/topology` executes `<= 6` SQL queries and completes cleanly for both 128 and 500+ asset topologies.

---

## 3. Risks & Dependencies

| Risk | Mitigation |
|---|---|
| `clear_demo_data()` FK order error when resetting | Delete `NetworkSubnet` / `NetworkNode` / `NetworkZone` / `Department` in strict child-before-parent order (or `SET NULL` on `gateway_node_id` first). |
| Breaking existing `SCENARIO_CATALOG` target codes | Explicitly preserve `NS-GW-001`, `NS-CLD-002`, `NS-SRV-003`, `NS-DB-002`, `NS-EPT-014` in `generator.py`. |
| Existing Phase 1 DB upgraded without reset | `ensure_seeded()` detects missing `TopologySnapshot` / `subnet_id` and non-destructively backfills twin metadata on existing nodes. |
| Frontend contract drift | All new schema fields are optional; existing endpoints and WebSocket payloads remain unchanged. |
