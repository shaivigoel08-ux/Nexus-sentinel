# NEXUS SENTINEL — Phase 4.4 Final Research Report
## Detection Explainability, Score Calibration & Error Analysis

## 1. Executive Summary

Phase 4.4 evaluated four detection architectures (`IsolationForest-v1.0.0`, `GlobalMahalanobis`, `NodeTypeConditionedDetector`, `HybridConditionedDetector`) across three development datasets (`DS-P44-DEV-4600..4602`) and one strictly isolated held-out test dataset (`DS-P44-TEST-4699`, `1147` records). Platt calibration reduced Expected Calibration Error (ECE) by roughly an order of magnitude compared to uncalibrated scores while preserving exact ROC-AUC/PR-AUC rank ordering, and `NodeTypeConditionedDetector` + `HybridConditionedDetector` achieved the strongest held-out discrimination.

## 2. Research Methodology

- **Training-only detector fitting**: Conditioned Mahalanobis profiles and Isolation Forest conditional Ridge regressors fit strictly on `train_normal`.
- **Calibration-only post-hoc fitting**: Platt scaling, Isotonic regression, `EmpiricalRiskBandMapper` (`P90/P95/P99/P99.5`), and 5%-FPR operating thresholds fit strictly on `calibration`.
- **Operating threshold policy**: `IsolationForest-v1.0.0` retains its original compatibility threshold (`0.35`) for its confusion matrix (with its calibration-derived 5%-FPR threshold `0.9400` reported as a research reference), whereas `GlobalMahalanobis` (`0.9980`), `NodeTypeConditionedDetector` (`0.9981`), and `HybridConditionedDetector` (`0.9993`) use their calibration-derived 5%-FPR operating thresholds.
- **Strict held-out isolation**: All models, calibrators, risk mappers, and thresholds were frozen on `DS-P44-DEV-4600` before a single pass on `DS-P44-TEST-4699`.
- **Epistemic boundary**: Calibrated probabilities are estimates conditional on the synthetic benchmark evaluation distribution and base rate, not real-world compromise probabilities.

## 3. Dataset Descriptions and Split Counts

| Dataset | Total | `train_normal` | Excluded Train Anom | `calibration` | `dev_eval` / Test |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DS-P44-DEV-4600` (Dev) | 1150 | 437 | 81 | 345 | 287 |
| `DS-P44-DEV-4601` (Dev) | 1147 | 424 | 92 | 344 | 287 |
| `DS-P44-DEV-4602` (Dev) | 1146 | 431 | 85 | 344 | 286 |
| `DS-P44-TEST-4699` (Held-Out) | 1147 | N/A | N/A | N/A | 1147 (norm=960, anom=187) |

## 4. Four-Model Comparison (Held-Out `DS-P44-TEST-4699`)

| Model | Op. Thresh | TP / TN / FP / FN | Accuracy | Precision | Recall | F1 | FPR | FNR | ROC-AUC | PR-AUC |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| IsolationForest-v1.0.0 | 0.3500 | 163/557/403/24 | 0.6277 | 0.2880 | 0.8717 | 0.4329 | 0.4198 | 0.1283 | 0.8067 | 0.4086 |
| GlobalMahalanobis | 0.9980 | 143/923/37/44 | 0.9294 | 0.7944 | 0.7647 | 0.7793 | 0.0385 | 0.2353 | 0.9237 | 0.7789 |
| NodeTypeConditionedDetector | 0.9981 | 146/924/36/41 | 0.9329 | 0.8022 | 0.7807 | 0.7913 | 0.0375 | 0.2193 | 0.9524 | 0.8164 |
| HybridConditionedDetector | 0.9993 | 148/908/52/39 | 0.9207 | 0.7400 | 0.7914 | 0.7649 | 0.0542 | 0.2086 | 0.9467 | 0.7885 |

## 5. Calibration Results (Held-Out `DS-P44-TEST-4699`)

| Model | Uncal Brier / ECE | Platt Brier / ECE | Isotonic Brier / ECE | Platt ROC-AUC (95% Boot CI) |
| --- | --- | --- | --- | --- |
| IsolationForest-v1.0.0 | 0.1997 / 0.2511 | 0.1141 / 0.0371 | 0.1154 / 0.0341 | 0.8067 [0.7705, 0.8388] |
| GlobalMahalanobis | 0.2211 / 0.2944 | 0.0560 / 0.0122 | 0.0584 / 0.0176 | 0.9237 [0.9002, 0.9444] |
| NodeTypeConditionedDetector | 0.2588 / 0.3645 | 0.0517 / 0.0220 | 0.0544 / 0.0129 | 0.9524 [0.9378, 0.9668] |
| HybridConditionedDetector | 0.3037 / 0.4082 | 0.0539 / 0.0259 | 0.0579 / 0.0306 | 0.9467 [0.9315, 0.9621] |

## 6. Risk-Band Analysis (Held-Out `DS-P44-TEST-4699`)

| Model | NORMAL (tot/anom) | LOW_WATCH (tot/anom) | ELEVATED (tot/anom) | HIGH (tot/anom) | CRITICAL (tot/anom) |
| --- | --- | --- | --- | --- | --- |
| IsolationForest-v1.0.0 | 1035/130 | 67/35 | 27/14 | 7/4 | 11/4 |
| GlobalMahalanobis | 928/35 | 37/9 | 37/15 | 0/0 | 145/128 |
| NodeTypeConditionedDetector | 892/26 | 62/15 | 48/16 | 0/0 | 145/130 |
| HybridConditionedDetector | 897/30 | 48/9 | 42/10 | 0/0 | 160/138 |

## 7. Feature Attribution Analysis

- **Mahalanobis-family** (`GlobalMahalanobis`, `NodeTypeConditionedDetector`, `HybridConditionedDetector`): exact signed precision-weighted decomposition ($c_i = z_i(\Theta z)_i$, summing to $d^2$) paired with conditional residuals ($z_{i\mid -i}$) to separate direct drivers from correlated co-movers.
- **`IsolationForest-v1.0.0`**: on-demand correlation-aware Ridge conditional perturbation (`conditional_ridge_perturbation_approximation`); labeled as an approximation rather than exact tree-path attribution.

## 8. Explanation Stability (Held-Out `DS-P44-TEST-4699`)

| Model | Stratum (n) | 2% Jaccard / Spearman | 5% Jaccard / Spearman |
| --- | --- | --- | --- |
| IsolationForest-v1.0.0 | high_confidence_anomalies (10) | 0.9700 / 0.9828 | 1.0000 / 0.9808 |
| IsolationForest-v1.0.0 | borderline (10) | 0.9200 / 0.9700 | 0.9100 / 0.9551 |
| IsolationForest-v1.0.0 | normal (10) | 0.9700 / 0.9742 | 0.8700 / 0.9248 |
| GlobalMahalanobis | high_confidence_anomalies (15) | 0.9733 / 0.9924 | 0.9580 / 0.9848 |
| GlobalMahalanobis | borderline (15) | 0.9733 / 0.9943 | 0.9767 / 0.9889 |
| GlobalMahalanobis | normal (15) | 0.9633 / 0.9902 | 0.9200 / 0.9757 |
| NodeTypeConditionedDetector | high_confidence_anomalies (15) | 0.9767 / 0.9948 | 0.9667 / 0.9835 |
| NodeTypeConditionedDetector | borderline (15) | 0.9800 / 0.9943 | 0.9767 / 0.9902 |
| NodeTypeConditionedDetector | normal (15) | 0.9933 / 0.9870 | 0.9600 / 0.9644 |
| HybridConditionedDetector | high_confidence_anomalies (15) | 0.9633 / 0.9905 | 0.9600 / 0.9786 |
| HybridConditionedDetector | borderline (15) | 0.9900 / 0.9935 | 0.9733 / 0.9814 |
| HybridConditionedDetector | normal (15) | 0.9500 / 0.9829 | 0.9133 / 0.9673 |

## 9. Explanation Faithfulness (Held-Out `DS-P44-TEST-4699`)

| Model (n) | Top-1 Drop (mean ± std) | Rand-1 Drop (mean ± std) | Top-3 Drop (mean ± std) | Rand-3 Drop (mean ± std) |
| --- | --- | --- | --- | --- |
| IsolationForest-v1.0.0 (10) | 0.2149 ± 0.1519 | 0.0724 ± 0.0387 | 0.5289 ± 0.2723 | 0.2597 ± 0.1145 |
| GlobalMahalanobis (15) | 0.1417 ± 0.2292 | 0.0330 ± 0.0699 | 0.7646 ± 0.2772 | 0.0822 ± 0.0913 |
| NodeTypeConditionedDetector (15) | 0.0607 ± 0.1237 | 0.0020 ± 0.0041 | 0.7159 ± 0.3166 | 0.0420 ± 0.0643 |
| HybridConditionedDetector (15) | 0.0472 ± 0.0784 | 0.0054 ± 0.0133 | 0.6348 ± 0.3411 | 0.0322 ± 0.0662 |

## 10. False-Positive Investigation (Held-Out `DS-P44-TEST-4699`)

- **IsolationForest-v1.0.0**: total FP = `403` (bounded explanation sampling: `25` FPs explained via deterministic evenly-spaced sampling; aggregate counts reflect all `403` records, and `sampled_not_explained` in `by_dominant_driver` is a coverage placeholder rather than a feature attribution), by regime = `{'off_hours': 174, 'maintenance_window': 69, 'peak_business_hours': 160}`, by node_type = `{'endpoint': 186, 'gateway': 33, 'server': 114, 'cloud': 70}`, by fallback = `{'false': 403}`.
- **GlobalMahalanobis**: total FP = `37` (explained: `37`), by regime = `{'maintenance_window': 20, 'off_hours': 5, 'peak_business_hours': 12}`, by node_type = `{'server': 22, 'cloud': 9, 'endpoint': 1, 'gateway': 5}`, by fallback = `{'false': 37}`.
- **NodeTypeConditionedDetector**: total FP = `36` (explained: `36`), by regime = `{'off_hours': 8, 'maintenance_window': 15, 'peak_business_hours': 13}`, by node_type = `{'endpoint': 17, 'gateway': 7, 'server': 11, 'cloud': 1}`, by fallback = `{'false': 36}`.
- **HybridConditionedDetector**: total FP = `52` (explained: `52`), by regime = `{'off_hours': 24, 'maintenance_window': 13, 'peak_business_hours': 15}`, by node_type = `{'endpoint': 22, 'gateway': 7, 'server': 19, 'cloud': 4}`, by fallback = `{'false': 42, 'true': 10}`.

## 11. False-Negative Investigation (Held-Out `DS-P44-TEST-4699`)

- **IsolationForest-v1.0.0**: total FN = `24` (explained via independent FN budget `<= 25`: `24`), by category = `{'temporal_off_hours_burst': 10, 'campaign_reconnaissance': 3, 'statistical_connection_frequency': 2, 'statistical_traffic_bytes': 1, 'topology_policy_violation_attempt': 2, 'behavioural_profile_deviation': 1, 'statistical_bytes_out_ratio': 2, 'statistical_cpu_utilization': 1, 'campaign_lateral_movement': 1, 'statistical_memory_utilization': 1}`, by stage = `{'non_campaign': 20, 'reconnaissance': 3, 'lateral_movement': 1}`, by deficit = `{'substantial_ge_0.05': 21, 'moderate_0.01_to_0.05': 3}`.
- **GlobalMahalanobis**: total FN = `44` (explained: `44`), by category = `{'topology_policy_violation_attempt': 8, 'temporal_off_hours_burst': 19, 'behavioural_profile_deviation': 4, 'campaign_reconnaissance': 5, 'statistical_connection_frequency': 3, 'campaign_lateral_movement': 3, 'statistical_traffic_bytes': 1, 'statistical_cpu_utilization': 1}`, by stage = `{'non_campaign': 36, 'reconnaissance': 5, 'lateral_movement': 3}`, by deficit = `{'substantial_ge_0.05': 33, 'near_miss_lt_0.01': 8, 'moderate_0.01_to_0.05': 3}`.
- **NodeTypeConditionedDetector**: total FN = `41` (explained: `41`), by category = `{'topology_policy_violation_attempt': 7, 'temporal_off_hours_burst': 13, 'behavioural_profile_deviation': 4, 'campaign_reconnaissance': 5, 'campaign_lateral_movement': 5, 'statistical_connection_frequency': 2, 'statistical_traffic_bytes': 1, 'statistical_cpu_utilization': 4}`, by stage = `{'non_campaign': 31, 'reconnaissance': 5, 'lateral_movement': 5}`, by deficit = `{'substantial_ge_0.05': 18, 'moderate_0.01_to_0.05': 13, 'near_miss_lt_0.01': 10}`.
- **HybridConditionedDetector**: total FN = `39` (explained: `39`), by category = `{'topology_policy_violation_attempt': 6, 'temporal_off_hours_burst': 11, 'behavioural_profile_deviation': 5, 'campaign_reconnaissance': 5, 'campaign_lateral_movement': 5, 'statistical_connection_frequency': 3, 'statistical_traffic_bytes': 1, 'statistical_cpu_utilization': 3}`, by stage = `{'non_campaign': 29, 'reconnaissance': 5, 'lateral_movement': 5}`, by deficit = `{'substantial_ge_0.05': 16, 'moderate_0.01_to_0.05': 12, 'near_miss_lt_0.01': 11}`.

## 12. Campaign Analysis (Held-Out `DS-P44-TEST-4699`)

- **IsolationForest-v1.0.0**: CMP-004699-001: 8/8, CMP-004699-002: 8/10, CMP-004699-003: 9/10, CMP-004699-004: 14/15
- **GlobalMahalanobis**: CMP-004699-001: 7/8, CMP-004699-002: 7/10, CMP-004699-003: 9/10, CMP-004699-004: 12/15
- **NodeTypeConditionedDetector**: CMP-004699-001: 8/8, CMP-004699-002: 7/10, CMP-004699-003: 7/10, CMP-004699-004: 11/15
- **HybridConditionedDetector**: CMP-004699-001: 8/8, CMP-004699-002: 7/10, CMP-004699-003: 7/10, CMP-004699-004: 11/15

## 13. Runtime and Memory Results

> **Note**: tracemalloc measures Python-tracked heap allocations only, not total process RSS. `DS-P44-DEV-4600` conditioned fit time = `5213.57 ms`; held-out dataset gen = `1019.7 ms`.

| Model | Held-Out Scoring (ms) | Explain Latency (ms/event) | Explain Peak Traced (KB) | Serialized Package (KB, Dev) |
| --- | ---: | ---: | ---: | ---: |
| IsolationForest-v1.0.0 | 20573.39 | 135.349 | 101.80 | 7038.93 |
| GlobalMahalanobis | 458.27 | 2.573 | 24.71 | 30.04 |
| NodeTypeConditionedDetector | 457.04 | 2.534 | 24.58 | 30.04 |
| HybridConditionedDetector | 463.11 | 2.671 | 24.83 | 30.04 |

## 14. Statistical Limitations

- Held-out `DS-P44-TEST-4699` contains 4 synthetic campaigns, so cluster-bootstrap intervals reflect singleton variance more than cross-campaign variance.
- Calibrated probabilities are conditioned on the synthetic anomaly prevalence (~17–19%), not real-world enterprise prevalence.
- `database` nodes emit 0 normal source events in the Digital Twin and rely on fallback profiles.

## 15. Research Conclusions

- `NodeTypeConditionedDetector` + `PlattCalibrator` + `EmpiricalRiskBandMapper` provides strong discrimination, well-calibrated synthetic risk probabilities, exact precision-weighted + conditional-residual explanations, and high stability/faithfulness within <4 ms/event explanation latency.
- `IsolationForest-v1.0.0` at its frozen `0.35` threshold exhibits high false-positive volume; post-hoc calibration and research thresholding substantially improve its calibration and operating precision.

## 16. Recommendations for Subsequent Phases

1. Promote `NodeTypeConditionedDetector` + `PlattCalibrator` + `EmpiricalRiskBandMapper` + `MahalanobisExplainer` as the primary candidate for Phase 5 shadow/API integration.
2. Retain `IsolationForest-v1.0.0` (`threshold=0.35`) as compatibility reference until Phase 5 rollout is explicitly approved.
