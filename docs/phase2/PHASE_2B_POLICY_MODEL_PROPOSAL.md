# NEXUS SENTINEL — Phase 2B Policy & Segmentation Model Proposal

---

## 1. Proposed Data Model

### A. New Table: `segmentation_policies`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `Integer` | PK |
| `rule_uid` | `String(48)` | Unique, indexed (`POL-001`, ...) |
| `name` | `String(120)` | Not null |
| `source_zone_id` | `Integer` | FK → `network_zones.id` (`CASCADE`), indexed |
| `target_zone_id` | `Integer` | FK → `network_zones.id` (`CASCADE`), indexed |
| `action` | `String(24)` | Not null (`allow`, `restrict`, `deny`) |
| `allowed_protocols` | `JSON` | Default `list` |
| `allowed_ports` | `JSON` | Default `list` |
| `min_trust_level` | `String(24)` | Default `"internal"` (`untrusted` < `dmz` < `internal` < `privileged`) |
| `priority` | `Integer` | Default `100` (lower = higher precedence) |
| `enabled` | `Boolean` | Default `True`, indexed |
| `description` | `Text` | Not null |
| `created_at` | `DateTime(timezone=True)` | Not null |
| `updated_at` | `DateTime(timezone=True)` | Not null |

### B. Additive Columns on `network_connections`
| Column | Type | Default / Nullable | Purpose |
|---|---|---|---|
| `policy_status` | `String(24)` | Default `"unclassified"`, indexed | `permitted`, `restricted`, `prohibited`, `unclassified` |
| `policy_rule_id` | `Integer` | Nullable FK → `segmentation_policies.id` (`SET NULL`), indexed | Matched rule |
| `violation_reason` | `Text` | Nullable | Human-readable explanation for `restricted`/`prohibited` |
| `is_legacy` | `Boolean` | Default `False`, not null | Marks pre-Phase-2A/legacy connections |
| `evaluated_at` | `DateTime(timezone=True)` | Nullable | Timestamp of last policy evaluation |

---

## 2. Default Enterprise Zone-to-Zone Policy Matrix

| Source Zone | Target Zone | Action | Allowed Protocols / Ports | Min Trust |
|---|---|---|---|---|
| `perimeter` | `cloud-fabric` | `allow` | `HTTPS`, `TLS` / `443, 8443` | `dmz` |
| `perimeter` | `perimeter` | `allow` | `TLS`, `gRPC` / `443, 179` | `dmz` |
| `cloud-fabric` | `core-services` | `allow` | `HTTPS`, `gRPC` / `443, 8443` | `internal` |
| `cloud-fabric` | `data-vault` | `restrict` | `PostgreSQL` / `5432` | `privileged` |
| `core-services` | `data-vault` | `allow` | `PostgreSQL`, `gRPC` / `5432, 9090` | `privileged` |
| `core-services` | `core-services` | `allow` | `gRPC`, `HTTPS` / `443, 9090` | `internal` |
| `workforce` | `core-services` | `allow` | `HTTPS`, `DNS`, `SSH` / `443, 53, 22` | `internal` |
| `workforce` | `perimeter` | `restrict` | `HTTPS`, `TLS` / `443` | `internal` |
| `workforce` | `data-vault` | **`deny`** | `[]` | `privileged` |
| `perimeter` | `data-vault` | **`deny`** | `[]` | `privileged` |

---

## 3. Policy Evaluation Algorithm

For each `NetworkConnection` `(src, dst)`:
1. Look up enabled rules matching `(src.zone_id, dst.zone_id)` ordered by `priority ASC, id ASC`. If `direction == "bidirectional"`, also evaluate `(dst.zone_id, src.zone_id)` and apply the stricter action (`deny` > `restrict` > `allow`).
2. **No matching rule**: `policy_status = "unclassified"`, `policy_rule_id = None`.
3. **Rule `action == "deny"`**: `policy_status = "prohibited"`, `violation_reason = f"Denied by {rule.rule_uid}: {src_zone} -> {dst_zone}"`. (This automatically flags the 115 legacy `workforce` ↔ `data-vault` edges without deleting them!)
4. **Rule `action in ("allow", "restrict")`**:
   - Check protocol subset (`conn.allowed_protocols ⊆ rule.allowed_protocols`), port subset (`conn.allowed_ports ⊆ rule.allowed_ports`), and trust rank (`TRUST_RANK[conn.trust_level] >= TRUST_RANK[rule.min_trust_level]`).
   - If any check fails → `policy_status = "restricted"` with specific `violation_reason`.
   - Else if `rule.action == "restrict"` → `policy_status = "restricted"` (permitted only under restricted policy).
   - Else → `policy_status = "permitted"`.

---

## 4. Network Reachability Algorithm (Bounded BFS)

- Load active nodes (`id, code, zone_id, status`) and connections (`source_id, target_id, active, policy_status, direction`) in 2 bulk SQL queries.
- Build adjacency list respecting `direction` (`bidirectional` adds both `u->v` and `v->u`; `unidirectional` adds `u->v`).
- Filter edges by `active == True`, `node.status != "isolated"`, and `mode`:
  - `permitted_only`: only `policy_status in ("permitted", "restricted")`
  - `effective`: all `active` edges (includes `prohibited` legacy edges to model real exposure)
- Run BFS up to `max_hops` (capped at `6`) returning reachable asset codes, hop distance, and shortest path.

---

## 5. Additive API Design

- `GET /api/v1/network/policies` — List segmentation rules (paginated/filtered by `action`, `enabled`).
- `GET /api/v1/network/segmentation/violations` — Paginated list of `prohibited`, `restricted`, and `unclassified` connections with `source_code`, `target_code`, `violation_reason`, `is_legacy`.
- `GET /api/v1/network/reachability` — Query params `source_code` (required), `target_code` (optional), `max_hops` (`1..6`, default `4`), `mode` (`effective` | `permitted_only`).
- `POST /api/v1/network/policies/evaluate` — Re-runs `evaluate_segmentation_policies(db)`, writes `AuditLog`, and returns summary counts (`permitted`, `restricted`, `prohibited`, `unclassified`).
