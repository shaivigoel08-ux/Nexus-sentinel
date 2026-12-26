# NEXUS SENTINEL — Phase 3.2 Implementation Report
## Statistical Normal Traffic Generator

**Branch**: `feat/phase3-synthetic-telemetry`

**Alembic Head**: `f7a9c31e5d20` (`0005_phase3_telemetry_schema.py`, unchanged in Stage 3.2)

**Scope**: Stage 3.2 ONLY (no anomaly generation, no attack campaigns, no `SimulationEngine` or frontend modifications).

---

## 1. Architecture and Modules Implemented

- [distributions.py](../../backend/app/telemetry_engine/distributions.py): Parameter-validated statistical samplers using `numpy.random.Generator`.
- [temporal.py](../../backend/app/telemetry_engine/temporal.py): UTC temporal modelling, diurnal/weekend curves, maintenance windows, and Lewis-Shedler NHPP thinning.
- [normal.py](../../backend/app/telemetry_engine/normal.py): `MarkovTransitionMatrix`, `MarkovStateTracker`, `TopologyTrafficIndex`, `NormalTrafficGenerator`, and `generate_normal_batch()`.
- [__init__.py](../../backend/app/telemetry_engine/__init__.py): Updated package exports.
- [test_phase3_stage32_normal_traffic.py](../../backend/tests/test_phase3_stage32_normal_traffic.py): Unit and integration tests for Stage 3.2.

---

## 2. Statistical Models and Parameter Choices

| Feature / Quantity | Distribution | Justification |
| :--- | :--- | :--- |
| `traffic_bytes`, `duration_ms` | **Log-normal** (`sample_lognormal_from_mean_std`) & **Clipped Pareto** (`sample_clipped_pareto`, 25% of `burst` flows) | Network flow sizes and durations are strictly positive, right-skewed, and heavy-tailed. |
| `connection_frequency` | **Poisson** (`sample_poisson`) | Discrete connection counts around a rate $\lambda$. |
| `failed_connections`, `auth_failures` | **Negative Binomial** (`sample_negative_binomial`, dispersion `2.2` / `1.8`) | Real failure counts are overdispersed ($\text{Var} > \mu$) compared to pure Poisson. |
| `cpu_utilization`, `memory_utilization`, `packet_loss_pct`, `bytes_out_ratio` | **Beta** (`sample_beta_bounded`, method-of-moments rescaled to `[lo, hi]`) | Utilization percentages and byte ratios are naturally bounded in `[0, 100]` or `[0, 1]`, avoiding Gaussian boundary clipping artifacts. |
| Inter-arrival times | **Exponential** (`sample_exponential_interarrival`) | Standard memoryless inter-arrival process for Poisson/NHPP arrivals. |

---

## 3. Temporal Modelling

- **UTC Consistency**: `ensure_utc()` normalizes all datetimes to `timezone.utc`.
- **Diurnal & Weekday Curves**: `diurnal_curve_factor()` combines `BehaviourProfile.activity_pattern` (`continuous_24x7`, `business_hours`, `batch_scheduled`), `peak_hours_utc`, and `weekend_multiplier` (`0.45` default).
- **Maintenance Windows**: `DEFAULT_MAINTENANCE_WINDOWS` models a nightly `02:00–04:00 UTC` backup/CI window (`1.4x` traffic, `1.25x` CPU) for `batch_scheduled`, `server`, and `database` assets while remaining `synthetic_label="normal"`.
- **NHPP Arrivals**: `sample_nhpp_timestamps()` implements exact **Lewis-Shedler thinning** against `nhpp_rate_per_second()`, and `temporal_feature_modifiers()` scales generated feature values by time of day.

---

## 4. Markov State Implementation

- **States**: `("idle", "active", "burst")` tracked per `node_id` in `MarkovStateTracker`.
- **Transition Matrix**: Configurable row-stochastic `MarkovTransitionMatrix` (validated to sum to `1.0`), gently biased toward `idle` during off-hours (`activity_mult < 0.5`) and `burst` during peak activity (`activity_mult > 1.2`).
- **Feature Impact**: `STATE_FEATURE_MULTIPLIERS` scales baseline means/stds per state (`idle` 0.35x traffic, `active` 1.0x, `burst` 1.85x traffic).

---

## 5. Topology Integration

- `TopologyTrafficIndex` loads `NetworkNode`, `NetworkConnection`, `Department`, and `NetworkZone` in 4 bulk queries (`from_db`) or in-memory sequences.
- **Strict Eligibility Rules**:
  - Excludes `status == "isolated"` or `lifecycle_status != "active"` nodes.
  - Excludes `active=False`, `enforcement_state == "blocked"`, and `policy_status == "prohibited"` edges.
  - Respects `direction` (`unidirectional` forward-only; `bidirectional` both ways).
  - Selects `(protocol, destination_port)` strictly from the intersection of `conn.allowed_protocols`, `conn.allowed_ports`, and `PROTOCOL_PORT_MAP` (preferring `BehaviourProfile` affinities).
  - Never fabricates connections when an asset has no eligible route (`generated_count == 0`).

---

## 6. Reproducibility & Performance

- **Reproducibility**: `NormalTrafficGenerator` uses an isolated `numpy.random.Generator(np.random.PCG64(seed))` instance with zero global RNG state. Given identical seed, `TemporalConfig`, `MarkovTransitionMatrix`, topology, and `[start_utc, end_utc]`, output is bit-for-bit deterministic.
  - *Limitation*: Reproducibility across runs requires identical node/connection ordering and unchanged `BehaviourProfile` / `TemporalConfig` parameters.
- **Performance**: `iter_events()` yields events incrementally; `MAX_NORMAL_BATCH_SIZE = 500` bounds memory for Render's 512 MB instance; `SimulationEngine` was left untouched.

---

## 7. Tests & Results

- **Stage 3.2 Suite** (`python -m pytest tests\test_phase3_stage32_normal_traffic.py -v --tb=short`): **5 passed**.
- **Full Backend Suite** (`python -m pytest -q --tb=short`): **60 passed, 13 warnings in 33.94s**.
- **Git Diff Check** (`git diff --check`): **clean** (exit code `0`).

---

## 8. Known Limitations & Outstanding Neon Validation

1. **Outstanding Neon Migration `0005` Validation**: Live PostgreSQL verification of migration `0005` (`f7a9c31e5d20`) against `nexus-sentinel-testing` remains pending local Neon DNS/WARP connectivity (deferred to Stage 3.6 per Stage 3.2 instructions).
2. **Legacy `services/telemetry.py` Integration**: `generate_telemetry_batch()` and `SimulationEngine` continue using the existing Phase 1–2 path until Stage 3.6 integration.
