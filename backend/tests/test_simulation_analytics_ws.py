"""Simulation lifecycle, analytics, dashboard, and WebSocket tests."""

from __future__ import annotations

import json
import time

from fastapi.testclient import TestClient

import app.main as main_module


def test_simulation_lifecycle(client, analyst_headers):
    initial = client.get("/api/v1/simulation/status").json()
    assert initial["synthetic_environment"] is True
    assert client.get("/api/v1/simulation/scenarios").json()["scenarios"]

    started = client.post(
        "/api/v1/simulation/start",
        json={"scenario": "network_flood", "target_node_code": "NS-GW-001", "seed": 42},
        headers=analyst_headers,
    )
    assert started.status_code == 200
    assert started.json()["status"] == "running"
    assert started.json()["scenario"] == "network_flood"

    time.sleep(0.4)
    paused = client.post("/api/v1/simulation/pause", headers=analyst_headers)
    assert paused.status_code == 200
    assert paused.json()["status"] == "paused"
    processed = paused.json()["events_processed"]
    assert processed > 0

    resumed = client.post("/api/v1/simulation/resume", headers=analyst_headers)
    assert resumed.status_code == 200
    assert resumed.json()["status"] == "running"

    time.sleep(0.3)
    client.post("/api/v1/simulation/pause", headers=analyst_headers)
    reset = client.post("/api/v1/simulation/reset", json={"seed": 42}, headers=analyst_headers)
    assert reset.status_code == 200
    assert reset.json()["status"] == "idle"
    assert reset.json()["events_processed"] == 0
    assert client.get("/api/v1/network/nodes?page_size=128").json()["pagination"]["total"] == 128
    invalid = client.post(
        "/api/v1/simulation/start",
        json={"scenario": "not_a_scenario"},
        headers=analyst_headers,
    )
    assert invalid.status_code == 422


def test_dashboard_and_analytics(client):
    overview = client.get("/api/v1/dashboard/overview").json()
    assert overview["total_nodes"] == 128
    assert 0 <= overview["network_health_score"] <= 100
    assert len(overview["threat_activity"]) == 12
    assert "model_version" in overview

    analytics = client.get("/api/v1/analytics/overview").json()
    assert analytics["total_nodes"] == 128
    assert len(analytics["severity_distribution"]) == 4
    assert len(analytics["top_risk_nodes"]) > 0
    assert analytics["resolution_rate"] <= 100
    assert 0 <= analytics["network_health_score"] <= 100
    assert analytics["response_performance"]["audit_events"] > 0

    for path in (
        "/api/v1/analytics/threat-trends",
        "/api/v1/analytics/severity-distribution",
        "/api/v1/analytics/top-risk-nodes",
        "/api/v1/analytics/health-history",
        "/api/v1/analytics/response-performance",
    ):
        assert client.get(path).status_code == 200
    assert client.get("/api/v1/analytics/overview?severity=INVALID").status_code == 422


def test_websocket_communication():
    with TestClient(main_module.app) as tc:
        with tc.websocket_connect("/ws") as ws:
            hello = ws.receive_json()
            assert hello["type"] == "connection"
            assert hello["status"] == "connected"

            ws.send_text(json.dumps({"type": "ping"}))
            assert ws.receive_json()["type"] == "pong"

            ws.send_text(json.dumps({"type": "subscribe", "channels": ["detection"]}))
            subscribed = ws.receive_json()
            assert subscribed["type"] == "subscribed"
            assert subscribed["channels"] == ["detection"]

            ws.send_text("not-json")
            assert ws.receive_json()["type"] == "error"

            # Trigger backend detection while connected and confirm broadcast arrives.
            response = tc.post(
                "/api/v1/telemetry/generate",
                json={"count": 4, "scenario": "resource_hijack", "target_node_code": "NS-EPT-014", "seed": 555},
            )
            assert response.status_code == 200
            received_types = []
            deadline = time.time() + 5
            while time.time() < deadline and "detection" not in received_types:
                msg = ws.receive_json()
                received_types.append(msg["type"])
            assert "detection" in received_types
