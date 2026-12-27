# NEXUS SENTINEL - Phase 4.2 Model Comparison & Calibration Report

- **Experiment Version**: `4.2.1` (supersedes earlier unisolated Phase 4.2 prototype run)
- **Generated**: `2026-12-26T15:40:42.851044+00:00`
- **Dev Train/Val**: `DS-DEV-4200` (train normal=272, val=344, seed=4200)
- **Shift Source**: `DS-SHIFT-4300` (independent synthetic normal records; never uses `DS-BENCH-4242`)
- **Held-Out Test**: `DS-BENCH-4242` (total=785, seed=4242, evaluated once after all candidates & thresholds were frozen)

## 1. Held-Out Test Comparison at Validation-Calibrated 5% FPR Threshold

| Detector | Val Th (5% FPR) | ROC-AUC | PR-AUC | Precision | Recall | F1 | Balanced Acc | Test FPR | Campaign Det Rate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| IsolationForest-v1.0.0 | 0.7731 | 0.8141 | 0.6664 | 0.7337 | 0.4737 | 0.5757 | 0.6879 | 0.0980 | 1.0000 |
| RobustMAD | 1.0001 | 0.8116 | 0.6072 | 0.0000 | 0.0000 | 0.0000 | 0.5000 | 0.0000 | 0.0000 |
| RegularizedMahalanobis | 0.9709 | 0.9236 | 0.8863 | 0.8464 | 0.8316 | 0.8389 | 0.8728 | 0.0860 | 1.0000 |
| PCAReconstruction | 0.1370 | 0.8701 | 0.8444 | 0.7983 | 0.6667 | 0.7266 | 0.7853 | 0.0960 | 1.0000 |
| ZScore | 0.5340 | 0.9031 | 0.8852 | 0.8352 | 0.7825 | 0.8080 | 0.8473 | 0.0880 | 1.0000 |

## 2. Held-Out Test Comparison at Default Compatibility Threshold (0.35)

| Detector | Precision | Recall | F1 | Test FPR |
|---|---:|---:|---:|---:|
| IsolationForest-v1.0.0 | 0.5578 | 0.8632 | 0.6777 | 0.3900 |
| RobustMAD | 0.5995 | 0.9193 | 0.7258 | 0.3500 |
| RegularizedMahalanobis | 0.5654 | 0.9404 | 0.7062 | 0.4120 |
| PCAReconstruction | 0.9509 | 0.5439 | 0.6920 | 0.0160 |
| ZScore | 0.7404 | 0.8105 | 0.7739 | 0.1620 |

## 3. Validation-Only Calibration Operating Points (with Wilson 95% CI)

Statistical reliability requires a feasible threshold (`<= 1.0`), `n_norm >= 100`, and `n_norm * target_fpr >= 5`. Targets with `< 5` expected false positives (e.g., 2% and 1% at `n_norm=228`) are marked `statistically_reliable=False`.

| Detector | 10% FPR (Th / FPR / 95% CI / Rel) | 5% FPR (Th / FPR / 95% CI / Rel) | 2% FPR (Th / FPR / 95% CI / Rel) | 1% FPR (Th / FPR / 95% CI / Rel) |
|---|---|---|---|---|
| IsolationForest-v1.0.0 | 0.7335 / 0.0965 / [0.0646, 0.1418] / True | 0.7731 / 0.0482 / [0.0272, 0.0843] / True | 0.9342 / 0.0175 / [0.0068, 0.0442] / False | 0.9555 / 0.0088 / [0.0024, 0.0314] / False |
| RobustMAD | 1.0001 / 0.0 / [0.0, 0.0166] / False | 1.0001 / 0.0 / [0.0, 0.0166] / False | 1.0001 / 0.0 / [0.0, 0.0166] / False | 1.0001 / 0.0 / [0.0, 0.0166] / False |
| RegularizedMahalanobis | 0.8544 / 0.0965 / [0.0646, 0.1418] / True | 0.9709 / 0.0482 / [0.0272, 0.0843] / True | 0.9996 / 0.0175 / [0.0068, 0.0442] / False | 1.0 / 0.0088 / [0.0024, 0.0314] / False |
| PCAReconstruction | 0.1042 / 0.0965 / [0.0646, 0.1418] / True | 0.137 / 0.0482 / [0.0272, 0.0843] / True | 0.3226 / 0.0175 / [0.0068, 0.0442] / False | 0.5676 / 0.0088 / [0.0024, 0.0314] / False |
| ZScore | 0.3567 / 0.0965 / [0.0646, 0.1418] / True | 0.534 / 0.0482 / [0.0272, 0.0843] / True | 0.7505 / 0.0132 / [0.0045, 0.038] / False | 0.8424 / 0.0088 / [0.0024, 0.0314] / False |

## 4. Independent Multi-Seed Stability (Seeds 4200, 4201, 4202; Independent Eval Partitions)

| Detector | Eval Partitions | ROC-AUC (mean +/- std) | PR-AUC (mean +/- std) | F1@5%FPR (mean +/- std) |
|---|---|---:|---:|---:|
| RobustMAD | DS-DEV-4200:eval, DS-DEV-4201:eval, DS-DEV-4202:eval | 0.7487 +/- 0.0673 | 0.5125 +/- 0.0511 | 0.0000 +/- 0.0000 |
| RegularizedMahalanobis | DS-DEV-4200:eval, DS-DEV-4201:eval, DS-DEV-4202:eval | 0.9591 +/- 0.0028 | 0.9400 +/- 0.0146 | 0.8824 +/- 0.0151 |
| PCAReconstruction | DS-DEV-4200:eval, DS-DEV-4201:eval, DS-DEV-4202:eval | 0.9361 +/- 0.0045 | 0.9073 +/- 0.0117 | 0.7981 +/- 0.0275 |
| ZScore | DS-DEV-4200:eval, DS-DEV-4201:eval, DS-DEV-4202:eval | 0.9272 +/- 0.0033 | 0.9171 +/- 0.0038 | 0.8177 +/- 0.0344 |

## 5. Separated Resource & Latency Profiling

`tracemalloc` measures Python-tracked heap allocations only, not total OS process RSS.

| Detector | Train (ms) | Fit Peak (KB) | Retained (KB) | Inf Peak (KB) | Median Inf (ms) | p95 Inf (ms) | Serialized (bytes) |
|---|---:|---:|---:|---:|---:|---:|---:|
| IsolationForest-v1.0.0 | frozen | frozen | frozen | 264.64 | 49.5467 | 50.6534 | 7249479 |
| RobustMAD | 323.074 | 106.63 | 8.28 | 8.05 | 0.6235 | 0.6338 | 781 |
| RegularizedMahalanobis | 328.362 | 105.37 | 8.75 | 30.65 | 0.9810 | 1.0263 | 1789 |
| PCAReconstruction | 330.108 | 114.96 | 11.39 | 8.61 | 1.6259 | 1.6815 | 1935 |
| ZScore | 328.049 | 105.46 | 7.39 | 8.06 | 0.6249 | 0.6408 | 653 |

## 6. Temporal Regime FPR at 5% Calibrated Threshold

| Detector | maintenance_window FPR | peak_business_hours FPR | off_hours FPR |
|---|---:|---:|---:|
| IsolationForest-v1.0.0 | 0.2857 | 0.0606 | 0.0825 |
| RobustMAD | 0.0000 | 0.0000 | 0.0000 |
| RegularizedMahalanobis | 0.1905 | 0.0693 | 0.0728 |
| PCAReconstruction | 0.1746 | 0.0909 | 0.0777 |
| ZScore | 0.1587 | 0.0649 | 0.0922 |

## 7. Synthetic Distribution Shift & Drift Sensitivity (`DS-SHIFT-4300`)

Controlled synthetic shifts applied to independent `DS-SHIFT-4300` normal records (distinct from natural production drift).

| Shift Scenario | Max PSI | Drifted Features |
|---|---:|---|
| traffic_volume_plus_50pct | 0.1727 | traffic_bytes |
| connection_freq_plus_50pct | 0.3945 | connection_frequency |
| cpu_plus_20pct | 3.1529 | cpu_utilization |
| memory_plus_20pct | 4.1886 | memory_utilization |
| packet_loss_plus_2pct | 8.2278 | packet_loss_pct |
| bytes_out_ratio_plus_0_15 | 4.1376 | bytes_out_ratio |

## 8. Limitations & Phase 4.3 Recommendations

- All results are on synthetic telemetry; synthetic precision/PR-AUC are not production accuracy guarantees.
- Global models still suffer elevated `maintenance_window` FPR because they lack `node_type` / `BehaviourProfile` and UTC temporal conditioning.
- **Phase 4.3 Next Step**: Evaluate profile-conditioned / `node_type`-grouped normalization using static Digital Twin metadata.
- **Reproduce**: `cd backend && python -m app.ml.comparison`
