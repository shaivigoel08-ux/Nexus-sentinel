# NEXUS SENTINEL — PHASE 8 RESEARCH EVALUATION

## 1. Model & Dataset Provenance
- **Operational Adapter**: `Phase5MLAdapter` (`NodeTypeConditioned-Mahalanobis` + `PlattCalibrator`, trained on `DS-P44-DEV-4600`, `seed=4600`, `is_fallback=False`).
- **Frozen Phase 4 Artifacts**: Preserved unmodified under `backend/app/ml/artifacts/`.

## 2. Leakage Prevention (`test_phase8_research.py`, `2/2` passed)
- `TelemetryMappingService.build_inference_features()` passes only the `8` `FEATURE_NAMES` and runs `assert_no_ground_truth_leakage()` plus explicit `FORBIDDEN_INFERENCE_FIELDS` checks.
- `compute_post_inference_metrics()` computes TP/FP/TN/FN, precision, recall, F1, FPR, ROC-AUC, and PR-AUC strictly **after** inference using `TelemetryEvent.synthetic_label`.

## 3. Limitations
- Evaluation metrics come from synthetic topology-aware generators and cannot be extrapolated to real-world enterprise SOC efficacy without production telemetry validation.
