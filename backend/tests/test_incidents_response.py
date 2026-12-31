"""Detection, incident, intelligence, and response workflow tests."""

from __future__ import annotations

from app.core.config import settings


def _create_anomaly(client):
    response = client.post(
        "/api/v1/telemetry/generate",
        json={
            "count": 5,
            "scenario": "exfiltration_surge",
            "target_node_code": "NS-CLD-002",
            "seed": 321,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["detections_created"] >= 1
    detection_uid = next(e["detection_uid"] for e in body["events"] if e["detection_uid"])
    threats = client.get("/api/v1/detection/threats?page_size=100").json()["items"]
    return next(t for t in threats if t["detection_uid"] == detection_uid)


def test_detection_and_intelligence_endpoints(client):
    threat = _create_anomaly(client)
    assert threat["anomaly_score"] >= threat["threshold"]
    assert threat["model_version"]
    assert threat["feature_contributions"]["top_features"]

    detail = client.get(f"/api/v1/detection/threats/{threat['id']}")
    assert detail.status_code == 200
    assert detail.json()["detection_uid"] == threat["detection_uid"]

    stats = client.get("/api/v1/detection/stats").json()
    assert stats["total_detections"] >= 1
    assert sum(stats["severity_distribution"].values()) == stats["total_detections"]

    assert threat["incident_id"] is not None
    assessment = client.get(f"/api/v1/intelligence/assessment/{threat['incident_id']}")
    assert assessment.status_code == 200
    body = assessment.json()
    assert body["evidence"]
    assert body["recommendations"]
    assert body["explanation_source"] in ("deterministic", "llm")
    assert "not evidence of a confirmed compromise" in body["summary"]
    assert 0 <= body["risk_score"] <= 100
    assert client.get("/api/v1/intelligence/model").json()["deterministic_fallback"] is True
    assert client.get("/api/v1/intelligence/assessment/999999").status_code == 404


def test_incident_management_and_validation(client, analyst_headers):
    threat = _create_anomaly(client)
    incident_id = threat["incident_id"]
    incident = client.get(f"/api/v1/incidents/{incident_id}")
    assert incident.status_code == 200
    assert incident.json()["node_code"] == "NS-CLD-002"

    patch = client.patch(
        f"/api/v1/incidents/{incident_id}",
        json={"status": "investigating", "analyst_decision": "under review"},
        headers=analyst_headers,
    )
    assert patch.status_code == 200
    assert patch.json()["status"] == "investigating"
    assert any(entry["event"] == "status_updated" for entry in patch.json()["timeline"])

    forbidden_patch = client.patch(
        f"/api/v1/incidents/{incident_id}",
        json={"status": "contained"},
        headers=analyst_headers,
    )
    assert forbidden_patch.status_code == 409
    invalid_patch = client.patch(
        f"/api/v1/incidents/{incident_id}",
        json={"status": "INVALID"},
        headers=analyst_headers,
    )
    assert invalid_patch.status_code == 422
    assert client.get("/api/v1/incidents?severity=CRITICAL").status_code == 200


def test_approval_rejection_containment_recovery(client, analyst_headers):
    threat = _create_anomaly(client)
    incident_id = threat["incident_id"]

    # Missing token must be rejected without changing state.
    denied = client.post("/api/v1/response/approve", json={"incident_id": incident_id, "actor": "analyst"})
    assert denied.status_code == 403

    rejected = client.post(
        "/api/v1/response/reject",
        json={"incident_id": incident_id, "approval_token": settings.analyst_api_key, "reason": "Need more evidence"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["incident_status"] in ("open", "investigating")

    approved = client.post(
        "/api/v1/response/approve",
        json={
            "incident_id": incident_id,
            "approval_token": settings.analyst_api_key,
            "actor": "soc-analyst",
            "note": "Approved synthetic isolation",
        },
    )
    assert approved.status_code == 200
    assert approved.json()["node_status"] == "isolated"
    assert approved.json()["incident_status"] == "contained"
    assert approved.json()["simulated"] is True

    # Duplicate approval must be blocked.
    duplicate = client.post(
        "/api/v1/response/approve",
        json={"incident_id": incident_id, "approval_token": settings.analyst_api_key},
    )
    assert duplicate.status_code == 409

    recovered = client.post(
        "/api/v1/response/recover",
        json={"incident_id": incident_id, "approval_token": settings.analyst_api_key},
    )
    assert recovered.status_code == 200
    assert recovered.json()["node_status"] == "healthy"
    assert recovered.json()["incident_status"] == "recovered"

    actions = client.get(f"/api/v1/response/actions?incident_id={incident_id}").json()
    assert actions["pagination"]["total"] >= 3
    statuses = {a["status"] for a in actions["items"]}
    assert "completed" in statuses and "rejected" in statuses

    assessment = client.get(f"/api/v1/intelligence/assessment/{incident_id}").json()
    assert assessment["approval_status"] == "approved"
