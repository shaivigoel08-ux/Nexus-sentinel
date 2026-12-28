"""Phase 7.1: System-wide API contract and cross-phase integration validation."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.sentinel import NetworkNode
from app.services.seed import ensure_seeded


def _isolated_sqlite_session():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(eng, "connect")
    def _fk_on(dbapi_conn, _conn_record):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    return eng, Sess


def test_phase71_openapi_routes_registered() -> None:
    schema = app.openapi()
    paths = schema["paths"]
    expected = [
        "/health",
        "/api/v1/status",
        "/api/v1/dashboard/overview",
        "/api/v1/network/topology",
        "/api/v1/network/zones",
        "/api/v1/network/policies",
        "/api/v1/network/segmentation/violations",
        "/api/v1/network/reachability",
        "/api/v1/telemetry/generate",
        "/api/v1/telemetry/datasets/generate",
        "/api/v1/telemetry/campaigns/generate",
        "/api/v1/threat-intel/indicators",
        "/api/v1/threat-intel/correlations",
        "/api/v1/threat-intel/incidents",
        "/api/v1/threat-intel/ml/status",
        "/api/v1/threat-intel/pipeline/process",
        "/api/v1/threat-intel/response/request",
        "/api/v1/threat-intel/audit",
        "/api/v1/threat-intel/effectiveness",
    ]
    for route in expected:
        assert route in paths, f"Missing expected OpenAPI route: {route}"


def test_phase71_cross_phase_contracts_and_e2e_flow(monkeypatch) -> None:
    eng, Sess = _isolated_sqlite_session()

    def _override_db():
        with Sess() as db:
            yield db

    with Sess() as db:
        ensure_seeded(db)
        db.commit()

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "analyst_api_key", "phase7-test-token")
    client = TestClient(app)
    headers = {"X-Analyst-Token": "phase7-test-token"}

    try:
        # 1. Phase 2 Digital Twin contracts consumed by Phase 6
        r_topo = client.get("/api/v1/network/topology")
        assert r_topo.status_code == 200
        topo = r_topo.json()
        assert len(topo["nodes"]) == 128
        assert len(topo["connections"]) > 0

        r_pol = client.get("/api/v1/network/policies")
        assert r_pol.status_code == 200
        pol_items = r_pol.json()["items"]
        assert len(pol_items) > 0
        for p in pol_items[:3]:
            assert "source_zone_code" in p
            assert "target_zone_code" in p
            assert isinstance(p["min_trust_level"], str)

        r_viol = client.get("/api/v1/network/segmentation/violations")
        assert r_viol.status_code == 200
        viol_items = r_viol.json()["items"]
        if viol_items:
            v0 = viol_items[0]
            assert "id" in v0
            assert isinstance(v0["allowed_protocols"], list)
            assert isinstance(v0["allowed_ports"], list)

        src_code = topo["nodes"][0]["code"]
        dst_code = topo["nodes"][-1]["code"]
        r_reach = client.get(
            "/api/v1/network/reachability",
            params={"source": src_code, "destination": dst_code, "mode": "effective"},
        )
        assert r_reach.status_code == 200
        reach = r_reach.json()
        assert "source_code" in reach and "destination_code" in reach
        assert isinstance(reach["paths"], list)
        for path in reach["paths"]:
            assert isinstance(path["node_codes"], list)
            assert isinstance(path["hop_count"], int)

        # 2. Phase 3 Synthetic Telemetry generation & ground-truth separation
        r_tel = client.post("/api/v1/telemetry/generate", json={"count": 5, "scenario": "normal", "seed": 77})
        assert r_tel.status_code == 200
        assert r_tel.json()["generated"] == 5

        # 3. Phase 5 IOC ingest -> Simulated Enrichment -> ML Pipeline -> Incident -> Assessment -> Response -> Audit
        r_ioc = client.post(
            "/api/v1/threat-intel/indicators",
            json={
                "ioc_type": "ipv4",
                "value": "203.0.113.200",
                "source_name": "phase7-feed",
                "severity": "CRITICAL",
                "confidence": 0.95,
                "tags": ["exfil", "c2"],
            },
            headers=headers,
        )
        assert r_ioc.status_code == 201
        ioc_uid = r_ioc.json()["indicator"]["indicator_uid"]

        r_enr = client.post(f"/api/v1/threat-intel/indicators/{ioc_uid}/enrich", json={}, headers=headers)
        assert r_enr.status_code == 200
        assert r_enr.json()["is_simulated"] is True

        r_ml = client.get("/api/v1/threat-intel/ml/status", headers=headers)
        assert r_ml.status_code == 200
        assert r_ml.json()["active_model"] == "NodeTypeConditioned-Mahalanobis"
        assert r_ml.json()["training_dataset_id"] == "DS-P44-DEV-4600"

        with Sess() as db:
            node = db.scalar(select(NetworkNode).where(NetworkNode.node_type == "endpoint"))
            assert node is not None
            node_id = node.id
            node_code = node.code

        r_pipe = client.post(
            "/api/v1/threat-intel/pipeline/process",
            json={
                "features": {
                    "traffic_bytes": 950000.0,
                    "connection_frequency": 170.0,
                    "failed_connections": 35.0,
                    "auth_failures": 16.0,
                    "cpu_utilization": 92.0,
                    "memory_utilization": 88.0,
                    "packet_loss_pct": 11.0,
                    "bytes_out_ratio": 0.95,
                },
                "node_id": node_id,
                "timestamp_utc": "2026-02-02T03:00:00Z",
                "destination_ip": "203.0.113.200",
            },
            headers=headers,
        )
        assert r_pipe.status_code == 200
        pipe_out = r_pipe.json()
        assert pipe_out["status"] == "completed"
        assert pipe_out["ml_assessment"]["is_fallback"] is False
        assert pipe_out["ml_assessment"]["conditioning_fallback_used"] is False
        assert len(pipe_out["incidents"]) == 1
        inc_id = pipe_out["incidents"][0]["id"]
        inc_uid = pipe_out["incidents"][0]["incident_uid"]

        r_trans = client.post(
            f"/api/v1/threat-intel/incidents/{inc_uid}/transition",
            json={"new_status": "TRIAGED", "note": "Phase 7 integration triage"},
            headers=headers,
        )
        assert r_trans.status_code == 200
        assert r_trans.json()["status"] == "TRIAGED"

        r_req = client.post(
            "/api/v1/threat-intel/response/request",
            json={
                "incident_id": inc_id,
                "action_type": "isolate_node",
                "target_ref": node_code,
                "idempotency_key": "p7-e2e-resp-1",
            },
            headers=headers,
        )
        assert r_req.status_code == 201
        exe_uid = r_req.json()["execution_uid"]

        r_app = client.post(f"/api/v1/threat-intel/response/{exe_uid}/approve", json={}, headers=headers)
        assert r_app.status_code == 200
        assert r_app.json()["status"] == "SIMULATED_EXECUTED"
        assert r_app.json()["simulated"] is True

        r_rb = client.post(f"/api/v1/threat-intel/response/{exe_uid}/rollback", json={}, headers=headers)
        assert r_rb.status_code == 200
        assert r_rb.json()["status"] == "ROLLED_BACK"

        r_aud = client.get("/api/v1/threat-intel/audit", headers=headers)
        assert r_aud.status_code == 200
        assert r_aud.json()["pagination"]["total"] >= 6
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
