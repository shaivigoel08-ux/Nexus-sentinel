# NEXUS SENTINEL — Phase 3.3 Implementation Report
## Topology-Aware Anomaly Generation Engine

**Branch**: `feat/phase3-synthetic-telemetry`

**Alembic Head**: `f7a9c31e5d20` (`0005_phase3_telemetry_schema.py`, unchanged in Stage 3.3)

**Scope**: Stage 3.3 ONLY (no multi-stage attack campaigns, no `SimulationEngine` or frontend modifications).

---

## 1. Architecture Implemented

- [anomalies.py](../../backend/app/telemetry_engine/anomalies.py):
  - `AnomalyConfig`: Validated configuration (`count` in `[1, 500]`, `seed >= 0`, `intensity` in `[0.5, 5.0]`, optional `category`, `category_weights`, `target_node_ids`, UTC `start_utc`/`end_utc`, `dataset_uid`).
  - `AnomalyGenerator`: Unified generator dispatching across four dedicated strategies (`_generate_statistical`, `_generate_behavioural`, `_generate_temporal`, `_generate_topology_policy`) with incremental `iter_anomalies()` and `generate_anomaly_batch()`.
  - `GeneratedAnomalyEvent` & `AnomalyGenerationSummary`: Structured outputs separating observable telemetry from ground-truth and generator metadata.
- [__init__.py](../../backend/app/telemetry_engine/__init__.py): Exported Stage 3.3 types and helpers.
- [test_phase3_stage33_anomalies.py](../../backend/tests/test_phase3_stage33_anomalies.py): Comprehensive unit/integration tests for Stage 3.3.

---

## 2. Four Anomaly Categories

1. **Statistical (`"statistical"`)**: Perturbs one of the asset's profile-relative metrics (`traffic_bytes`, `connection_frequency`, `cpu_utilization`, `memory_utilization`, `packet_loss_pct`, `bytes_out_ratio`) using `BehaviourProfile.feature_baselines` scaled by `intensity`, rather than fixed global thresholds.
2. **Behavioural (`"behavioural"`)**: Selects protocols outside `profile.protocol_affinities` and destination node types outside `profile.expected_target_types`, with elevated `failed_connections`, `auth_failures`, and `bytes_out_ratio`, labeled `behavioural_profile_deviation` (distinct from confirmed malicious campaigns).
3. **Temporal (`"temporal"`)**: Samples off-hours UTC timestamps outside `profile.peak_hours_utc` and explicitly avoids `TemporalConfig.maintenance_windows`, combining off-hours timing with elevated traffic and connection bursts.
4. **Topology & Policy (`"topology_policy"`)**: Generates synthetic **attempted** events (`attempted_only=True`, `is_policy_violation=True`, `synthetic_label="anomalous"`) across `prohibited`, `restricted`, `blocked`, `inactive`, or `isolated` paths (or synthesized cross-zone attempts) without altering Digital Twin topology or policies.

---

## 3. Statistical Modelling & Parameter Choices

- Reuses Stage 3.2 samplers (`sample_clipped_pareto`, `sample_lognormal_from_mean_std`, `sample_poisson`, `sample_negative_binomial`, `sample_beta_bounded`).
- All generated observable features are clipped to `FEATURE_BOUNDS` and verified against `FEATURE_NAMES`.

---

## 4. Topology & Policy Handling

- `AnomalyGenerator` keeps normal routing (`TopologyTrafficIndex`) completely separate from anomaly violation attempts (`self.violating_edges`).
- Normal traffic generation (`generate_normal_batch`) remains untouched and never emits prohibited/blocked/isolated traffic.

---

## 5. Ground-Truth Separation & Severity/Intensity Representation

- **Observable Fields**: `timestamp`, `source_node_id`, `destination_node_id`, `protocol`, `destination_port`, `duration_ms`, and `features` (`FEATURE_NAMES` only, enforced via `assert_no_ground_truth_leakage()`).
- **Separate Concepts**:
  - `ground_truth_severity` (`"low" | "medium" | "high" | "critical"`)
  - `generator_intensity` (`float` in `[0.5, 5.0]`)
  - `observable_deviation_z` (max z-score relative to `BehaviourProfile`)
  - ML `anomaly_score` and ML `confidence` are **not** assigned by the generator.

---

## 6. Reproducibility Guarantees

- `AnomalyGenerator.iter_anomalies()` instantiates an isolated `numpy.random.Generator(np.random.PCG64(cfg.seed))` with zero global RNG state. Identical `AnomalyConfig`, `BehaviourProfile`s, topology, and time range produce identical output.

---

## 7. Files Created and Modified

- **Created**: `backend/app/telemetry_engine/anomalies.py`, `backend/tests/test_phase3_stage33_anomalies.py`, `docs/phase3/PHASE_3_3_IMPLEMENTATION_REPORT.md`
- **Modified**: `backend/app/telemetry_engine/__init__.py`

---

## 8. Tests and Exact Results

- **Stage 3.3 Suite** (`python -m pytest tests\test_phase3_stage33_anomalies.py -v --tb=short`): **3 passed, 1 warning in 0.99s**.
- **Full Backend Suite** (`python -m pytest -q --tb=short`): **63 passed, 13 warnings in 34.79s**.
- **Git Diff Check** (`git diff --check`): **clean** (exit code `0`).

---

## 9. Known Limitations & Outstanding Neon Verification

1. **Outstanding Neon Migration `0005` Verification**: Live PostgreSQL verification of migration `0005` (`f7a9c31e5d20`) against `nexus-sentinel-testing` remains pending local Neon DNS/WARP connectivity (scheduled for Stage 3.6).
2. **Multi-Stage Attack Campaigns**: Deferred to Stage 3.4 (`campaign_uid` and `campaign_stage` remain `None` in Stage 3.3).
