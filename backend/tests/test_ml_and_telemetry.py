"""ML pipeline, telemetry generation, and evaluation tests."""

from __future__ import annotations

import numpy as np
import pytest

from app.ml.classify import classify_detection
from app.ml.dataset import CATEGORIES, build_dataset, generate_event_features
from app.ml.detector import IsolationForestDetector, get_detector
from app.ml.evaluation import evaluate_detector
from app.ml.features import FEATURE_NAMES, FeatureValidationError, validate_features


def test_ml_training_and_persistence(tmp_path):
    detector = IsolationForestDetector(random_state=42)
    train, _ = build_dataset()
    detector.fit([sample.features for sample in train])
    model_path = detector.save(tmp_path)
    assert model_path.exists()
    loaded = IsolationForestDetector.load(tmp_path)
    assert loaded.metadata()["model_version"] == detector.metadata()["model_version"]
    assert loaded.metadata()["training_samples"] == detector.metadata()["training_samples"]

    features = generate_event_features("normal", "server", np.random.default_rng(7))
    assert loaded.evaluate(features).anomaly_score == pytest.approx(detector.evaluate(features).anomaly_score)


def test_normal_and_anomalous_evaluation():
    detector = get_detector()
    rng = np.random.default_rng(99)
    normal_scores = [
        detector.evaluate(generate_event_features("normal", "server", rng)).anomaly_score for _ in range(60)
    ]
    anomaly_scores = [
        detector.evaluate(generate_event_features(cat, "server", rng)).anomaly_score
        for cat in CATEGORIES
        for _ in range(10)
    ]
    assert float(np.mean(anomaly_scores)) > float(np.mean(normal_scores)) + 0.4
    assert sum(1 for s in normal_scores if s >= detector.threshold) / len(normal_scores) < 0.2
    assert sum(1 for s in anomaly_scores if s >= detector.threshold) / len(anomaly_scores) > 0.9


def test_features_validation_missing_and_bounds():
    with pytest.raises(FeatureValidationError):
        validate_features({"traffic_bytes": 100})
    filled = validate_features({"traffic_bytes": None, "cpu_utilization": 500}, fill_missing=True)
    assert filled["traffic_bytes"] == 0.0
    assert filled["cpu_utilization"] == 100.0
    assert set(filled) == set(FEATURE_NAMES)


def test_classification_explanation():
    detector = get_detector()
    result = detector.evaluate(generate_event_features("credential_storm", "server", np.random.default_rng(123)))
    classification = classify_detection(result, node_criticality=4, scenario_tag="credential_storm")
    assert classification.severity in ("MEDIUM", "HIGH", "CRITICAL")
    assert "not evidence of a confirmed compromise" in classification.explanation
    assert classification.classification_reason


def test_evaluation_metrics_on_heldout_data():
    report = evaluate_detector()
    assert 0 < report["precision"] <= 1
    assert 0 < report["recall"] <= 1
    assert 0 < report["f1_score"] <= 1
    assert 0 <= report["false_positive_rate"] < 0.2
    assert report["confusion_matrix"]["true_positive"] > 0
    assert len(report["by_category"]) == len(CATEGORIES)


def test_telemetry_api_generation(client):
    stats_before = client.get("/api/v1/telemetry/stats").json()
    response = client.post(
        "/api/v1/telemetry/generate",
        json={"count": 4, "scenario": "credential_storm", "target_node_code": "NS-SRV-003", "seed": 7},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["generated"] == 4
    assert body["detections_created"] >= 1
    stats_after = client.get("/api/v1/telemetry/stats").json()
    assert stats_after["total_events"] == stats_before["total_events"] + 4
    events = client.get("/api/v1/telemetry/events?page_size=20").json()
    assert events["pagination"]["total"] >= 4
    invalid = client.post("/api/v1/telemetry/generate", json={"count": 1, "scenario": "invalid_scenario"})
    assert invalid.status_code == 422
