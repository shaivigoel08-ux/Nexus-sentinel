# NEXUS SENTINEL — Phase 2B Implementation Plan

**Scope**: Backend-only segmentation policy engine, legacy connection classification, reachability queries, and additive APIs. Zero frontend changes.

---

## 1. Implementation Stages

### Stage 2B.1 — Models & Alembic Migration (`0004_segmentation_policies`)
- **Files**: `backend/app/models/sentinel.py`, `backend/alembic/versions/0004_segmentation_policies.py`
- **Work**:
  - Add `SegmentationPolicy` ORM model (`segmentation_policies`).
  - Add `policy_status`, `policy_rule_id`, `violation_reason`, `is_legacy`, `evaluated_at` to `NetworkConnection`.
  - Create additive Alembic migration (`down_revision = "d4e7a91c2b03"`) using `batch_alter_table("network_connections")` for SQLite + PostgreSQL compatibility; verify `upgrade` and `downgrade`.

### Stage 2B.2 — Policy Engine, Reachability Service & Seed Integration
- **Files**: `backend/app/twin/policy.py`, `backend/app/twin/reachability.py`, `backend/app/twin/generator.py`, `backend/app/services/seed.py`
- **Work**:
  - Seed default `SegmentationPolicy` rules idempotently in `_ensure_reference_entities()` / `ensure_policies()`.
  - Implement `evaluate_segmentation_policies(db)` to classify all `NetworkConnection`s in bulk and mark pre-existing un-evaluated connections with `is_legacy` where appropriate.
  - Implement `compute_reachability(db, source_code, target_code=None, max_hops=4, mode="effective")` using bounded BFS (`<= 4` SQL queries).
  - Update `clear_demo_data()` in `seed.py` to clear `policy_rule_id` / delete `SegmentationPolicy` in safe FK order.

### Stage 2B.3 — Schemas, Bulk Serializers & APIs
- **Files**: `backend/app/schemas/sentinel.py`, `backend/app/services/queries.py`, `backend/app/api/v1/network.py`
- **Work**:
  - Add optional `policy_status`, `violation_reason`, `is_legacy` to `NetworkConnectionOut` (preserving all existing fields).
  - Add `GET /api/v1/network/policies`, `GET /api/v1/network/segmentation/violations`, `GET /api/v1/network/reachability`, and `POST /api/v1/network/policies/evaluate`.

### Stage 2B.4 — Testing, Scale Validation & Neon Verification
- **Files**: `backend/tests/test_phase2b_segmentation.py`
- **Work**:
  - Test migration `0004` upgrade/downgrade.
  - Test legacy `endpoint` ↔ `database` edges are classified as `prohibited` (not deleted!).
  - Test `permitted`, `restricted`, `prohibited`, and `unclassified` classification rules.
  - Test bounded BFS reachability (`permitted_only` blocks `workforce -> data-vault`, `effective` exposes legacy paths, `isolated` nodes block traversal).
  - Test 600-asset scale BFS latency and `<= 6` SQL query counts.
  - Validate migration `0004` and policy evaluation against `nexus-sentinel-testing`.

---

## 2. Backward Compatibility, Security & Performance

- **Backward Compatibility**: All new `NetworkConnectionOut` fields are optional with safe defaults; existing `/network/topology` and `/network/connections` responses remain compatible.
- **Security**: `POST /api/v1/network/policies/evaluate` is non-destructive (updates classification metadata only and logs an `AuditLog` entry); no secrets or internal DB strings are exposed.
- **Performance**: `evaluate_segmentation_policies()` loads nodes, zones, rules, and connections in 4 bulk queries and commits once; `compute_reachability()` runs in $O(V + E)$ in Python memory.
