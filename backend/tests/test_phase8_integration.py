"""Phase 8.1: System-wide integration, ground-truth isolation, idempotency, and API tests."""

from __future__ import annotations

import math
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.sentinel import NetworkNode, TelemetryEvent
from app.services.phase8_integration.mapper import FORBIDDEN_INFERENCE_FIELDS, TelemetryMappingService
from app.services.phase8_integration.models import Phase8IntegrationRecord
from app.services.phase8_integration.orchestrator import CampaignIntegrationService
from app.services.seed import ensure_seeded
from app.services.telemetry import generate_phase3_campaign
from app.telemetry_engine.campaigns import CampaignConfig
from app.threat_intelligence.models import Phase5Incident
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.schemas import IOCIn


def _make_isolated_db():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(eng, "connect")
    def _fk(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    import app.models.sentinel  # noqa: F401
    import app.threat_intelligence.models  # noqa: F401
    import app.services.phase8_integration.models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    with Sess() as db:
        ensure_seeded(db)
    return eng, Sess


def test_phase81_campaign_mapping_and_ground_truth_isolation() -> None:
    eng, Sess = _make_isolated_db()
    try:
        with Sess() as db:
            camp = generate_phase3_campaign(
                db, CampaignConfig(scenario_id="credential_campaign", seed=801, max_events=4)
            )
            events = list(
                db.scalars(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == camp["campaign_uid"])).all()
            )
            assert len(events) >= 1
            mapper = TelemetryMappingService()
            captured_features: list[dict] = []
            svc = CampaignIntegrationService()
            orig_eval = svc.pipeline.ml_adapter.evaluate_observable

            def _spy_eval(features, **kwargs):
                captured_features.append(dict(features))
                return orig_eval(features, **kwargs)

            with patch.object(svc.pipeline.ml_adapter, "evaluate_observable", side_effect=_spy_eval):
                out = svc.process_campaign(db, camp["campaign_uid"], processing_scope="gt-check", limit=4)
                db.commit()

            assert out.completed_count == len(events)
            assert len(captured_features) == len(events)
            for feat in captured_features:
                assert FORBIDDEN_INFERENCE_FIELDS.isdisjoint(feat.keys())
                assert set(feat.keys()) == set(mapper.build_inference_features(events[0]).keys())
    finally:
        eng.dispose()


def test_phase81_idempotency_and_failure_retry_lifecycle() -> None:
    eng, Sess = _make_isolated_db()
    try:
        with Sess() as db:
            ThreatIntelRepository().ingest_ioc(
                db,
                IOCIn(ioc_type="ipv4", value="198.51.100.200", confidence=0.9, source_name="p8-feed"),
            )
            camp = generate_phase3_campaign(
                db, CampaignConfig(scenario_id="credential_campaign", seed=802, max_events=2)
            )
            ev = db.scalar(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == camp["campaign_uid"]))
            assert ev is not None

            svc = CampaignIntegrationService()
            # 1. Transient failure must mark RETRYABLE_FAILURE (not COMPLETED) and create no incident.
            with patch.object(svc.pipeline, "process_observable_event", side_effect=TimeoutError("transient timeout")):
                failed_out = svc.process_event(
                    db,
                    ev.id,
                    processing_scope="retry-test",
                    overrides={"destination_ip": "198.51.100.200"},
                )
                db.commit()
            assert failed_out.status == "RETRYABLE_FAILURE"
            assert failed_out.error_category == "TimeoutError"
            assert failed_out.incident_uids == []
            assert db.query(Phase5Incident).count() == 0

            # 2. Retry succeeds and creates downstream Phase 5 incident.
            retried = svc.retry_record(
                db,
                failed_out.processing_uid,
                overrides={"destination_ip": "198.51.100.200"},
            )
            db.commit()
            assert retried.status == "COMPLETED"
            assert retried.attempt_count == 2
            assert len(retried.incident_uids) == 1
            inc_count_after_first = db.query(Phase5Incident).count()
            assert inc_count_after_first == 1

            # 3. Duplicate submission returns DUPLICATE without creating another incident.
            dup = svc.process_event(
                db,
                ev.id,
                processing_scope="retry-test",
                overrides={"destination_ip": "198.51.100.200"},
            )
            db.commit()
            assert dup.duplicate is True
            assert dup.status == "DUPLICATE"
            assert db.query(Phase5Incident).count() == 1
    finally:
        eng.dispose()


def test_phase81_invalid_telemetry_fails_safely() -> None:
    eng, Sess = _make_isolated_db()
    try:
        with Sess() as db:
            node = db.scalar(select(NetworkNode))
            assert node is not None
            bad = TelemetryEvent(
                event_uid="EVT-BAD-NAN",
                source_node_id=node.id,
                traffic_bytes=-1.0,
                connection_frequency=1.0,
                failed_connections=0.0,
                auth_failures=0.0,
                cpu_utilization=10.0,
                memory_utilization=20.0,
                packet_loss_pct=0.0,
                bytes_out_ratio=0.5,
            )
            db.add(bad)
            db.commit()

            svc = CampaignIntegrationService()
            out = svc.process_event(db, bad.id, processing_scope="bad-test")
            db.commit()
            assert out.status == "FAILED"
            assert out.error_category == "mapping_validation_error"
    finally:
        eng.dispose()


def test_phase81_http_api_auth_and_end_to_end_endpoints(monkeypatch: pytest.MonkeyPatch) -> None:
    eng, Sess = _make_isolated_db()

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "analyst_api_key", "p8-test-token")
    try:
        client = TestClient(app)
        with Sess() as db:
            camp = generate_phase3_campaign(
                db, CampaignConfig(scenario_id="data_exfiltration_campaign", seed=803, max_events=3)
            )
            campaign_uid = camp["campaign_uid"]

        # Unauthenticated rejected
        r_unauth = client.post(f"/api/v1/phase8/campaigns/{campaign_uid}/process")
        assert r_unauth.status_code == 403

        headers = {"X-Analyst-Token": "p8-test-token"}
        r_proc = client.post(
            f"/api/v1/phase8/campaigns/{campaign_uid}/process",
            json={"processing_scope": "api-e2e", "limit": 3},
            headers=headers,
        )
        assert r_proc.status_code == 200
        body = r_proc.json()
        assert body["completed_count"] == 3
        assert body["duplicate_count"] == 0

        # Re-processing same campaign in same scope is idempotent
        r_dup = client.post(
            f"/api/v1/phase8/campaigns/{campaign_uid}/process",
            json={"processing_scope": "api-e2e", "limit": 3},
            headers=headers,
        )
        assert r_dup.status_code == 200
        assert r_dup.json()["duplicate_count"] == 3

        r_status = client.get(f"/api/v1/phase8/campaigns/{campaign_uid}/status", headers=headers)
        assert r_status.status_code == 200
        assert r_status.json()["completed_count"] == 3

        r_recs = client.get(f"/api/v1/phase8/records?campaign_uid={campaign_uid}", headers=headers)
        assert r_recs.status_code == 200
        assert r_recs.json()["total"] == 3
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
