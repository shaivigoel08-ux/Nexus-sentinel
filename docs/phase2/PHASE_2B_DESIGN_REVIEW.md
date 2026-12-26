# NEXUS SENTINEL — Phase 2B Design Review

**Branch**: `feat/phase1-backend-reliability`  
**Mode**: Read-only design review of `PHASE_2B_NETWORK_SEGMENTATION_AUDIT.md`, `PHASE_2B_POLICY_MODEL_PROPOSAL.md`, and `PHASE_2B_IMPLEMENTATION_PLAN.md` against Phase 1 and Phase 2A.

---

## 1. PASS Findings

1. **Non-Destructive Legacy Preservation**: Keeping all 115 legacy `endpoint` ↔ `database` edges in `network_connections` instead of deleting them preserves referential integrity with `TelemetryEvent`, `ThreatDetection`, and `SecurityIncident`.
2. **Bulk Query & Graph Complexity**: Loading nodes and edges in 2 bulk SQL queries and running bounded BFS (`max_hops <= 6`) in $O(V + E)$ scales cleanly to 500–1,000 assets without N+1 queries.
3. **Backward Compatibility**: Adding optional fields to `NetworkConnectionOut` and additive `/api/v1/network/{policies,segmentation/violations,reachability}` routes preserves all existing Phase 1 / Phase 2A contracts and frontend consumers.
4. **Migration Lineage**: Chaining `0004_segmentation_policies` from `d4e7a91c2b03` with `batch_alter_table("network_connections")` maintains SQLite + PostgreSQL compatibility.

---

## 2. Risks and Ambiguities Identified

1. **Conflation of Policy Classification and Enforcement State (High)**:
   - `PHASE_2B_POLICY_MODEL_PROPOSAL.md` only proposes `policy_status` (`permitted`, `restricted`, `prohibited`, `unclassified`). Without a separate `enforcement_state`, a `prohibited` legacy edge could be misinterpreted as already blocked, when in reality traffic is still unblocked (`active=True`) until remediated.
2. **Vacuous Subset Match on Empty `allowed_protocols` / `allowed_ports` (High)**:
   - In Python, `set([]) <= set(rule.allowed_protocols)` evaluates to `True`. If a legacy or unannotated connection has `allowed_protocols=[]` or `allowed_ports=[]`, naive subset checking would falsely classify it as `permitted`.
3. **Missing `zone_id` Guard (Medium)**:
   - The proposal does not specify behavior when `src.zone_id is None` or `dst.zone_id is None` (e.g., an un-backfilled node).
4. **Ambiguity on Overlapping Rules & Bidirectional Precedence (Medium)**:
   - Multiple enabled rules for the same `(source_zone_id, target_zone_id)` need explicit tie-breaking (`priority ASC, id ASC`), and bidirectional connections must apply the stricter outcome across `(src -> dst)` and `(dst -> src)` (`deny > restrict > allow > unclassified`).
5. **Authentication on `POST /api/v1/network/policies/evaluate` (Medium)**:
   - State-changing `POST` endpoints that mutate `policy_status` and write `AuditLog` should be gated by `verify_analyst_token` (consistent with `/api/v1/response/*`), while `GET` endpoints remain open read-only.
6. **Reachability Mode & Protocol Filtering Ambiguity (Low)**:
   - `permitted_only` vs. `effective` should be complemented by optional `protocol` and `port` query parameters and explicit cycle/duplicate-edge deduplication via `visited` set.

---

## 3. Required Design Corrections

1. **Separate Observed, Classified, and Enforced State on `network_connections`**:
   - **Observed**: Row exists in `network_connections` (`is_legacy` marks pre-Phase-2A edges).
   - **Policy Classification**: `policy_status` (`permitted` | `restricted` | `prohibited` | `unclassified`), `policy_rule_id`, `violation_reason`, `evaluated_at`.
   - **Enforcement State**: Add `enforcement_state` (`String(24)`, default `"unblocked"`, indexed: `unblocked` | `restricted` | `blocked`) alongside `active` (`Boolean`). Legacy prohibited edges start as `policy_status="prohibited"`, `is_legacy=True`, `enforcement_state="unblocked"`.
2. **Guard Empty Metadata & Missing Zones in Policy Evaluation**:
   - If `src.zone_id is None` or `dst.zone_id is None` → `policy_status = "unclassified"`, `violation_reason = "Missing zone assignment"`.
   - If `rule.action in ("allow", "restrict")` and (`not conn.allowed_protocols` or `not conn.allowed_ports`) → classify as `"restricted"` with `violation_reason = "Missing connection protocol/port metadata"`.
3. **Strict Precedence for Overlapping & Bidirectional Rules**:
   - Match enabled rules by `(source_zone_id, target_zone_id)` ordered by `priority ASC, id ASC` (first match wins per direction).
   - For `direction == "bidirectional"`, evaluate both `(src, dst)` and `(dst, src)` and take the stricter outcome (`prohibited` > `restricted` > `unclassified` > `permitted`).
4. **Explicit Reachability Modes**:
   - `effective`: Traverses `active == True`, `node.status != "isolated"`, `enforcement_state != "blocked"` (includes unblocked `prohibited`/`unclassified` legacy edges to reflect true exposure).
   - `permitted_only`: Traverses only `active == True`, `node.status != "isolated"`, `enforcement_state != "blocked"`, AND `policy_status == "permitted"`.
   - `policy_compliant`: Traverses `permitted` + `restricted` (excludes `prohibited` and `unclassified`).
   - Support optional `protocol` and `port` filters; use a `visited` set in BFS to handle cycles and parallel edges in $O(V + E)$.
5. **Token-Gated & Atomic Policy/Remediation Mutations**:
   - Gate `POST /api/v1/network/policies/evaluate` (and any future remediation endpoint) with `verify_analyst_token` and wrap updates + `AuditLog` in a single `db.commit()` / `db.rollback()` transaction.

---

## 4. Recommended Final Architecture

- **`segmentation_policies`**: Zone-to-zone rule table (`rule_uid`, `source_zone_id`, `target_zone_id`, `action`, `allowed_protocols`, `allowed_ports`, `min_trust_level`, `priority`, `enabled`).
- **`network_connections`**: Carries observed (`active`, `is_legacy`), classified (`policy_status`, `policy_rule_id`, `violation_reason`, `evaluated_at`), and enforced (`enforcement_state`) dimensions independently.
- **`app/twin/policy.py`**: Deterministic bulk policy evaluator + idempotent rule seeder.
- **`app/twin/reachability.py`**: $O(V + E)$ bounded BFS (`max_hops <= 6`) supporting `effective`, `permitted_only`, `policy_compliant`, and protocol/port filtering.

---

## 5. Revised Implementation Sequence

1. **Stage 2B.1**: Add `SegmentationPolicy` and `network_connections` columns (including `enforcement_state`) + Alembic migration `0004_segmentation_policies` (`down_revision = "d4e7a91c2b03"`).
2. **Stage 2B.2**: Implement `app/twin/policy.py` (with empty-protocol/missing-zone guards and bidirectional precedence), `app/twin/reachability.py` (with 3 modes + protocol/port filters), and `seed.py` integration.
3. **Stage 2B.3**: Update `schemas/sentinel.py`, `queries.py`, and `api/v1/network.py` (with `verify_analyst_token` on `POST /network/policies/evaluate`).
4. **Stage 2B.4**: Add comprehensive unit, migration, legacy-classification, reachability, auth, and 600-asset scale tests, then validate on `nexus-sentinel-testing`.
