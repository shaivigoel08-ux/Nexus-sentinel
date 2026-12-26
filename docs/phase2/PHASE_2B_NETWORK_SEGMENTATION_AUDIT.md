# NEXUS SENTINEL — Phase 2B Network Segmentation Architecture Audit

**Branch**: `feat/phase1-backend-reliability`  
**Phase 2A Baseline**: Alembic `d4e7a91c2b03`, validated on `nexus-sentinel-testing`  
**Scope**: Read-only architecture audit for Phase 2B (Enterprise Network Segmentation & Policy Enforcement).

---

## 1. Current State Findings

1. **Connection Generation (`app/twin/generator.py` & `app/services/seed.py`)**:
   - Fresh `seed_enterprise_twin()` creates 128 assets across 5 zones (`perimeter`, `cloud-fabric`, `core-services`, `data-vault`, `workforce`) and ~280+ edges using `EDGE_POLICIES` (`allowed_protocols`, `allowed_ports`, `direction`, `purpose`, `trust_level`), explicitly skipping `{endpoint, database}` pairs.
   - However, `NetworkConnection` has **no policy evaluation fields** (`policy_status`, `policy_rule_id`, `violation_reason`, `evaluated_at`) and there is **no `segmentation_policies` table** to represent zone-to-zone rules dynamically.
2. **Legacy Connections (`nexus-sentinel-testing` Observation)**:
   - Upgraded Phase 1 databases (including `nexus-sentinel-testing`) retain 290 Phase 1 connections, of which **115 are legacy `endpoint` ↔ `database` edges** (`workforce` ↔ `data-vault`).
   - `backfill_enterprise_twin()` preserved them non-destructively and assigned fallback protocol/port metadata (`["HTTPS"]`, `[443]`, `"internal"`), leaving them indistinguishable from policy-compliant edges.
3. **Reachability & Traversal**:
   - `network.py:get_node_intelligence()` and `risk.py:_neighbor_ids()` only compute 1-hop neighbors. There is no multi-hop path/reachability engine to model lateral movement or blast radius across zones.
4. **Simulation & WebSocket Integration**:
   - `SimulationEngine` (`engine.py`) and `telemetry.py` do not yet enforce edge policies or `active` status during event generation (Phase 3), and `ConnectionManager` (`manager.py`) does not need changes for Phase 2B policy evaluation unless policy-remediation events are emitted on the existing `"node"`/`"response"` channels.

---

## 2. Core Design Decisions

- **Non-Destructive Legacy Classification**: Never silently delete or rewrite the 115 legacy `endpoint` ↔ `database` edges. Instead, classify every `NetworkConnection` into `permitted`, `restricted`, `prohibited`, or `unclassified` via deterministic zone-to-zone policy evaluation, marking pre-twin edges with `is_legacy=True`.
- **Zone-to-Zone Policy Matrix**: Model segmentation rules in a dedicated `segmentation_policies` table keyed by `(source_zone_id, target_zone_id)` with `action` (`allow`, `restrict`, `deny`), `allowed_protocols`, `allowed_ports`, `min_trust_level`, and `priority`.
- **Audited Remediation (No Evidence Loss)**: If an analyst later remediates a `prohibited` edge (e.g., setting `active=False`), historical `TelemetryEvent`, `ThreatDetection`, `SecurityIncident`, and `AuditLog` records remain intact.
- **Scalability (500–1,000 Assets)**: Build an in-memory adjacency map in 2 bulk SQL queries (`network_nodes` + `network_connections`) and run bounded BFS (`max_hops <= 6`) in $O(V + E)$ (< 2 ms for 1,000 nodes / 3,000 edges).
- **Multi-Stage Campaign Readiness**: Separating `permitted_only` reachability from `effective_including_legacy` reachability lets Phase 3–4 attack campaigns model realistic lateral movement over misconfigured (`restricted`) or legacy (`prohibited`, `active=True`) paths.
