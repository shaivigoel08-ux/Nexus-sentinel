# NEXUS SENTINEL — Phase 4.3 Node-Aware & Temporal-Conditioned Detection Report

## 1. Experimental Isolation & Datasets

- **Primary Development Dataset**: `DS-P43-DEV-4500` (train normal: 294, validation: 116)
- **Independent Held-Out Test Dataset**: `DS-P43-TEST-4599` (total records: 591)
- **Multi-Seed Datasets**: `DS-P43-DEV-4500`, `DS-P43-DEV-4501`, `DS-P43-DEV-4502`
- **Calibration Target**: Validation-only target FPR = `0.05`

## 2. Held-Out Overall Comparison (`DS-P43-TEST-4599`)

| Architecture | Threshold | ROC-AUC | PR-AUC | Recall | Precision | F1 | Overall FPR (95% CI) | Maintenance FPR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| GlobalMahalanobis | 0.9813 | 0.9401 | 0.8288 | 0.8288 | 0.7077 | 0.7635 | 0.0792 [0.0582, 0.1068] | 0.2000 |
| TemporalConditioned | 0.9985 | 0.9432 | 0.8345 | 0.8468 | 0.8103 | 0.8282 | 0.0458 [0.0305, 0.0684] | 0.1167 |
| NodeTypeConditioned | 0.9995 | 0.9776 | 0.8870 | 0.8559 | 0.8559 | 0.8559 | 0.0333 [0.0206, 0.0535] | 0.0500 |
| HybridConditioned | 0.9993 | 0.9749 | 0.8549 | 0.9009 | 0.8264 | 0.8621 | 0.0437 [0.0288, 0.0660] | 0.0833 |
| IsolationForest-v1.0.0 | 0.3500 | 0.8396 | 0.4732 | 0.9009 | 0.3356 | 0.4890 | 0.4125 [0.3693, 0.4571] | 0.5833 |

## 3. Temporal Regime False-Positive Rate Breakdown

| Architecture | Maintenance Window FPR | Peak Business Hours FPR | Off Hours FPR |
| --- | ---: | ---: | ---: |
| GlobalMahalanobis | 0.2000 | 0.0364 | 0.0900 |
| TemporalConditioned | 0.1167 | 0.0455 | 0.0250 |
| NodeTypeConditioned | 0.0500 | 0.0364 | 0.0250 |
| HybridConditioned | 0.0833 | 0.0364 | 0.0400 |
| IsolationForest-v1.0.0 | 0.5833 | 0.3500 | 0.4300 |

## 4. Multi-Seed Stability (`DS-P43-DEV-4500..4502`)

| Architecture | ROC-AUC (mean ± std) | F1 (mean ± std) | Mean FPR | Mean Maintenance FPR |
| --- | --- | --- | ---: | ---: |
| GlobalMahalanobis | 0.9245 ± 0.0198 | 0.6909 ± 0.0560 | 0.0674 | N/A |
| TemporalConditioned | 0.9318 ± 0.0210 | 0.6969 ± 0.0644 | 0.0606 | N/A |
| NodeTypeConditioned | 0.9612 ± 0.0109 | 0.7599 ± 0.0230 | 0.0471 | N/A |
| HybridConditioned | 0.9480 ± 0.0172 | 0.7326 ± 0.1043 | 0.0807 | N/A |

## 5. Resource Profiling

> **Note**: `tracemalloc` figures measure Python-tracked heap allocations only, not total process RSS.

| Architecture | Fit Time (ms) | Fit Peak Traced (MB) | Retained Traced (MB) | Inference Peak Traced (MB) | Avg Inference (ms) | Median Inference (ms) | Serialized Size (KB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| GlobalMahalanobis | 3078.284 | 0.1523 | 0.0645 | 0.0429 | 1.0791 | 1.0695 | 24.12 |
| TemporalConditioned | 2921.853 | 0.1520 | 0.0618 | 0.0170 | 1.0341 | 1.0266 | 24.12 |
| NodeTypeConditioned | 2906.581 | 0.1519 | 0.0618 | 0.0166 | 1.0139 | 1.0122 | 24.12 |
| HybridConditioned | 2912.853 | 0.1519 | 0.0617 | 0.0168 | 1.0308 | 1.0291 | 24.12 |

## 6. Robustness & Fallback Verification

- **Unknown node_type (`quantum_router`)**: selected `temporal_regime:maintenance_window` (reason: `unsupported_node_type:quantum_router`)
- **Missing metadata (`None`)**: selected `global:global` (reason: `global_fallback:None|None`)
- **Sparse `database` node_type**: selected `global:global` (reason: `unsupported_node_type:database`)
- **Maintenance-to-Peak transition score delta**: `0.030200`
- **Malformed/NaN/Inf input handling**: finite score = `True`
