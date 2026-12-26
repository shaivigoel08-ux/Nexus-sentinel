# NEXUS SENTINEL — Phase 2 Enterprise Digital Twin Data Model Proposal

**Design Principle**: Extend `network_nodes` and `network_connections` with additive, backward-compatible columns while introducing 4 normalized reference/metadata tables (`departments`, `network_zones`, `network_subnets`, `topology_snapshots`) to avoid string duplication across 128–1,000+ assets.

---

## 1. Proposed Schema & Relationships

### New Reference & Versioning Tables

#### A. `departments` (Enterprise Organization)
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `Integer` | PK |
| `code` | `String(32)` | Unique, indexed (e.g., `DEPT-ENG`, `DEPT-FIN`, `DEPT-IAM`, `DEPT-SEC`, `DEPT-OPS`, `DEPT-EXEC`) |
| `name` | `String(120)` | Not null |
| `business_unit` | `String(120)` | Not null (e.g., `Core Platform`, `Corporate Finance`, `Security & Identity`) |
| `owner_name` | `String(120)` | Not null |
| `owner_email` | `String(160)` | Not null (synthetic `.local` address) |
| `criticality_tier` | `Integer` | `1..5` |
| `created_at` | `DateTime(timezone=True)` | Not null |

#### B. `network_zones` (Security Segmentation)
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `Integer` | PK |
| `code` | `String(32)` | Unique, indexed (`perimeter`, `cloud-fabric`, `core-services`, `data-vault`, `workforce`) |
| `name` | `String(120)` | Not null |
| `security_level` | `Integer` | `1..5` (trust tier; higher = more restricted) |
| `cidr_block` | `String(32)` | Not null (e.g., `10.10.0.0/20`) |
| `isolation_policy` | `String(64)` | Not null (`dmz_filtered`, `zero_trust_mesh`, `restricted_vault`, `workforce_egress`) |
| `description` | `Text` | Not null |

#### C. `network_subnets` (Subnets, VLANs & Gateways)
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `Integer` | PK |
| `zone_id` | `Integer` | FK → `network_zones.id` (`CASCADE`), indexed |
| `cidr` | `String(32)` | Unique, indexed (e.g., `10.10.1.0/24`, `10.40.2.0/24`) |
| `vlan_id` | `Integer` | Not null (`10..499`) |
| `name` | `String(120)` | Not null |
| `gateway_ip` | `String(45)` | Not null (`.1` of subnet) |
| `gateway_node_id` | `Integer` | Nullable FK → `network_nodes.id` (`SET NULL`) |

#### D. `topology_snapshots` (Reproducibility & Versioning)
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `Integer` | PK |
| `version` | `String(32)` | Not null (e.g., `"2.0.0"`) |
| `seed` | `Integer` | Not null |
| `node_count` | `Integer` | Not null |
| `connection_count` | `Integer` | Not null |
| `parameters` | `JSON` | Not null (node composition, subnet map, edge probabilities) |
| `created_at` | `DateTime(timezone=True)` | Not null |

---

### Extensions to Existing Tables

#### E. `network_nodes` (Additive Columns — All Existing Columns Preserved)
| Column | Type | Default / Nullable | Purpose |
|---|---|---|---|
| `asset_uid` | `String(48)` | Unique, indexed, nullable during migration then populated | Stable UUID/asset identifier (`AST-...`) |
| `hostname` | `String(128)` | Nullable / populated | Realistic FQDN (e.g., `idp-srv-003.core.nexus.local`) |
| `mac_address` | `String(17)` | Nullable / populated | Deterministic locally-administered MAC (`02:4E:53:...`) |
| `os_name` | `String(64)` | Nullable / populated | e.g., `Ubuntu 24.04 LTS`, `Debian 12`, `Windows 11 Enterprise`, `VyOS 1.4` |
| `service_roles` | `JSON` | Default `list` | e.g., `["auth-idp", "ldap", "tls-terminator"]` |
| `lifecycle_status` | `String(24)` | Default `"active"` | `active`, `maintenance`, `decommissioned` |
| `owner` | `String(120)` | Nullable | Asset owner / team |
| `department_id` | `Integer` | Nullable FK → `departments.id` (`SET NULL`), indexed | Organizational ownership |
| `zone_id` | `Integer` | Nullable FK → `network_zones.id` (`SET NULL`), indexed | Normalized zone link |
| `subnet_id` | `Integer` | Nullable FK → `network_subnets.id` (`SET NULL`), indexed | Subnet / VLAN membership |

#### F. `network_connections` (Additive Columns — All Existing Columns Preserved)
| Column | Type | Default / Nullable | Purpose |
|---|---|---|---|
| `allowed_protocols` | `JSON` | Default `list` | e.g., `["HTTPS", "gRPC"]`, `["PostgreSQL"]` |
| `allowed_ports` | `JSON` | Default `list` | e.g., `[443, 8443]`, `[5432]` |
| `direction` | `String(24)` | Default `"bidirectional"` | `"unidirectional"` or `"bidirectional"` |
| `purpose` | `String(64)` | Default `"service_traffic"` | e.g., `perimeter_ingress`, `identity_auth`, `data_query`, `replication`, `admin_bastion` |
| `trust_level` | `String(24)` | Default `"internal"` | `untrusted`, `dmz`, `internal`, `privileged` |

---

## 2. Deterministic IPv4, VLAN & Enterprise Topology Rules

| Zone (`code`) | CIDR Block | Subnets & VLANs | Asset Types | Trust & Segmentation |
|---|---|---|---|---|
| `perimeter` | `10.10.0.0/20` | `10.10.1.0/24` (VLAN 101) | `gateway` (tier 0) | External ingress / WAF / VPN gateways |
| `cloud-fabric` | `10.20.0.0/20` | `10.20.1.0/24`, `10.20.2.0/24` (VLAN 201–202) | `cloud` (tier 1) | API gateways, Kubernetes ingress, SaaS connectors |
| `core-services` | `10.30.0.0/20` | `10.30.1.0/24`..`10.30.3.0/24` (VLAN 301–303) | `server` (tier 2) | Auth/IDP, ERP, CI/CD, Internal APIs, Bastion |
| `data-vault` | `10.40.0.0/20` | `10.40.1.0/24`, `10.40.2.0/24` (VLAN 401–402) | `database` (tier 3) | Primary Postgres, Analytics DW, Secret/Key Vaults (no direct `workforce` links!) |
| `workforce` | `10.50.0.0/16` | `10.50.1.0/24`..`10.50.4.0/24` (VLAN 501–504) | `endpoint` (tier 4) | Engineering, Finance, HR, Executive workstations |

- **No Direct `workforce` → `data-vault` Bypass**: Endpoints connect to `core-services` (app/auth servers) or `gateway` VPN; only `core-services` and `cloud-fabric` connect to `data-vault` over `PostgreSQL` (`5432`) / `gRPC` (`9090`).
- **Scalability (128 → 1,000 assets)**: Each `/24` subnet supports 250+ hosts, and `/20`/`/16` zone blocks accommodate up to 1,000+ nodes without IP exhaustion.

---

## 3. Architecture Decisions & Trade-Offs

1. **Extend vs. Replace**: Extending `NetworkNode` and `NetworkConnection` preserves all existing FKs from `TelemetryEvent`, `ThreatDetection`, `SecurityIncident`, and `RiskAssessment` with **zero breaking changes** to existing APIs or tests.
2. **Backward Compatibility**: All new Pydantic fields on `NetworkNodeOut` and `NetworkConnectionOut` are optional with safe defaults; existing fields (`code`, `zone`, `synthetic_ip`, `tier`, `link_type`) remain populated identically.
3. **Seed-Data Migration Strategy**: Existing Neon/SQLite rows from Phase 1 can be backfilled idempotently on startup (or via `POST /api/v1/simulation/reset`) without dropping incidents or telemetry.
4. **Performance at 500–1,000 Assets**: `build_topology()` and `nodes_to_out()` use `WHERE id IN (...)` and `GROUP BY` queries (`<= 6` queries total). At 1,000 nodes + ~3,000 edges, topology payload size is ~400–600 KB JSON and serializes in <50 ms.
