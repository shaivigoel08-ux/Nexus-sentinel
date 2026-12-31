"""Comprehensive Phase 5 tests (5.1-5.8): Threat Intelligence, Incidents, Response & Audit."""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.sentinel import NetworkNode
from app.threat_intelligence.audit import Phase5AuditService
from app.threat_intelligence.correlation import ThreatCorrelationService
from app.threat_intelligence.enrichment import IOCEnrichmentService
from app.threat_intelligence.incidents import InvalidLifecycleTransitionError, Phase5IncidentService
from app.threat_intelligence.ioc_utils import IOCValidationError, normalize_ioc
from app.threat_intelligence.models import Phase5AuditEvent
from app.threat_intelligence.pipeline import Phase5Pipeline
from app.threat_intelligence.recommendations import ThreatAssessmentService
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.response import Phase5ResponseService, ResponsePolicyError
from app.threat_intelligence.schemas import (
    CorrelationRequest,
    IOCIn,
    Phase5IncidentCreate,
    Phase5ResponseRequest,
    ThreatSourceCreate,
)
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


def test_51_ioc_normalization_deduplication_and_bulk_ingest() -> None:
    assert normalize_ioc("ipv4", " 192.0.2.10 ") == ("ipv4", "192.0.2.10")
    assert normalize_ioc("ipv6", "2001:0db8:0000:0000:0000:0000:0000:0001") == ("ipv6", "2001:db8::1")
    assert normalize_ioc("domain", "Evil.EXAMPLE.com.") == ("domain", "evil.example.com")
    assert normalize_ioc("url", "HTTPS://Evil.Example.com/login?a=1#frag") == ("url", "https://evil.example.com/login?a=1")
    assert normalize_ioc("md5", "A" * 32) == ("md5", "a" * 32)
    assert normalize_ioc("sha1", "B" * 40) == ("sha1", "b" * 40)
    assert normalize_ioc("sha256", "C" * 64) == ("sha256", "c" * 64)

    for bad_type, bad_val in (("ipv4", "999.999.1.1"), ("domain", "not a domain"), ("sha256", "abc"), ("unknown", "1.2.3.4")):
        with pytest.raises(IOCValidationError):
            normalize_ioc(bad_type, bad_val)

    eng, Sess = _make_session()
    try:
        with Sess() as db:
            repo = ThreatIntelRepository()
            res = repo.bulk_ingest_iocs(
                db,
                [
                    IOCIn(ioc_type="ipv4", value="198.51.100.7", source_name="feed-a", confidence=0.8, severity="HIGH", tags=["c2"]),
                    IOCIn(ioc_type="ipv4", value="198.51.100.7", source_name="feed-b", confidence=0.9, severity="CRITICAL", tags=["actor:sim-apt"]),
                    IOCIn(ioc_type="ipv4", value="invalid-ip", source_name="feed-a"),
                ],
            )
            db.commit()
            assert res["created_count"] == 1
            assert res["deduplicated_count"] == 1
            assert res["rejected_count"] == 1
            ind = repo.lookup_ioc(db, "ipv4", "198.51.100.7")
            assert ind is not None
            assert ind.severity == "CRITICAL"
            assert len(ind.provenance_json) == 2
    finally:
        eng.dispose()


def test_52_and_53_enrichment_and_correlation_with_expired_and_no_match() -> None:
    eng, Sess = _make_session()
    try:
        with Sess() as db:
            repo = ThreatIntelRepository()
            enrich_svc = IOCEnrichmentService()
            corr_svc = ThreatCorrelationService()

            repo.create_source(db, ThreatSourceCreate(name="mock-feed", provider_type="mock_external", reliability_score=0.8))
            repo.create_source(db, ThreatSourceCreate(name="internal-feed", provider_type="internal", reliability_score=0.85))
            ind_active, _ = repo.ingest_ioc(
                db,
                IOCIn(ioc_type="domain", value="c2.example.org", source_name="mock-feed", confidence=0.85, tags=["actor:sim-group", "campaign:sim-op"]),
            )
            ind_expired, _ = repo.ingest_ioc(
                db,
                IOCIn(
                    ioc_type="ipv4",
                    value="203.0.113.9",
                    source_name="internal-feed",
                    confidence=0.9,
                    expires_at=datetime.now(timezone.utc) - timedelta(days=2),
                ),
            )
            db.commit()

            enr = enrich_svc.enrich_indicator(db, ind_active.indicator_uid)
            db.commit()
            assert enr.is_simulated is True
            assert enr.freshness_status == "fresh"
            assert enr.threat_actors_json == ["sim-group"]
            assert enr.campaigns_json == ["sim-op"]

            # Simulated intelligence match + deduplication
            c1 = corr_svc.correlate(db, CorrelationRequest(domain="C2.EXAMPLE.ORG", anomaly_score=0.8, detection_id=1))
            c2 = corr_svc.correlate(db, CorrelationRequest(domain="c2.example.org", anomaly_score=0.8, detection_id=1))
            db.commit()
            assert len(c1) == 1 and c1[0].match_type == "simulated_intelligence"
            assert c1[0].correlation_uid == c2[0].correlation_uid

            # Expired IOC -> contextual_association with low freshness weight
            c_exp = corr_svc.correlate(db, CorrelationRequest(source_ip="203.0.113.9", anomaly_score=0.7, detection_id=2))
            assert c_exp[0].match_type == "contextual_association"
            assert c_exp[0].correlation_score < 0.3

            # No match
            c_none = corr_svc.correlate(db, CorrelationRequest(source_ip="10.0.0.5", anomaly_score=0.9, detection_id=3))
            assert c_none[0].match_type == "no_match"
    finally:
        eng.dispose()


def test_54_to_58_incident_assessment_response_rollback_audit_and_e2e() -> None:
    eng, Sess = _make_session()
    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            db.commit()
            node = db.query(NetworkNode).filter(NetworkNode.node_type == "endpoint").first()
            assert node is not None

            pipe = Phase5Pipeline()
            pipe.repo.create_source(db, ThreatSourceCreate(name="internal-ti", provider_type="internal", reliability_score=0.9))
            pipe.repo.ingest_ioc(
                db,
                IOCIn(ioc_type="ipv4", value="198.51.100.42", source_name="internal-ti", confidence=0.92, severity="HIGH"),
            )
            db.commit()

            out = pipe.process_observable_event(
                db,
                features={
                    "traffic_bytes": 95000.0,
                    "connection_frequency": 120.0,
                    "failed_connections": 12.0,
                    "auth_failures": 15.0,
                    "cpu_utilization": 85.0,
                    "memory_utilization": 78.0,
                    "packet_loss_pct": 1.5,
                    "bytes_out_ratio": 0.91,
                },
                node_id=node.id,
                destination_ip="198.51.100.42",
                actor="system",
            )
            db.commit()

            assert len(out["incidents"]) == 1
            inc = out["incidents"][0]
            asm = out["assessments"][0]
            assert asm.is_deterministic is True and asm.llm_used is False
            assert len(asm.recommendations_json) >= 1

            # Lifecycle transition validation
            inc_svc = Phase5IncidentService()
            with pytest.raises(InvalidLifecycleTransitionError):
                inc_svc.transition(db, inc.incident_uid, "CONTAINED")
            db.rollback()

            inc_svc.transition(db, inc.incident_uid, "TRIAGED", actor="analyst")
            inc_svc.transition(db, inc.incident_uid, "CONTAINMENT_PENDING", actor="analyst")
            inc_svc.assign(db, inc.incident_uid, "soc-lead", actor="analyst")
            inc_svc.add_note(db, inc.incident_uid, "Verified simulated IOC match.", actor="analyst")
            db.commit()

            # Response request idempotency + approval + simulated execution + duplicate block + rollback
            resp_svc = Phase5ResponseService()
            req = Phase5ResponseRequest(
                incident_id=inc.id,
                action_type="isolate_node",
                target_ref=node.code,
                idempotency_key="idem-iso-001",
            )
            exe1, created1 = resp_svc.request_action(db, req, actor="analyst")
            exe2, created2 = resp_svc.request_action(db, req, actor="analyst")
            db.commit()
            assert created1 is True and created2 is False
            assert exe1.execution_uid == exe2.execution_uid

            executed = resp_svc.approve_and_execute(db, exe1.execution_uid, actor="analyst", reason="Approved simulation")
            db.commit()
            assert executed.status == "SIMULATED_EXECUTED"
            assert executed.simulated is True
            db.refresh(node)
            assert node.status == "isolated"

            # Duplicate approval rejected
            with pytest.raises(ResponsePolicyError):
                resp_svc.approve_and_execute(db, exe1.execution_uid, actor="analyst")
            db.rollback()

            # Rollback simulation
            rolled = resp_svc.rollback_action(db, exe1.execution_uid, actor="analyst", reason="Recovery")
            db.commit()
            assert rolled.status == "ROLLED_BACK"
            db.refresh(node)
            assert node.status == "healthy"

            # Simulated failure + rejection paths
            exe_fail, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(incident_id=inc.id, action_type="block_ioc", target_ref="198.51.100.42", idempotency_key="idem-fail-001"),
            )
            failed = resp_svc.approve_and_execute(db, exe_fail.execution_uid, actor="analyst", simulate_failure=True)
            assert failed.status == "FAILED"

            exe_rej, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(incident_id=inc.id, action_type="denylist_ioc", target_ref="198.51.100.42", idempotency_key="idem-rej-001"),
            )
            rejected = resp_svc.reject_action(db, exe_rej.execution_uid, actor="analyst", reason="Not required")
            assert rejected.status == "REJECTED"

            # Incident closure
            inc_svc.transition(db, inc.incident_uid, "RESOLVED", actor="analyst")
            inc_svc.transition(db, inc.incident_uid, "CLOSED", actor="analyst")
            db.commit()

            # Audit effectiveness & export report + append-only guard
            audit_svc = Phase5AuditService()
            eff = audit_svc.compute_effectiveness_metrics(db)
            assert eff["total_incidents"] == 1
            assert eff["audit_event_count"] >= 8
            report = audit_svc.export_incident_report(db, inc.incident_uid)
            assert report["incident"]["status"] == "CLOSED"
            assert len(report["audit_trail"]) >= 5

            first_audit = db.query(Phase5AuditEvent).first()
            assert first_audit is not None
            first_audit.outcome = "tampered"
            with pytest.raises(ValueError, match="append-only"):
                db.flush()
            db.rollback()
    finally:
        eng.dispose()


def test_phase5_api_endpoints_auth_and_migration_roundtrip(tmp_path, monkeypatch) -> None:
    # 1. Verify Alembic 0006 upgrade & downgrade on isolated SQLite
    db_file = tmp_path / "phase5_mig.db"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_file}")
    monkeypatch.setattr(settings, "allow_sqlite_fallback", False)

    cfg = Config("alembic.ini")
    command.upgrade(cfg, "head")
    eng_mig = create_engine(f"sqlite:///{db_file}")
    tables = set(inspect(eng_mig).get_table_names())
    assert {"ti_sources", "ti_indicators", "ti_enrichments", "ti_correlations", "p5_incidents", "p5_assessments", "p5_response_executions", "p5_audit_events"}.issubset(tables)
    command.downgrade(cfg, "f7a9c31e5d20")
    tables_after = set(inspect(eng_mig).get_table_names())
    assert "ti_indicators" not in tables_after
    eng_mig.dispose()

    # 2. Verify FastAPI endpoints + production fail-closed auth
    eng, Sess = _make_session()

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "analyst_api_key", "secret-phase5-key")
    try:
        client = TestClient(app)
        # Missing token rejected (403)
        r_unauth = client.post("/api/v1/threat-intel/indicators", json={"ioc_type": "ipv4", "value": "198.51.100.55"})
        assert r_unauth.status_code == 403

        # Valid token succeeds
        headers = {"X-Analyst-Token": "secret-phase5-key"}
        r_ing = client.post(
            "/api/v1/threat-intel/indicators",
            json={"ioc_type": "ipv4", "value": "198.51.100.55", "source_name": "api-feed", "confidence": 0.9},
            headers=headers,
        )
        assert r_ing.status_code == 201
        ind_uid = r_ing.json()["indicator"]["indicator_uid"]

        r_lkp = client.get("/api/v1/threat-intel/indicators/lookup", params={"ioc_type": "ipv4", "value": "198.51.100.55"}, headers=headers)
        assert r_lkp.status_code == 200
        assert r_lkp.json()["indicator_uid"] == ind_uid

        r_eff = client.get("/api/v1/threat-intel/effectiveness", headers=headers)
        assert r_eff.status_code == 200
        assert r_eff.json()["simulated_only"] is True
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
