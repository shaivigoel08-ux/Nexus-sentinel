# NEXUS SENTINEL — Phase 7 Research Validation

## 1. Synthetic Telemetry & Ground-Truth Separation
- `test_phase76_telemetry_dataset_seed_reproducibility_and_no_leakage`: Verified `generate_dataset(index, DatasetConfig(seed=1337, ...))` reproduces identical `event_uid` and `synthetic_label` sequences, and `verify_no_ml_leakage()` confirms `FEATURE_NAMES` is disjoint from `GROUND_TRUTH_TELEMETRY_FIELDS`.

## 2. Calibration & Epistemic Boundaries
- `Phase5MLAdapter` fits `NodeTypeConditionedDetector` strictly on `train_normal` of `DS-P44-DEV-4600`, `PlattCalibrator` on `calibration`, and `EmpiricalRiskBandMapper` on `calibration_normal`.
- Both backend (`PROBABILITY_EPISTEMIC_NOTE`) and frontend (`MLExplainabilityPage`) explicitly state that calibrated probabilities are conditional on the synthetic benchmark distribution, not real-world compromise probabilities.
