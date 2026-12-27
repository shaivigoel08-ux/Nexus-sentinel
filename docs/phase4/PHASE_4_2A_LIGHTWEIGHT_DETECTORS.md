# NEXUS SENTINEL — Phase 4.2A: Lightweight Candidate Detectors

**Scope**: Implementation of `RobustMADDetector` and `RegularizedMahalanobisDetector` in `backend/app/ml/baselines.py` conforming to `BaseAnomalyDetector` and `DetectionResult`. No runtime replacement, no model retraining, and no comparative claims prior to Phase 4.2B benchmarking.

---

## 1. RobustMADDetector

- **Mathematical Approach**:
  - Fits per-feature median $m_j$ and Median Absolute Deviation $\text{MAD}_j = \text{median}(|x_{i,j} - m_j|)$ over the 8 observable `FEATURE_NAMES`.
  - Computes modified Z-score: $z_j = 0.6745 \cdot (x_j - m_j) / \max(\text{MAD}_j, \text{mad\_floor})$, clipped to $[-50, 50]$.
  - Aggregates across features using `"max"` (default $\max_j |z_j|$), `"rms"`, or `"mean"`.
- **Score Normalization & Thresholds**:
  - Maps raw aggregated score $r$ to $[0, 1]$ via $\sigma((r - z_{\text{center}}) / s)$ (`z_scale_center=3.5`, `sigmoid_scale=1.0`).
  - Compares against configurable `threshold` (defaults to `settings.detection_threshold = 0.35`).
- **Numerical Safeguards**:
  - `mad_floor = 1e-6` prevents division by zero on constant or zero-MAD features.
  - Sigmoid exponent clipped to $[-30, 30]$; default `min_samples` is `10` (the constructor permits configuring a lower minimum down to `2`), and `fit()` rejects datasets below the configured `min_samples` or with missing/non-finite features via `features_to_matrix(..., fill_missing=False)`.
- **Feature Contributions**: Exact per-feature `modified_z`, `abs_z_score`, and direction, ranked by `abs_z_score`.

---

## 2. RegularizedMahalanobisDetector

- **Mathematical Approach**:
  - Standardizes features using training mean $\mu_j$ and $\max(\sigma_j, \text{std\_floor})$ (`std_floor = 1e-6`).
  - Estimates sample covariance $\Sigma$ on standardized features, symmetrizes $\frac{1}{2}(\Sigma + \Sigma^\top)$, and adds diagonal ridge regularization $\Sigma_{\text{reg}} = \Sigma + \lambda I$ (`regularization = 1e-4`).
  - Computes lower Cholesky factor $L$ (`scipy.linalg.cholesky`) and squared Mahalanobis distance $d^2 = \|L^{-1} z\|_2^2$ via triangular solve (`scipy.linalg.solve_triangular`).
- **Score Normalization & Thresholds**:
  - Maps $d^2 \ge 0$ to $[0, 1]$ via the $\chi^2_8$ cumulative distribution function (`scipy.stats.chi2.cdf(d2, df=8)`), defaulting to `threshold = 0.35`.
- **Feature Contribution Limitations**:
  - Computes precision-weighted components $c_j = z_j \cdot (\Sigma_{\text{reg}}^{-1} z)_j$ (which sum to $d^2$). Because features are correlated, this is an **approximate decomposition**, not a causal attribution.
- **Numerical Safeguards**:
  - Diagonal ridge $\lambda I$ guarantees positive-definiteness and numerical stability even for collinear, constant, or small-sample training matrices, though it does not guarantee statistically reliable covariance estimates from insufficient training data.
  - Default `min_samples` is `10` (the constructor permits configuring a lower minimum down to `2`), and `fit()` rejects datasets below the configured `min_samples`.

---

## 3. Resource & Memory Characteristics

- **Memory Footprint**: Each detector stores only small NumPy vectors/matrices (`8`-element vectors and an `8x8` Cholesky factor, `< 10 KB` in memory) with zero tree ensembles or sample-retention buffers.
- **Compute Cost**: $O(8)$ operations per event for `RobustMADDetector` and $O(8^2)$ triangular solve per event for `RegularizedMahalanobisDetector`, well suited for Render's 512 MB RAM single-worker environment.

---

## 4. Threshold & Calibration Policy

- **Interface Compatibility Default (`0.35`)**: Both detectors default to `settings.detection_threshold = 0.35` solely for interface compatibility with `IsolationForestDetector v1.0.0` and `DetectionResult`. This value is **not** necessarily an appropriate operating threshold for `RobustMADDetector` or `RegularizedMahalanobisDetector`.
- **Chi-Square CDF Assumption**: The $\chi^2_8$ CDF transform in `RegularizedMahalanobisDetector` is a ranking and normalization assumption grounded in multivariate normality, **not** a calibrated probability of compromise.
- **Phase 4.2B Validation-Only Threshold Selection**: Operating thresholds for each candidate detector must be selected on a dedicated **validation** dataset in Phase 4.2B (e.g., targeting a configured FPR); **no** threshold selection may use the final held-out test dataset.

---

## 5. Known Limitations

- Both detectors are **global** (not node-type or role-conditioned; deferred to Phase 4.3) and **stateless** across time (no temporal/diurnal awareness).
- Comparative performance against `IsolationForestDetector v1.0.0` is deferred to Phase 4.2B; no superiority is claimed prior to benchmarking.
