"""Stage B/C/L integration tests: Phase 4 ML adapter, end-to-end pipeline, auth, and edge cases."""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.sentinel import NetworkNode
from app.threat_intelligence.audit import Phase5AuditService
from app.threat_intelligence.ml_adapter import Phase5MLAdapter
from app.threat_intelligence.models import Phase5AuditEvent, Phase5Incident
from app.threat_intelligence.pipeline import Phase5Pipeline
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.schemas import IOCIn
from app.twin.generator import seed_enterprise_twin


def _make_session():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    return eng, Sess


_NORMAL_FEATURES = {
    "traffic_bytes": 4200.0,
    "connection_frequency": 12.0,
    "failed_connections": 0.0,
    "auth_failures": 0.0,
    "cpu_utilization": 28.0,
    "memory_utilization": 42.0,
    "packet_loss_pct": 0.1,
    "bytes_out_ratio": 0.35,
}

_ANOMALOUS_FEATURES = {
    "traffic_bytes": 980000.0,
    "connection_frequency": 180.0,
    "failed_connections": 42.0,
    "auth_failures": 18.0,
    "cpu_utilization": 94.0,
    "memory_utilization": 89.0,
    "packet_loss_pct": 12.5,
    "bytes_out_ratio": 0.96,
}


def test_phase5_ml_adapter_candidate_and_fallback(monkeypatch) -> None:
    adapter = Phase5MLAdapter(seed=4600)
    st = adapter.status()
    assert st["active_model"] == "NodeTypeConditioned-Mahalanobis"
    assert st["is_fallback"] is False
    assert st["calibration_method"] == "platt"
    assert st["explainer"] == "MahalanobisExplainer"

    res_norm = adapter.evaluate_observable(
        _NORMAL_FEATURES,
        node_type="endpoint",
        timestamp_utc="2026-02-02T14:00:00Z",
    )
    res_anom = adapter.evaluate_observable(
        _ANOMALOUS_FEATURES,
        node_type="endpoint",
        timestamp_utc="2026-02-02T03:00:00Z",
    )
    assert res_anom.anomaly_score > res_norm.anomaly_score
    assert res_anom.calibrated_probability is not None
    assert 0.0 <= res_anom.calibrated_probability <= 1.0
    assert res_anom.probability_epistemic_note is not None
    assert res_anom.risk_band in ("NORMAL", "LOW_WATCH", "ELEVATED", "HIGH", "CRITICAL")
    assert "signed_contributions" in res_anom.explanation
    assert "conditional_residuals" in res_anom.explanation
    assert "non_causality_disclaimer" in res_anom.explanation

    # Missing/non-finite features and malformed timestamp are handled explicitly
    incomplete = {"traffic_bytes": 5000.0, "cpu_utilization": float("nan")}
    res_inc = adapter.evaluate_observable(
        incomplete,
        node_type="server",
        timestamp_utc="not-a-timestamp",
    )
    assert res_inc.feature_validation_fallback is True
    assert "cpu_utilization" in res_inc.missing_features
    assert "auth_failures" in res_inc.missing_features
    assert math.isfinite(res_inc.anomaly_score)
    assert any("Invalid timestamp" in note for note in res_inc.explanation.get("limitations", []))

    # Forced fallback never claims to be the Phase 4 candidate
    fb_adapter = Phase5MLAdapter(force_fallback=True)
    fb_st = fb_adapter.status()
    assert fb_st["is_fallback"] is True
    assert fb_st["active_model"] == "IsolationForest-SyntheticBaseline"
    assert fb_st["detector_model_version"] == "1.0.0"
    assert fb_st["adapter_bundle_version"] is None
    assert fb_st["training_dataset_id"] is None
    assert fb_st["training_seed"] is None
    fb_res = fb_adapter.evaluate_observable(_ANOMALOUS_FEATURES, node_type="endpoint")
    assert fb_res.is_fallback is True
    assert fb_res.model_name == "IsolationForest-SyntheticBaseline"
    assert fb_res.detector_model_version == "1.0.0"
    assert fb_res.adapter_bundle_version is None
    assert fb_res.training_dataset_id is None
    assert fb_res.training_seed is None
    assert fb_res.calibrated_probability is None
    assert fb_res.risk_band == "UNKNOWN"
    assert fb_res.fallback_reason is not None

    # Runtime exception in Phase 4 candidate triggers deterministic fallback
    def _boom(*_args, **_kwargs):
        raise RuntimeError("simulated runtime model failure")

    monkeypatch.setattr(adapter._detector, "evaluate_with_context", _boom)
    rt_fb = adapter.evaluate_observable(_ANOMALOUS_FEATURES, node_type="endpoint")
    assert rt_fb.is_fallback is True
    assert rt_fb.calibrated_probability is None
    assert rt_fb.risk_band == "UNKNOWN"
    assert "simulated runtime model failure" in (rt_fb.fallback_reason or "")


def test_phase5_end_to_end_pipeline_and_http_api(monkeypatch) -> None:
    eng, Sess = _make_session()
    repo = ThreatIntelRepository()
    pipeline = Phase5Pipeline(ml_adapter=Phase5MLAdapter(seed=4600))

    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            repo.get_or_create_source(
                db,
                name="e2e-internal-feed",
                provider_type="internal",
                reliability_score=0.9,
            )
            repo.ingest_ioc(
                db,
                IOCIn(
                    ioc_type="ipv4",
                    value="198.51.100.250",
                    source_name="e2e-internal-feed",
                    severity="CRITICAL",
                    confidence=0.95,
                    tags=["c2", "exfil"],
                ),
            )
            node = db.scalar(select(NetworkNode))
            assert node is not None
            db.commit()
            node_id = node.id
            node_code = node.code

        # 1. End-to-end matched event via Phase5Pipeline
        with Sess() as db:
            out = pipeline.process_observable_event(
                db,
                features=_ANOMALOUS_FEATURES,
                node_id=node_id,
                timestamp_utc="2026-02-02T03:00:00Z",
                destination_ip="198.51.100.250",
                actor="analyst-e2e",
            )
            db.commit()
            assert out["status"] == "completed"
            assert out["ml_assessment"]["model_name"] == "NodeTypeConditioned-Mahalanobis"
            assert out["ml_assessment"]["is_fallback"] is False
            assert out["ml_assessment"]["calibrated_probability"] is not None
            assert out["node_context"]["node_found"] is True
            assert len(out["correlations"]) == 1
            assert out["correlations"][0].match_type == "direct_ioc_match"
            assert len(out["incidents"]) == 1
            assert len(out["assessments"]) == 1
            inc = out["incidents"][0]
            assert any(ev.get("type") == "ml_assessment" for ev in inc.evidence_json)
            inc_uid = inc.incident_uid

        # 2. Repeated identical input deduplicates incident & assessment without duplicating ML evidence
        with Sess() as db:
            out_dup = pipeline.process_observable_event(
                db,
                features=_ANOMALOUS_FEATURES,
                node_id=node_id,
                timestamp_utc="2026-02-02T03:00:00Z",
                destination_ip="198.51.100.250",
                actor="analyst-e2e",
            )
            db.commit()
            assert out_dup["incidents"][0].incident_uid == inc_uid
            inc_reload = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == inc_uid))
            assert inc_reload is not None
            assert sum(1 for ev in inc_reload.evidence_json if ev.get("type") == "ml_assessment") == 1

        # 3. No-match telemetry creates no_match correlation and zero incidents
        with Sess() as db:
            out_nm = pipeline.process_observable_event(
                db,
                features=_NORMAL_FEATURES,
                node_id=999999,
                timestamp_utc="invalid-ts",
                source_ip="192.0.2.99",
                actor="analyst-e2e",
            )
            db.commit()
            assert out_nm["correlations"][0].match_type == "no_match"
            assert out_nm["incidents"] == []
            assert out_nm["assessments"] == []
            assert out_nm["node_context"]["node_found"] is False
            assert len(out_nm["warnings"]) >= 2

        # 4. HTTP API integration: auth, /ml/status, /pipeline/process, response & effectiveness
        def _override_db():
            with Sess() as db_http:
                yield db_http

        app.dependency_overrides[get_db] = _override_db
        monkeypatch.setattr(settings, "environment", "production")
        monkeypatch.setattr(settings, "analyst_api_key", "p5-e2e-secret")
        client = TestClient(app)
        headers = {"X-Analyst-Token": "p5-e2e-secret"}

        assert client.get("/api/v1/threat-intel/ml/status").status_code == 403
        assert client.post("/api/v1/threat-intel/pipeline/process", json={"anomaly_score": 0.5}).status_code == 403

        r_ml = client.get("/api/v1/threat-intel/ml/status", headers=headers)
        assert r_ml.status_code == 200
        assert r_ml.json()["active_model"] == "NodeTypeConditioned-Mahalanobis"

        # Invalid payload (missing both features and anomaly_score) -> 422
        r_bad = client.post("/api/v1/threat-intel/pipeline/process", json={"source_ip": "198.51.100.250"}, headers=headers)
        assert r_bad.status_code == 422

        # Valid HTTP pipeline run + response approve & rollback
        r_pipe = client.post(
            "/api/v1/threat-intel/pipeline/process",
            json={
                "features": _ANOMALOUS_FEATURES,
                "node_id": node_id,
                "timestamp_utc": "2026-02-02T03:00:00Z",
                "destination_ip": "198.51.100.250",
            },
            headers=headers,
        )
        assert r_pipe.status_code == 200
        body = r_pipe.json()
        assert body["status"] == "completed"
        assert len(body["incidents"]) == 1
        http_inc_id = body["incidents"][0]["id"]

        r_req = client.post(
            "/api/v1/threat-intel/response/request",
            json={
                "incident_id": http_inc_id,
                "action_type": "isolate_node",
                "target_ref": node_code,
                "idempotency_key": "e2e-resp-1",
            },
            headers=headers,
        )
        assert r_req.status_code == 201
        exe_uid = r_req.json()["execution_uid"]
        assert client.post(f"/api/v1/threat-intel/response/{exe_uid}/approve", json={}, headers=headers).status_code == 200
        assert client.post(f"/api/v1/threat-intel/response/{exe_uid}/rollback", json={}, headers=headers).status_code == 200

        r_eff = client.get("/api/v1/threat-intel/effectiveness", headers=headers)
        assert r_eff.status_code == 200
        eff = r_eff.json()
        assert eff["pipeline_run_count"] >= 4
        assert eff["correlations_by_match_type"]["direct_ioc_match"] >= 1
        assert eff["executions_by_status"]["ROLLED_BACK"] == 1

        with Sess() as db:
            audit_rows = list(db.scalars(select(Phase5AuditEvent).where(Phase5AuditEvent.action == "pipeline.process")).all())
            assert len(audit_rows) >= 4
            metrics = Phase5AuditService().compute_effectiveness_metrics(db)
            assert metrics["simulated_only"] is True
    finally:
        app.dependency_overrides.clear()
        eng.dispose()


def test_phase517_provenance_conditioning_and_missing_feature_transparency(monkeypatch) -> None:
    adapter = Phase5MLAdapter(seed=4600)
    st = adapter.status()
    assert st["training_dataset_id"] == "DS-P44-DEV-4600"
    assert st["training_seed"] == 4600
    assert st["detector_model_version"] == "1.0.0"
    assert st["adapter_bundle_version"] == "4.4-dev-seed4600"
    assert st["detector_model_version"] != st["adapter_bundle_version"]
    assert st["calibration_method"] == "platt"
    assert st["calibration_split"] == "calibration"
    assert st["risk_band_reference_population"] == "calibration_normal"
    assert isinstance(st["risk_band_sample_count"], int) and st["risk_band_sample_count"] >= 20

    # 1. Supported node-type profile -> conditioning_fallback_used is False
    res_supported = adapter.evaluate_observable(
        _ANOMALOUS_FEATURES,
        node_type="endpoint",
        timestamp_utc="2026-02-02T14:00:00Z",
    )
    assert res_supported.is_fallback is False
    assert res_supported.conditioning_fallback_used is False
    assert res_supported.conditioning_fallback_reason is None
    assert res_supported.requested_node_type == "endpoint"
    assert res_supported.requested_temporal_regime == "peak_business_hours"
    assert res_supported.selected_profile_scope == "node_type"
    assert res_supported.selected_profile_key == "endpoint"
    assert res_supported.calibration_method == "platt"
    assert res_supported.calibration_split == "calibration"
    assert res_supported.risk_band_reference_population == "calibration_normal"
    assert res_supported.risk_band_sample_count == st["risk_band_sample_count"]

    # 2. Unsupported node type -> global conditioning fallback (NOT model fallback)
    res_unsupported = adapter.evaluate_observable(
        _ANOMALOUS_FEATURES,
        node_type="quantum_router",
        timestamp_utc="2026-02-02T03:00:00Z",
    )
    assert res_unsupported.is_fallback is False
    assert res_unsupported.conditioning_fallback_used is True
    assert res_unsupported.conditioning_fallback_reason is not None
    assert res_unsupported.requested_node_type == "quantum_router"
    assert res_unsupported.requested_temporal_regime == "maintenance_window"
    assert res_unsupported.selected_profile_scope == "global"
    assert res_unsupported.selected_profile_key == "global"

    # 3. Missing node type and missing timestamp -> global conditioning fallback, temporal regime None
    res_missing_ctx = adapter.evaluate_observable(
        _NORMAL_FEATURES,
        node_type=None,
        timestamp_utc=None,
    )
    assert res_missing_ctx.is_fallback is False
    assert res_missing_ctx.conditioning_fallback_used is True
    assert res_missing_ctx.requested_node_type is None
    assert res_missing_ctx.requested_temporal_regime is None
    assert res_missing_ctx.temporal_regime is None
    assert res_missing_ctx.selected_profile_scope == "global"
    assert res_missing_ctx.selected_profile_key == "global"

    # 4. Model fallback vs conditioning fallback
    fb_adapter = Phase5MLAdapter(force_fallback=True)
    fb_status = fb_adapter.status()
    assert fb_status["adapter_bundle_version"] is None
    assert fb_status["training_seed"] is None
    assert fb_status["training_dataset_id"] is None
    res_model_fb = fb_adapter.evaluate_observable(_ANOMALOUS_FEATURES, node_type="endpoint")
    assert res_model_fb.is_fallback is True
    assert res_model_fb.conditioning_fallback_used is False
    assert res_model_fb.adapter_bundle_version is None
    assert res_model_fb.training_seed is None
    assert res_model_fb.training_dataset_id is None
    assert res_model_fb.detector_model_version == "1.0.0"
    assert res_model_fb.calibrated_probability is None
    assert res_model_fb.calibration_method is None
    assert res_model_fb.risk_band == "UNKNOWN"

    # 5. Missing-feature transparency propagated to incident evidence & assessment
    eng, Sess = _make_session()
    repo = ThreatIntelRepository()
    pipeline = Phase5Pipeline(ml_adapter=adapter)
    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            repo.get_or_create_source(db, name="p517-feed", provider_type="internal", reliability_score=0.9)
            repo.ingest_ioc(
                db,
                IOCIn(
                    ioc_type="ipv4",
                    value="198.51.100.217",
                    source_name="p517-feed",
                    severity="HIGH",
                    confidence=0.9,
                ),
            )
            node = db.scalar(select(NetworkNode))
            assert node is not None
            db.commit()

            out = pipeline.process_observable_event(
                db,
                features={"traffic_bytes": 5000.0, "cpu_utilization": float("nan")},
                node_id=node.id,
                destination_ip="198.51.100.217",
                actor="analyst-517",
            )
            db.commit()

            ml_out = out["ml_assessment"]
            assert ml_out["feature_validation_fallback"] is True
            assert "cpu_utilization" in ml_out["missing_features"]
            assert any("substituted values may affect" in note for note in ml_out["explanation"]["limitations"])

            inc = out["incidents"][0]
            ml_ev = next(ev for ev in inc.evidence_json if ev.get("type") == "ml_assessment")
            assert ml_ev["feature_validation_fallback"] is True
            assert "cpu_utilization" in ml_ev["missing_features"]
            assert ml_ev["training_dataset_id"] == "DS-P44-DEV-4600"
            assert ml_ev["selected_profile_scope"] == "node_type"

            asm = out["assessments"][0]
            assert any("substituted features may affect" in m for m in asm.missing_evidence_json)

        # 6. API /ml/status provenance
        def _override_db():
            with Sess() as db_http:
                yield db_http

        app.dependency_overrides[get_db] = _override_db
        monkeypatch.setattr(settings, "environment", "production")
        monkeypatch.setattr(settings, "analyst_api_key", "p517-secret")
        client = TestClient(app)
        r_status = client.get("/api/v1/threat-intel/ml/status", headers={"X-Analyst-Token": "p517-secret"})
        assert r_status.status_code == 200
        body = r_status.json()
        assert body["training_dataset_id"] == "DS-P44-DEV-4600"
        assert body["detector_model_version"] == "1.0.0"
        assert body["adapter_bundle_version"] == "4.4-dev-seed4600"
        assert body["calibration_split"] == "calibration"
        assert body["risk_band_reference_population"] == "calibration_normal"
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
