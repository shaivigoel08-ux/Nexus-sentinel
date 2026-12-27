# NEXUS SENTINEL — Phase 7 Reliability Report

## 1. Fault Injection & Graceful Degradation
- **ML Runtime Failure** (`test_phase76_ml_adapter_determinism_and_fault_fallback`): Injected `RuntimeError` into `NodeTypeConditionedDetector.evaluate_with_context()`; `Phase5MLAdapter` fell back deterministically to `IsolationForest-SyntheticBaseline` (`is_fallback=True`, `calibrated_probability=None`, `risk_band="UNKNOWN"`, `adapter_bundle_version=None`, `training_seed=None`).
- **Missing/Non-Finite Features**: `Phase5MLAdapter` flags `feature_validation_fallback=True` and lists `missing_features` in `Phase5MLAssessment`, `explanation.limitations`, incident evidence, and `Phase5Assessment.missing_evidence_json`.
- **Frontend API Timeout & Unavailability**: `api.ts` enforces a 15s `AbortController` timeout (`408`) and catches network failures as `ApiError(0, "Backend unavailable...")` without crashing React trees.
- **Malformed Reachability Response**: `parseReachabilityResult()` rejects invalid shapes with controlled UI error messages.
