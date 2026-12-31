"""Phase 4.3 tests: node-aware and temporal-conditioned anomaly detection."""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.ml.conditioned import (
    ConditionedObservation,
    GlobalConditionedDetector,
    HybridConditionedDetector,
    NodeTypeConditionedDetector,
    TemporalConditionedDetector,
    TemporalRegimeClassifier,
)
from app.ml.detector import MODEL_VERSION, get_detector
from app.ml.features import FEATURE_NAMES
from app.ml.phase4_3_research import (
    _binary_metrics,
    _extract_node_role,
    build_phase43_dataset,
    evaluate_conditioned_on_records,
    to_conditioned_observations,
)


def _sample_features(seed_offset: float = 0.0) -> dict[str, float]:
    return {
        "traffic_bytes": 1500.0 + seed_offset * 100.0,
        "connection_frequency": 5.0 + seed_offset,
        "failed_connections": 0.0,
        "auth_failures": 0.0,
        "cpu_utilization": 30.0 + seed_offset * 3.0,
        "memory_utilization": 45.0 + seed_offset * 2.0,
        "packet_loss_pct": 0.1 + seed_offset * 0.05,
        "bytes_out_ratio": 0.45 + seed_offset * 0.02,
    }


def _synthetic_observations() -> list[ConditionedObservation]:
    obs: list[ConditionedObservation] = []
    for i in range(30):
        obs.append(
            ConditionedObservation(
                features=_sample_features((i % 5) * 0.2),
                node_type="endpoint",
                timestamp_utc=datetime(2026, 2, 1, 3, i % 59, tzinfo=timezone.utc),
            )
        )
        obs.append(
            ConditionedObservation(
                features=_sample_features((i % 5) * 0.3 + 1.0),
                node_type="endpoint",
                timestamp_utc=datetime(2026, 2, 2, 12, i % 59, tzinfo=timezone.utc),
            )
        )
        obs.append(
            ConditionedObservation(
                features=_sample_features((i % 5) * 0.4 + 2.0),
                node_type="server",
                timestamp_utc=datetime(2026, 2, 2, 20, i % 59, tzinfo=timezone.utc),
            )
        )
    # Sparse group (only 3 samples < min_samples_per_group=10)
    for i in range(3):
        obs.append(
            ConditionedObservation(
                features=_sample_features(float(i)),
                node_type="gateway",
                timestamp_utc=datetime(2026, 2, 2, 14, i, tzinfo=timezone.utc),
            )
        )
    return obs


def test_temporal_regime_classifier_utc_boundaries() -> None:
    clf = TemporalRegimeClassifier()
    # Maintenance window (02:00-04:59 UTC inclusive, any day)
    assert clf.classify(datetime(2026, 2, 1, 2, 0, tzinfo=timezone.utc)) == "maintenance_window"
    assert clf.classify(datetime(2026, 2, 1, 4, 59, tzinfo=timezone.utc)) == "maintenance_window"
    assert clf.classify(datetime(2026, 2, 2, 2, 0, tzinfo=timezone.utc)) == "maintenance_window"
    assert clf.classify(datetime(2026, 2, 2, 4, 59, tzinfo=timezone.utc)) == "maintenance_window"

    # Weekday peak business hours (Mon-Fri, 08:00-18:00 UTC inclusive)
    assert clf.classify(datetime(2026, 2, 2, 7, 59, tzinfo=timezone.utc)) == "off_hours"
    assert clf.classify(datetime(2026, 2, 2, 8, 0, tzinfo=timezone.utc)) == "peak_business_hours"
    assert clf.classify(datetime(2026, 2, 2, 18, 0, tzinfo=timezone.utc)) == "peak_business_hours"
    assert clf.classify(datetime(2026, 2, 2, 18, 59, tzinfo=timezone.utc)) == "peak_business_hours"
    assert clf.classify(datetime(2026, 2, 2, 19, 0, tzinfo=timezone.utc)) == "off_hours"

    # Weekend (Saturday 2026-01-31 & Sunday 2026-02-01) must NEVER be peak_business_hours
    assert clf.classify(datetime(2026, 1, 31, 12, 0, tzinfo=timezone.utc)) == "off_hours"
    assert clf.classify(datetime(2026, 2, 1, 12, 0, tzinfo=timezone.utc)) == "off_hours"

    # UTC offset normalization & ISO strings
    assert clf.classify("2026-02-01T03:30:00Z") == "maintenance_window"
    assert clf.classify("2026-02-02T10:00:00+02:00") == "peak_business_hours"
    assert clf.classify("2026-02-02T01:00:00-02:00") == "maintenance_window"

    # Missing / malformed
    assert clf.classify(None) is None
    assert clf.classify("") is None
    assert clf.classify("not-a-timestamp") is None


def test_hierarchical_fallbacks_and_sparse_groups() -> None:
    obs = _synthetic_observations()
    hybrid = HybridConditionedDetector(min_samples_per_group=10).fit(obs)
    node_only = NodeTypeConditionedDetector(min_samples_per_group=10).fit(obs)
    temp_only = TemporalConditionedDetector(min_samples_per_group=10).fit(obs)
    global_det = GlobalConditionedDetector(min_samples_per_group=10).fit(obs)

    # Exact hybrid match
    ctx_exact = hybrid.resolve_context(
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 1, 3, 15, tzinfo=timezone.utc),
    )
    assert ctx_exact["selected_scope"] == "hybrid"
    assert ctx_exact["selected_key"] == "endpoint|maintenance_window"
    assert ctx_exact["fallback_used"] is False

    # Sparse hybrid cell (endpoint|off_hours has 0 samples) -> falls back to node_type:endpoint
    ctx_node_fb = hybrid.resolve_context(
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 2, 22, 0, tzinfo=timezone.utc),
    )
    assert ctx_node_fb["selected_scope"] == "node_type"
    assert ctx_node_fb["selected_key"] == "endpoint"
    assert ctx_node_fb["fallback_used"] is True

    # Unknown node_type with supported regime -> falls back to temporal_regime
    ctx_reg_fb = hybrid.resolve_context(
        node_type="quantum_router",
        timestamp_utc=datetime(2026, 2, 2, 12, 0, tzinfo=timezone.utc),
    )
    assert ctx_reg_fb["selected_scope"] == "temporal_regime"
    assert ctx_reg_fb["selected_key"] == "peak_business_hours"
    assert ctx_reg_fb["fallback_used"] is True

    # Sparse gateway (< 10 samples) and unseen database (0 samples) -> global in NodeTypeConditioned
    assert node_only.resolve_context(node_type="gateway")["selected_scope"] == "global"
    assert node_only.resolve_context(node_type="database")["selected_scope"] == "global"
    assert temp_only.resolve_context(timestamp_utc=None)["selected_scope"] == "global"
    assert global_det.resolve_context(node_type="endpoint")["selected_scope"] == "global"


def test_malformed_and_non_finite_features_do_not_crash() -> None:
    obs = _synthetic_observations()
    hybrid = HybridConditionedDetector(min_samples_per_group=10).fit(obs)
    bad = {**_sample_features(), "traffic_bytes": float("nan"), "cpu_utilization": float("inf")}
    res = hybrid.evaluate_with_context(
        bad,
        node_type="endpoint",
        timestamp_utc=datetime(2026, 2, 1, 12, 0, tzinfo=timezone.utc),
    )
    assert 0.0 <= res.anomaly_score <= 1.0
    assert "all_features" in res.feature_contributions
    assert {item["feature"] for item in res.feature_contributions["all_features"]} == set(FEATURE_NAMES)


def test_phase43_dataset_isolation_and_reproducibility() -> None:
    ds1 = build_phase43_dataset(seed=4500, dataset_uid="DS-P43-DEV-4500", normal_count=240, anomalies_per_category=6)
    ds2 = build_phase43_dataset(seed=4500, dataset_uid="DS-P43-DEV-4500", normal_count=240, anomalies_per_category=6)

    assert [r.observable.event_uid for r in ds1["records"]] == [r.observable.event_uid for r in ds2["records"]]

    train_obs = to_conditioned_observations(ds1["train_normal"], ds1["node_metadata"])
    det = HybridConditionedDetector(min_samples_per_group=10).fit(train_obs)
    ev = evaluate_conditioned_on_records(
        ds1["evaluation"],
        det,
        threshold=0.5,
        node_metadata=ds1["node_metadata"],
    )
    assert "overall" in ev
    assert "by_temporal_regime" in ev
    assert "by_node_type" in ev
    assert "by_node_role" in ev
    assert set(ev["by_node_role"].keys()) - {"unknown"}
    assert ev["overall"]["roc_auc"] is not None


def test_extract_node_role_uses_service_roles_and_falls_back_safely() -> None:
    class _Node:
        def __init__(self, service_roles, node_type):
            self.service_roles = service_roles
            self.node_type = node_type

    assert _extract_node_role(_Node(["identity-provider", "ldap"], "server")) == "identity-provider"
    assert _extract_node_role(_Node([], "gateway")) == "gateway"
    assert _extract_node_role(_Node(None, "cloud")) == "cloud"
    assert _extract_node_role(_Node(None, None)) == "unknown"


def test_binary_metrics_returns_none_for_undefined_single_class_denominators() -> None:
    anom_only = _binary_metrics([1, 1, 1], [1, 0, 1], [0.9, 0.2, 0.8])
    assert anom_only["recall"] == pytest.approx(2 / 3, abs=1e-6)
    assert anom_only["precision"] == 1.0
    assert anom_only["false_positive_rate"] is None
    assert anom_only["specificity"] is None
    assert anom_only["balanced_accuracy"] is None
    assert anom_only["fpr_wilson_95_ci"] is None

    norm_only = _binary_metrics([0, 0, 0, 0], [0, 1, 0, 0], [0.1, 0.9, 0.2, 0.3])
    assert norm_only["false_positive_rate"] == pytest.approx(0.25, abs=1e-6)
    assert norm_only["specificity"] == pytest.approx(0.75, abs=1e-6)
    assert norm_only["recall"] is None
    assert norm_only["false_negative_rate"] is None
    assert norm_only["balanced_accuracy"] is None
    assert norm_only["f1_score"] is None
    assert norm_only["precision"] == 0.0

    both = _binary_metrics([1, 0, 1, 0], [1, 0, 0, 1], [0.9, 0.1, 0.4, 0.7])
    assert both["recall"] == 0.5
    assert both["precision"] == 0.5
    assert both["false_positive_rate"] == 0.5
    assert both["f1_score"] == 0.5
    assert both["fpr_wilson_95_ci"] is not None


def test_frozen_isolation_forest_untouched() -> None:
    iso = get_detector()
    assert iso.metadata()["model_version"] == MODEL_VERSION
    assert iso.threshold == pytest.approx(0.35)
