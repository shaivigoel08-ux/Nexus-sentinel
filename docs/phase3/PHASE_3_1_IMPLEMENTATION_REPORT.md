# NEXUS SENTINEL — Phase 3.1 Implementation Report
## Telemetry Schema, Behaviour Profiles & Validation

**Branch**: `feat/phase3-synthetic-telemetry`

**Alembic Head**: `f7a9c31e5d20` (`0005_phase3_telemetry_schema.py`, revising `e5f8b23d4c14`)

**Scope**: Stage 3.1 ONLY (no traffic generator, anomaly generator, or attack campaigns implemented).

---

## 1. Files Created and Modified

### Modified
- [sentinel.py](../../backend/app/models/sentinel.py): Extended `TelemetryEvent` with nullable/defaulted Phase 3 columns and added `TelemetryDataset`.

### Created
- [0005_phase3_telemetry_schema.py](../../backend/alembic/versions/0005_phase3_telemetry_schema.py): Additive Alembic migration (`e5f8b23d4c14` -> `f7a9c31e5d20`) with symmetric `downgrade()`.
- [__init__.py](../../backend/app/telemetry_engine/__init__.py): Package exports for `app.telemetry_engine`.
- [profiles.py](../../backend/app/telemetry_engine/profiles.py): Deterministic `BehaviourProfile` architecture (`resolve_node_profile`, `validate_profile`).
- [validation.py](../../backend/app/telemetry_engine/validation.py): Asset, protocol/port, campaign metadata, and ground-truth leakage validation.
- [test_phase3_stage31_schema_profiles.py](../../backend/tests/test_phase3_stage31_schema_profiles.py): Stage 3.1 schema, migration, profile, and validation tests.

---

## 2. Schema Changes & Observable vs. Ground-Truth Separation

### `telemetry_events` Extensions
- **Observable Telemetry** (added):
  - `destination_port` (`Integer`, nullable) — preserves backward compatibility with legacy telemetry rows.
- **Internal Ground-Truth & Provenance Metadata** (added, never passed to ML `FEATURE_NAMES`):
  - `campaign_uid` (`String(48)`, nullable, indexed)
  - `campaign_stage` (`String(32)`, nullable)
  - `ground_truth_category` (`String(64)`, nullable)
  - `is_policy_violation` (`Boolean`, default `False`, server default `false`, non-null)
  - `dataset_uid` (`String(48)`, nullable, indexed, `ForeignKey("telemetry_datasets.dataset_uid", ondelete="SET NULL")`)

### New Table: `telemetry_datasets`
- Columns: `id`, `dataset_uid` (unique, indexed), `name`, `generator_version`, `schema_version`, `seed`, `config` (`JSON`), `event_count`, `label_distribution` (`JSON`), `created_at`.
- Deleting a `TelemetryDataset` sets `telemetry_events.dataset_uid` to `NULL` (`ondelete="SET NULL"`) so telemetry evidence is preserved.
- Existing `TelemetryEventOut` and `TelemetryGenerateRequest` API contracts remain untouched.

---

## 3. Migration Details (`0005_phase3_telemetry_schema.py`)

- **Revision**: `f7a9c31e5d20` (`down_revision = "e5f8b23d4c14"`).
- Uses `op.batch_alter_table("telemetry_events")` for SQLite and PostgreSQL compatibility.
- Preserves all existing `telemetry_events` rows (backfilling `is_policy_violation` via `server_default=sa.false()`).
- Symmetric `downgrade()` drops the indexes, foreign key, columns, and `telemetry_datasets` table cleanly.

---

## 4. Behaviour Profile Architecture

Implemented in [profiles.py](../../backend/app/telemetry_engine/profiles.py):
- `BehaviourProfile` (frozen dataclass) captures: `profile_id`, `node_type`, `service_role`, `department_code`, `zone_code`, `protocol_affinities`, `port_affinities`, `expected_target_zones`, `expected_target_types`, `activity_pattern`, `peak_hours_utc`, and `feature_baselines`.
- `ROLE_PROFILE_SPECS` covers all 17 service roles from Phase 2 (`twin/generator.py`), combined with `DEPARTMENT_MODIFIERS` (`DEPT-SEC`, `DEPT-IAM`, `DEPT-OPS`, `DEPT-ENG`, `DEPT-FIN`, `DEPT-EXEC`) and `NODE_TYPE_PROFILES` (`ml/dataset.py`), clamped to `FEATURE_BOUNDS`.
- `resolve_node_profile(node, department_code=None, zone_code=None)` deterministically resolves profiles without N+1 queries.
- `validate_profile()` enforces valid node types, zones, activity patterns, non-empty protocol/port affinities, valid port ranges (`1..65535`), UTC hour bounds (`0..23`), and `FEATURE_BOUNDS` compliance.

---

## 5. Validation Rules

Implemented in [validation.py](../../backend/app/telemetry_engine/validation.py):
- `validate_asset_pair()`: Ensures valid `id`/`code` on source and optional/required destination, with configurable self-loop rejection.
- `validate_protocol_port()`: Validates `PROTOCOL_PORT_MAP` (`HTTPS`, `HTTP`, `TLS`, `gRPC`, `SSH`, `DNS`, `PostgreSQL`, `LDAP`), allows `destination_port=None` for legacy rows, and enforces strict protocol/port affinity when requested.
- `validate_campaign_metadata()`: Requires `campaign_uid` whenever `campaign_stage` is set, and restricts stages to `CAMPAIGN_STAGES`.
- `assert_no_ground_truth_leakage()` & `validate_telemetry_record()`: Enforces that `build_feature_dict(event)` returns strictly `FEATURE_NAMES` with zero intersection with `GROUND_TRUTH_TELEMETRY_FIELDS`.

---

## 6. Tests Executed and Results

- **Stage 3.1 Targeted Suite** (`python -m pytest tests\test_phase3_stage31_schema_profiles.py -v --tb=short`): **4 passed** (schema & `SET NULL` dataset deletion, migration `0005` SQLite upgrade/downgrade with row preservation, deterministic profile resolution & validation, and protocol/port/campaign/zero-leakage validation).
- **Full Backend Suite** (`python -m pytest -q --tb=short`): **55 passed** (all 51 Phase 1–2 tests + 4 new Stage 3.1 tests).
- **Git Diff Check** (`git diff --check`): **clean** (exit code `0`).

---

## 7. Known Limitations & Remaining Decisions

1. **Live Neon PostgreSQL Upgrade (`0005`)**: Running `python -m alembic upgrade head` against the isolated `nexus-sentinel-testing` database failed at DNS resolution (`psycopg.OperationalError: failed to resolve host ... [Errno 11001] getaddrinfo failed`) because local Neon DNS/WARP connectivity is currently inactive. Migration `0005` is verified on disposable SQLite; live Neon PostgreSQL execution remains pending connectivity restoration.
2. **Optional Parquet Export**: Deferred to Stage 3.5; `pyarrow` is not in `backend/requirements.txt`.
3. **API Schema Exposure**: `TelemetryEventOut` was left unchanged in Stage 3.1 to guarantee 100% backward compatibility; additive exposure of `destination_port` / `dataset_uid` can be decided in Stage 3.5/3.6.
