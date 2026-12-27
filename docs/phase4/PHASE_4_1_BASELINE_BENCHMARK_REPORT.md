# NEXUS SENTINEL - Phase 4.1 Baseline Benchmark Report

**Dataset UID**: `DS-BENCH-4242` | **Seed**: `4242` | **Model**: `IsolationForest-SyntheticBaseline` v`1.0.0`

## 1. Overall Classification Metrics (Threshold = 0.35)

- **Total Records**: 785 (500 normal and 285 anomalous, approximately 36.3% anomaly prevalence)
- **Accuracy**: 0.7019 | **Precision**: 0.5578 | **Recall**: 0.8632 | **F1**: 0.6777
- **FPR**: 0.39 | **FNR**: 0.1368
- **ROC-AUC**: 0.8141 | **PR-AUC**: 0.6664 (available)
- **Confusion Matrix**: TP=246, FP=195, FN=39, TN=305

## 2. Recall by Anomaly Category

| Category | Samples | Detected | Missed | Recall | Mean Score |
|---|---:|---:|---:|---:|---:|
| behavioural | 60 | 57 | 3 | 0.9500 | 0.7687 |
| campaign | 45 | 43 | 2 | 0.9556 | 0.7766 |
| statistical | 60 | 52 | 8 | 0.8667 | 0.5862 |
| temporal | 60 | 41 | 19 | 0.6833 | 0.6043 |
| topology_policy | 60 | 53 | 7 | 0.8833 | 0.7056 |

## 3. Node-Type Performance

| Node Type | Total | Normal Support | FP | FPR | Anomalous Support | Recall |
|---|---:|---:|---:|---:|---:|---:|
| cloud | 89 | 62 | 26 | 0.4194 | 27 | 0.9630 |
| database | 48 | 0 | 0 | unavailable | 48 | 0.9792 |
| endpoint | 402 | 272 | 92 | 0.3382 | 130 | 0.7538 |
| gateway | 44 | 24 | 13 | 0.5417 | 20 | 1.0000 |
| server | 202 | 142 | 64 | 0.4507 | 60 | 0.9167 |

## 4. Temporal / Maintenance Regime FPR (UTC)

All temporal regimes use UTC (`maintenance_window`: `02:00-04:59 UTC` inclusive via `active_maintenance_window()`; `peak_business_hours`: weekdays `08:00-18:00 UTC`; `off_hours`: remaining UTC hours).

| Regime | Total | Normal Support | FP | FPR | Status |
|---|---:|---:|---:|---:|---|
| maintenance_window | 93 | 63 | 37 | 0.5873 | available |
| peak_business_hours | 312 | 231 | 84 | 0.3636 | available |
| off_hours | 380 | 206 | 74 | 0.3592 | available |

### Normal-Event Temporal Coverage (UTC)

- **Intended Window**: `2026-01-05T00:00:00+00:00` to `2026-01-06T00:00:00+00:00` (24.0h)
- **Actual First Normal Timestamp**: `2026-01-05T00:00:44.217727+00:00`
- **Actual Last Normal Timestamp**: `2026-01-05T23:25:33.949118+00:00`
- **Actual Normal Span**: `23.41 hours`
- **Normal Counts by UTC Hour**: 00h:21, 01h:21, 02h:21, 03h:21, 04h:21, 05h:21, 06h:21, 07h:21, 08h:21, 09h:21, 10h:21, 11h:21, 12h:21, 13h:21, 14h:21, 15h:21, 16h:21, 17h:21, 18h:21, 19h:21, 20h:20, 21h:20, 22h:20, 23h:20

## 5. Campaign Detection & Latency

- **Campaign Detection Rate** (fraction of campaigns with >= 1 flagged event): 1.0 (4/4)
- **Mean Events to First Detection**: 1.25
- **Mean Seconds to First Detection**: 7.25
- **Latency Definition**: Offline first-flagged-event latency (not real-time alert latency): 1-indexed event offset and elapsed seconds from the campaign's earliest timestamp to its first flagged event (is_anomaly=True). Measures individual event flagging only, not coordinated attack recognition.

### Campaign Stage Recall

| Stage | Samples | Detected | Recall | Mean Score |
|---|---:|---:|---:|---:|
| cleanup | 3 | 3 | 1.0000 | 0.7842 |
| credential_access | 10 | 10 | 1.0000 | 0.8246 |
| exfiltration | 8 | 8 | 1.0000 | 0.8612 |
| lateral_movement | 9 | 9 | 1.0000 | 0.9000 |
| privilege_escalation | 5 | 5 | 1.0000 | 0.7430 |
| reconnaissance | 10 | 8 | 0.8000 | 0.5643 |

## 6. Threshold Sweep

| Threshold | Precision | Recall | F1 | FPR |
|---:|---:|---:|---:|---:|
| 0.20 | 0.4758 | 0.9298 | 0.6295 | 0.5840 |
| 0.35 | 0.5578 | 0.8632 | 0.6777 | 0.3900 |
| 0.50 | 0.6110 | 0.7439 | 0.6709 | 0.2700 |
| 0.65 | 0.7148 | 0.6596 | 0.6861 | 0.1500 |
| 0.80 | 0.7516 | 0.4246 | 0.5426 | 0.0800 |

## 7. Error Analysis & Limitations

- **False-Positive Lead Features**: {'connection_frequency': 47, 'cpu_utilization': 39, 'memory_utilization': 32, 'failed_connections': 26, 'auth_failures': 24, 'traffic_bytes': 13, 'packet_loss_pct': 13, 'bytes_out_ratio': 1}
- **Limitation**: This benchmark is synthetic and its precision and PR-AUC are not estimates of real-world operational performance. `IsolationForestDetector v1.0.0` was trained on Phase 1 stationary Gaussian data (`ml/dataset.py`), not Phase 3 telemetry.
- **Reproduce**: `cd backend && python -m app.ml.benchmark`
