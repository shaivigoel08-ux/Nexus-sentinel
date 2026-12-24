# ML Evaluation — Synthetic Anomaly Detection

Generated: 2026-12-24T09:50:59.981020+00:00

## Dataset

Held-out reproducible synthetic telemetry (seed 42+1); normal baseline + 5 anomaly categories

## Model

- Algorithm: IsolationForest + StandardScaler
- Version: `1.0.0`
- Training samples (normal baseline only): 2400
- Seed: 42, estimators: 250
- Decision threshold: 0.35
- Anomaly score: Bounded monotonic transform sigmoid((raw_iso_score - baseline_median - 3*baseline_std)/baseline_std) of Isolation Forest -score_samples; a deviation index in [0, 1], not a probability.
- Confidence: Threshold-margin confidence = 0.5 + 0.5*tanh((anomaly_score - threshold)/0.25), clamped to [0.05, 0.99]. Measures separation from the decision boundary; it is not a calibrated probability of compromise.

## Held-out Evaluation Metrics

- Precision: **0.9631**
- Recall: **1.0000**
- F1-score: **0.9812**
- False-positive rate: **0.0383**
- Mean anomaly score (normal): 0.0889
- Mean anomaly score (anomalous): 0.8071

### Confusion Matrix

| | Predicted Normal | Predicted Anomaly |
|---|---:|---:|
| Actual Normal | 577 | 23 |
| Actual Anomaly | 0 | 600 |

### Detection by Synthetic Category

| Category | Samples | Detected | Recall | Mean Score |
|---|---:|---:|---:|---:|
| unusual_traffic_volume | 120 | 120 | 1.0000 | 0.6675 |
| suspicious_auth_activity | 120 | 120 | 1.0000 | 0.9163 |
| unexpected_connection_frequency | 120 | 120 | 1.0000 | 0.8662 |
| abnormal_resource_utilization | 120 | 120 | 1.0000 | 0.8339 |
| abnormal_packet_loss | 120 | 120 | 1.0000 | 0.7517 |

## Limitations and False Positives

- Synthetic data only; results do not prove effectiveness on real production networks.
- False positives can occur during legitimate load spikes, maintenance windows, or role changes.
- An anomaly score measures deviation from the synthetic baseline, not confirmed malicious intent.
- Threshold-margin confidence is not a calibrated probability.

Reproduce with: `cd backend && python -m app.ml.evaluation`
