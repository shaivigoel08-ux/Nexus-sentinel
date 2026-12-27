"""Stage 4.4B: Model-aware feature attribution, conditional perturbation, stability & faithfulness.

Supports:
- Mahalanobis-family detectors (GlobalMahalanobis, NodeTypeConditionedDetector,
  HybridConditionedDetector): exact signed precision-weighted decomposition
  c_i = z_i * (Theta @ z)_i and conditional residual attribution
  z_{i|-i} = (Theta @ z)_i / sqrt(Theta_{ii}).
- Frozen IsolationForest-v1.0.0: on-demand correlation-aware Ridge conditional
  perturbation (fitted strictly on train_normal) and median-replacement comparison.

All explanations distinguish statistical association/ablation from causal root cause.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any, Literal, Mapping, Sequence

import numpy as np
from scipy import linalg, stats
from sklearn.linear_model import Ridge

from app.ml.baselines import RegularizedMahalanobisDetector
from app.ml.conditioned import _BaseConditionedDetector
from app.ml.features import (
    FEATURE_BOUNDS,
    FEATURE_LABELS,
    FEATURE_NAMES,
    FeatureValidationError,
    features_to_matrix,
    validate_features,
)

NON_CAUSALITY_DISCLAIMER = (
    "Statistical attribution and perturbation sensitivity reflect model behavior on "
    "observable telemetry features; they do NOT establish causal root cause or confirm compromise."
)


@dataclass(frozen=True)
class StructuredExplanation:
    """Uniform structured explanation contract across all approved detectors."""

    model_name: str
    model_version: str
    baseline_profile: str
    anomaly_score: float
    threshold: float
    is_anomaly: bool
    feature_names: list[str]
    signed_contributions: dict[str, float]
    marginal_z_scores: dict[str, float]
    conditional_residuals: dict[str, float]
    direct_anomaly_drivers: list[str]
    correlated_comovers: list[str]
    top_features: list[dict[str, Any]]
    explanation_method: str
    non_causality_disclaimer: str
    limitations: list[str]
    reconstruction_check: dict[str, float] | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _safe_validate(features: Mapping[str, Any]) -> dict[str, float]:
    try:
        return validate_features(features)
    except FeatureValidationError:
        return validate_features(features, fill_missing=True)


def _classify_feature_roles(
    marginal_z: np.ndarray,
    cond_res: np.ndarray,
    *,
    driver_threshold: float = 2.0,
    comover_cond_ceiling: float = 1.5,
) -> tuple[list[str], list[str], list[str]]:
    """Separate direct conditional drivers from correlated co-moving features."""
    drivers: list[str] = []
    comovers: list[str] = []
    roles: list[str] = []
    for idx, name in enumerate(FEATURE_NAMES):
        mz = abs(float(marginal_z[idx]))
        cz = abs(float(cond_res[idx]))
        if cz >= driver_threshold:
            drivers.append(name)
            roles.append("direct_driver")
        elif mz >= driver_threshold and cz < comover_cond_ceiling:
            comovers.append(name)
            roles.append("correlated_comover")
        else:
            roles.append("baseline_consistent")
    return drivers, comovers, roles


class MahalanobisExplainer:
    """Exact precision-weighted and conditional-residual explainer for Mahalanobis detectors."""

    def explain(
        self,
        detector: RegularizedMahalanobisDetector | _BaseConditionedDetector,
        features: Mapping[str, Any],
        *,
        node_type: str | None = None,
        timestamp_utc: datetime | str | None = None,
        threshold: float | None = None,
    ) -> StructuredExplanation:
        validated = _safe_validate(features)

        if isinstance(detector, _BaseConditionedDetector):
            ctx = detector.resolve_context(node_type=node_type, timestamp_utc=timestamp_utc)
            norm_type = detector._normalize_node_type(node_type)
            regime = detector.regime_classifier.classify(timestamp_utc)
            profile, _, _ = detector._select_profile(node_type=norm_type, regime=regime)
            assert profile.detector is not None
            mahal = profile.detector
            baseline_profile = f"{ctx['selected_scope']}:{ctx['selected_key']}"
            res = detector.evaluate_with_context(
                validated,
                node_type=node_type,
                timestamp_utc=timestamp_utc,
                threshold=threshold,
            )
            model_name = detector.model_name
            model_version = detector.model_version
        elif isinstance(detector, RegularizedMahalanobisDetector):
            mahal = detector
            baseline_profile = "global:global"
            res = detector.evaluate(validated, threshold=threshold)
            model_name = detector.MODEL_NAME
            model_version = detector.MODEL_VERSION
        else:
            raise TypeError("MahalanobisExplainer requires RegularizedMahalanobisDetector or _BaseConditionedDetector.")

        z = mahal._standardized(validated)
        theta_z = linalg.cho_solve((mahal._cholesky_lower, True), z)
        d = len(FEATURE_NAMES)
        theta = linalg.cho_solve((mahal._cholesky_lower, True), np.eye(d, dtype=float))
        diag_theta = np.maximum(np.diag(theta), 1e-12)

        signed_contrib = z * theta_z
        cond_res = theta_z / np.sqrt(diag_theta)
        d2 = float(np.dot(z, theta_z))
        sum_c = float(np.sum(signed_contrib))

        drivers, comovers, roles = _classify_feature_roles(z, cond_res)

        ranked_items = []
        for idx, name in enumerate(FEATURE_NAMES):
            ranked_items.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(float(validated[name]), 4),
                    "marginal_z": round(float(z[idx]), 4),
                    "signed_contribution": round(float(signed_contrib[idx]), 6),
                    "conditional_residual": round(float(cond_res[idx]), 4),
                    "role": roles[idx],
                }
            )
        ranked_items.sort(key=lambda item: abs(item["conditional_residual"]), reverse=True)

        return StructuredExplanation(
            model_name=model_name,
            model_version=model_version,
            baseline_profile=baseline_profile,
            anomaly_score=float(res.anomaly_score),
            threshold=float(res.threshold),
            is_anomaly=bool(res.is_anomaly),
            feature_names=list(FEATURE_NAMES),
            signed_contributions={name: round(float(signed_contrib[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
            marginal_z_scores={name: round(float(z[i]), 4) for i, name in enumerate(FEATURE_NAMES)},
            conditional_residuals={name: round(float(cond_res[i]), 4) for i, name in enumerate(FEATURE_NAMES)},
            direct_anomaly_drivers=drivers,
            correlated_comovers=comovers,
            top_features=ranked_items[:4],
            explanation_method="precision_weighted_and_conditional_residual",
            non_causality_disclaimer=NON_CAUSALITY_DISCLAIMER,
            limitations=[
                "Conditional residuals assume a linear Gaussian precision structure under ridge regularization.",
                "Signed precision-weighted contributions sum to d^2 and may include negative cancellation terms.",
            ],
            reconstruction_check={
                "sum_signed_contributions": round(sum_c, 8),
                "squared_mahalanobis_d2": round(d2, 8),
                "abs_error": round(abs(sum_c - d2), 10),
            },
        )


class IsolationForestPerturbationExplainer:
    """On-demand correlation-aware Ridge conditional perturbation explainer for frozen IsolationForest."""

    def __init__(self, *, ridge_alpha: float = 1.0, min_samples: int = 25) -> None:
        if ridge_alpha <= 0.0:
            raise ValueError("ridge_alpha must be > 0.")
        self.ridge_alpha = ridge_alpha
        self.min_samples = min_samples
        self.means: np.ndarray = np.zeros(len(FEATURE_NAMES), dtype=float)
        self.stds: np.ndarray = np.ones(len(FEATURE_NAMES), dtype=float)
        self.medians: np.ndarray = np.zeros(len(FEATURE_NAMES), dtype=float)
        self._regressors: list[Ridge] = []
        self._residual_stds: np.ndarray = np.ones(len(FEATURE_NAMES), dtype=float)
        self._r2_scores: list[float] = []
        self._fitted = False

    def fit(self, train_normal_rows: Sequence[Mapping[str, Any]]) -> "IsolationForestPerturbationExplainer":
        """Fit conditional Ridge predictors strictly on normal training observations."""
        matrix = features_to_matrix(list(train_normal_rows), fill_missing=False)
        if matrix.shape[0] < self.min_samples:
            raise ValueError(f"At least {self.min_samples} normal training samples are required.")

        self.means = np.mean(matrix, axis=0)
        self.stds = np.maximum(np.std(matrix, axis=0, ddof=1), 1e-6)
        self.medians = np.median(matrix, axis=0)
        scaled = (matrix - self.means) / self.stds

        d = len(FEATURE_NAMES)
        self._regressors = []
        res_stds: list[float] = []
        r2s: list[float] = []
        for idx in range(d):
            other_cols = [j for j in range(d) if j != idx]
            X_other = scaled[:, other_cols]
            y_target = scaled[:, idx]
            reg = Ridge(alpha=self.ridge_alpha)
            reg.fit(X_other, y_target)
            pred_scaled = reg.predict(X_other)
            resid_std = float(max(np.std(y_target - pred_scaled, ddof=1), 1e-3))
            ss_tot = float(np.sum((y_target - np.mean(y_target)) ** 2))
            ss_res = float(np.sum((y_target - pred_scaled) ** 2))
            r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-12 else 0.0
            self._regressors.append(reg)
            res_stds.append(resid_std)
            r2s.append(round(float(r2), 4))

        self._residual_stds = np.asarray(res_stds, dtype=float)
        self._r2_scores = r2s
        self._fitted = True
        return self

    def predict_conditional_feature(self, validated: Mapping[str, float], target_idx: int) -> float:
        """Predict feature target_idx conditionally from the other 7 features, bounded to FEATURE_BOUNDS."""
        if not self._fitted:
            raise RuntimeError("IsolationForestPerturbationExplainer must be fitted before prediction.")
        d = len(FEATURE_NAMES)
        vec = np.array([validated[name] for name in FEATURE_NAMES], dtype=float)
        scaled = (vec - self.means) / self.stds
        other_cols = [j for j in range(d) if j != target_idx]
        pred_scaled = float(self._regressors[target_idx].predict(scaled[other_cols].reshape(1, -1))[0])
        pred_raw = pred_scaled * self.stds[target_idx] + self.means[target_idx]
        lo, hi = FEATURE_BOUNDS[FEATURE_NAMES[target_idx]]
        return float(np.clip(pred_raw, lo, hi))

    def explain(
        self,
        detector: Any,
        features: Mapping[str, Any],
        *,
        mode: Literal["conditional", "median"] = "conditional",
        threshold: float | None = None,
    ) -> StructuredExplanation:
        if not self._fitted:
            raise RuntimeError("IsolationForestPerturbationExplainer must be fitted before explain().")
        if mode not in ("conditional", "median"):
            raise ValueError(f"Unsupported perturbation mode: {mode}")

        validated = _safe_validate(features)
        base_res = detector.evaluate(validated, threshold=threshold)
        base_score = float(base_res.anomaly_score)
        vec = np.array([validated[name] for name in FEATURE_NAMES], dtype=float)
        marginal_z = (vec - self.means) / self.stds

        d = len(FEATURE_NAMES)
        signed_contribs = np.zeros(d, dtype=float)
        cond_res = np.zeros(d, dtype=float)
        pert_matrix = np.zeros((d, d), dtype=float)
        for idx, name in enumerate(FEATURE_NAMES):
            cond_val = self.predict_conditional_feature(validated, idx)
            cond_res[idx] = ((validated[name] - cond_val) / self.stds[idx]) / self._residual_stds[idx]
            replacement = cond_val if mode == "conditional" else float(self.medians[idx])
            row_vec = vec.copy()
            row_vec[idx] = replacement
            pert_matrix[idx] = row_vec

        if (
            hasattr(detector, "scaler")
            and hasattr(detector, "model")
            and hasattr(detector, "baseline_median")
            and hasattr(detector, "baseline_std")
        ):
            scaled_batch = detector.scaler.transform(pert_matrix)
            raw_batch = -detector.model.score_samples(scaled_batch)
            z_batch = (raw_batch - detector.baseline_median - 3.0 * detector.baseline_std) / detector.baseline_std
            pert_scores = np.clip(1.0 / (1.0 + np.exp(-np.clip(z_batch, -30.0, 30.0))), 0.0, 1.0)
        else:
            pert_scores = np.array(
                [
                    float(detector.anomaly_score({name: float(pert_matrix[idx, j]) for j, name in enumerate(FEATURE_NAMES)}))
                    for idx in range(d)
                ],
                dtype=float,
            )

        # Positive delta => replacing feature i lowered the anomaly score
        signed_contribs = base_score - pert_scores

        # Derive direct drivers strictly from perturbation score deltas (never conflated with Ridge residuals)
        drivers = [
            FEATURE_NAMES[idx]
            for idx in np.argsort(-np.abs(signed_contribs))
            if signed_contribs[idx] >= 0.01
        ]
        _, comovers, _ = _classify_feature_roles(marginal_z, cond_res)
        roles = []
        for idx in range(d):
            if signed_contribs[idx] >= 0.01:
                roles.append("perturbation_driver")
            elif signed_contribs[idx] <= -0.01:
                roles.append("perturbation_suppressor")
            else:
                roles.append("baseline_consistent")

        ranked_items = []
        for idx, name in enumerate(FEATURE_NAMES):
            ranked_items.append(
                {
                    "feature": name,
                    "label": FEATURE_LABELS[name],
                    "value": round(float(validated[name]), 4),
                    "marginal_z": round(float(marginal_z[idx]), 4),
                    "signed_contribution": round(float(signed_contribs[idx]), 6),
                    "conditional_residual": round(float(cond_res[idx]), 4),
                    "role": roles[idx],
                }
            )
        ranked_items.sort(key=lambda item: abs(item["signed_contribution"]), reverse=True)

        method = (
            "conditional_ridge_perturbation_approximation"
            if mode == "conditional"
            else "median_perturbation_approximation"
        )
        limitations = [
            "Perturbation attribution is an on-demand approximation, not an exact tree-path or Shapley decomposition.",
            "Conditional Ridge predictors assume linear relationships; low-R2 features have higher conditional uncertainty.",
        ]
        if mode == "median":
            limitations.append("Naive median replacement can create unrealistic off-manifold feature combinations.")

        return StructuredExplanation(
            model_name=str(base_res.model_name),
            model_version=str(base_res.model_version),
            baseline_profile="train_normal:global_ridge_conditional" if mode == "conditional" else "train_normal:global_median",
            anomaly_score=base_score,
            threshold=float(base_res.threshold),
            is_anomaly=bool(base_res.is_anomaly),
            feature_names=list(FEATURE_NAMES),
            signed_contributions={name: round(float(signed_contribs[i]), 6) for i, name in enumerate(FEATURE_NAMES)},
            marginal_z_scores={name: round(float(marginal_z[i]), 4) for i, name in enumerate(FEATURE_NAMES)},
            conditional_residuals={name: round(float(cond_res[i]), 4) for i, name in enumerate(FEATURE_NAMES)},
            direct_anomaly_drivers=drivers,
            correlated_comovers=comovers,
            top_features=ranked_items[:4],
            explanation_method=method,
            non_causality_disclaimer=NON_CAUSALITY_DISCLAIMER,
            limitations=limitations,
            reconstruction_check=None,
        )


def _attribution_vector(exp: StructuredExplanation) -> np.ndarray:
    return np.array([exp.signed_contributions[name] for name in FEATURE_NAMES], dtype=float)


def _top_k_features(exp: StructuredExplanation, k: int = 3) -> set[str]:
    ranked = sorted(FEATURE_NAMES, key=lambda n: abs(exp.signed_contributions[n]), reverse=True)
    return set(ranked[:k])


def evaluate_explanation_stability(
    explain_fn: Any,
    observations: Sequence[Mapping[str, Any]],
    *,
    train_stds: Mapping[str, float] | np.ndarray,
    perturbation_levels: tuple[float, ...] = (0.02, 0.05),
    n_perturbations: int = 10,
    seed: int = 44,
) -> dict[str, Any]:
    """Measure Top-3 Jaccard, Spearman rho, cosine drift, and L1 drift under bounded jitter."""
    if isinstance(train_stds, Mapping):
        std_vec = np.array([float(train_stds[n]) for n in FEATURE_NAMES], dtype=float)
    else:
        std_vec = np.asarray(train_stds, dtype=float)
    rng = np.random.default_rng(seed)

    results_by_level: dict[str, Any] = {}
    for eps in perturbation_levels:
        jaccards: list[float] = []
        spearmans: list[float] = []
        cos_drifts: list[float] = []
        l1_drifts: list[float] = []

        for obs in observations:
            base_exp = explain_fn(obs)
            base_vec = _attribution_vector(base_exp)
            base_abs = np.abs(base_vec)
            base_top3 = _top_k_features(base_exp, 3)
            base_norm = float(np.linalg.norm(base_vec))
            base_l1 = float(np.sum(base_abs))

            for _ in range(n_perturbations):
                pert = dict(obs["features"] if "features" in obs else obs)
                for idx, name in enumerate(FEATURE_NAMES):
                    delta = float(rng.uniform(-eps, eps) * max(std_vec[idx], 1e-6))
                    lo, hi = FEATURE_BOUNDS[name]
                    pert[name] = float(np.clip(float(pert[name]) + delta, lo, hi))
                pert_obs = {**obs, "features": pert} if "features" in obs else pert
                pert_exp = explain_fn(pert_obs)
                pert_vec = _attribution_vector(pert_exp)
                pert_abs = np.abs(pert_vec)
                pert_top3 = _top_k_features(pert_exp, 3)

                union = base_top3 | pert_top3
                jaccards.append(len(base_top3 & pert_top3) / len(union) if union else 1.0)

                if np.std(base_abs) > 1e-12 and np.std(pert_abs) > 1e-12:
                    rho, _ = stats.spearmanr(base_abs, pert_abs)
                    if np.isfinite(rho):
                        spearmans.append(float(rho))
                elif np.allclose(base_abs, pert_abs):
                    spearmans.append(1.0)

                pert_norm = float(np.linalg.norm(pert_vec))
                if base_norm > 1e-12 and pert_norm > 1e-12:
                    cos_sim = float(np.dot(base_vec, pert_vec) / (base_norm * pert_norm))
                    cos_drifts.append(max(0.0, 1.0 - cos_sim))
                else:
                    cos_drifts.append(0.0)

                l1_drifts.append(float(np.sum(np.abs(base_vec - pert_vec))) / max(base_l1, 1e-12))

        results_by_level[f"eps_{int(eps * 100)}pct"] = {
            "sample_count": len(observations),
            "total_perturbations": len(observations) * n_perturbations,
            "top3_jaccard_mean": round(float(np.mean(jaccards)), 4) if jaccards else None,
            "spearman_rho_mean": round(float(np.mean(spearmans)), 4) if spearmans else None,
            "cosine_drift_mean": round(float(np.mean(cos_drifts)), 4) if cos_drifts else None,
            "l1_drift_mean": round(float(np.mean(l1_drifts)), 4) if l1_drifts else None,
        }
    return results_by_level


def evaluate_explanation_faithfulness(
    explain_fn: Any,
    score_fn: Any,
    observations: Sequence[Mapping[str, Any]],
    *,
    baseline_values: Mapping[str, float],
    n_random_draws: int = 5,
    seed: int = 44,
) -> dict[str, Any]:
    """Compare score drop when ablating Top-1, Top-3, vs multiple Random-1 / Random-3 selections."""
    rng = np.random.default_rng(seed)
    top1_drops: list[float] = []
    top3_drops: list[float] = []
    rand1_drops: list[float] = []
    rand3_drops: list[float] = []

    for obs in observations:
        exp = explain_fn(obs)
        base_score = float(exp.anomaly_score)
        feats = dict(obs["features"] if "features" in obs else obs)
        ranked = sorted(FEATURE_NAMES, key=lambda n: abs(exp.signed_contributions[n]), reverse=True)

        def _ablate(names: Sequence[str]) -> float:
            mod = dict(feats)
            for n in names:
                lo, hi = FEATURE_BOUNDS[n]
                mod[n] = float(np.clip(float(baseline_values[n]), lo, hi))
            mod_obs = {**obs, "features": mod} if "features" in obs else mod
            return base_score - float(score_fn(mod_obs))

        top1_drops.append(_ablate(ranked[:1]))
        top3_drops.append(_ablate(ranked[:3]))
        r1_draws: list[float] = []
        r3_draws: list[float] = []
        for _ in range(max(1, n_random_draws)):
            rand_perm = list(rng.permutation(FEATURE_NAMES))
            r1_draws.append(_ablate(rand_perm[:1]))
            r3_draws.append(_ablate(rand_perm[:3]))
        rand1_drops.append(float(np.mean(r1_draws)))
        rand3_drops.append(float(np.mean(r3_draws)))

    return {
        "sample_count": len(observations),
        "n_random_draws": max(1, n_random_draws),
        "top1_score_drop_mean": round(float(np.mean(top1_drops)), 6) if top1_drops else None,
        "top1_score_drop_std": round(float(np.std(top1_drops)), 6) if top1_drops else None,
        "rand1_score_drop_mean": round(float(np.mean(rand1_drops)), 6) if rand1_drops else None,
        "rand1_score_drop_std": round(float(np.std(rand1_drops)), 6) if rand1_drops else None,
        "top3_score_drop_mean": round(float(np.mean(top3_drops)), 6) if top3_drops else None,
        "top3_score_drop_std": round(float(np.std(top3_drops)), 6) if top3_drops else None,
        "rand3_score_drop_mean": round(float(np.mean(rand3_drops)), 6) if rand3_drops else None,
        "rand3_score_drop_std": round(float(np.std(rand3_drops)), 6) if rand3_drops else None,
        "ablation_note": "Measures feature ablation sensitivity against baseline values, not causal intervention.",
    }
