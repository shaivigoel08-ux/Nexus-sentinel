# NEXUS SENTINEL — Phase 7 ML Reproducibility

## 1. Deterministic Evaluation (`test_phase76_ml_adapter_determinism_and_fault_fallback`)
- Repeated evaluations of identical observable features, `node_type="endpoint"`, and `timestamp_utc="2026-02-02T03:00:00Z"` via `Phase5MLAdapter(seed=4600)` produced bit-identical `anomaly_score`, `calibrated_probability`, `risk_band`, and `signed_contributions`.
- Conditioning fallback (`conditioning_fallback_used=True`) is tracked separately from legacy model fallback (`is_fallback=True`).
