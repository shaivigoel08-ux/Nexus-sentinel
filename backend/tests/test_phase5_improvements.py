"""Phase 5.1 improvement pass tests: 5.1A read auth, 5.1B correlation, 5.1C concurrency, 5.1D sanitization, 5.1E bulk metrics, 5.1F coverage."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.models.sentinel import NetworkNode
from app.threat_intelligence.audit import Phase5AuditService
from app.threat_intelligence.correlation import ThreatCorrelationService
from app.threat_intelligence.incidents import Phase5IncidentService
from app.threat_intelligence.ioc_utils import bound_dedupe_key
from app.threat_intelligence.models import Phase5AuditEvent, Phase5Incident, Phase5ResponseExecution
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


def test_51a_all_get_endpoints_require_analyst_auth_and_fail_closed(monkeypatch) -> None:
    eng, Sess = _make_session()

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    get_routes = [
        ("/api/v1/threat-intel/sources", {}),
        ("/api/v1/threat-intel/indicators", {}),
        ("/api/v1/threat-intel/indicators/lookup", {"ioc_type": "ipv4", "value": "198.51.100.1"}),
        ("/api/v1/threat-intel/indicators/IOC-MISSING/enrichments", {}),
        ("/api/v1/threat-intel/correlations", {}),
        ("/api/v1/threat-intel/incidents", {}),
        ("/api/v1/threat-intel/incidents/P5-INC-MISSING", {}),
        ("/api/v1/threat-intel/incidents/P5-INC-MISSING/report", {}),
        ("/api/v1/threat-intel/response/catalogue", {}),
        ("/api/v1/threat-intel/response/executions", {}),
        ("/api/v1/threat-intel/audit", {}),
        ("/api/v1/threat-intel/effectiveness", {}),
    ]
    try:
        client = TestClient(app)
        # 1. Production with unconfigured key -> 503 fail-closed
        monkeypatch.setattr(settings, "environment", "production")
        monkeypatch.setattr(settings, "analyst_api_key", "")
        for path, params in get_routes:
            r = client.get(path, params=params)
            assert r.status_code == 503, f"Expected 503 for {path}, got {r.status_code}"

        # 2. Production with missing or wrong key -> 403
        monkeypatch.setattr(settings, "analyst_api_key", "p51-secret")
        for path, params in get_routes:
            r_missing = client.get(path, params=params)
            assert r_missing.status_code == 403, f"Expected 403 (missing) for {path}, got {r_missing.status_code}"
            r_wrong = client.get(path, params=params, headers={"X-Analyst-Token": "wrong"})
            assert r_wrong.status_code == 403, f"Expected 403 (wrong) for {path}, got {r_wrong.status_code}"

        # 3. Valid token succeeds (or 404 for nonexistent UIDs)
        headers = {"X-Analyst-Token": "p51-secret"}
        for path, params in get_routes:
            r_ok = client.get(path, params=params, headers=headers)
            assert r_ok.status_code in (200, 404), f"Unexpected {r_ok.status_code} for {path}"
    finally:
        app.dependency_overrides.clear()
        eng.dispose()


def test_51b_expired_ioc_precedence_and_source_variants() -> None:
    eng, Sess = _make_session()
    try:
        with Sess() as db:
            repo = ThreatIntelRepository()
            corr = ThreatCorrelationService()
            repo.create_source(db, ThreatSourceCreate(name="real-feed", provider_type="internal", reliability_score=0.9))
            repo.create_source(db, ThreatSourceCreate(name="mock-feed", provider_type="mock_external", reliability_score=0.8))

            past = datetime.now(timezone.utc) - timedelta(days=3)
            repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="198.51.100.10", source_name="real-feed", confidence=0.9))
            repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="198.51.100.11", source_name="real-feed", confidence=0.9, expires_at=past))
            repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="198.51.100.12", source_name="mock-feed", confidence=0.9))
            repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="198.51.100.13", source_name="mock-feed", confidence=0.9, expires_at=past))
            db.commit()

            c_active_real = corr.correlate(db, CorrelationRequest(source_ip="198.51.100.10", anomaly_score=0.8, detection_id=10))
            c_exp_real = corr.correlate(db, CorrelationRequest(source_ip="198.51.100.11", anomaly_score=0.8, detection_id=11))
            c_active_mock = corr.correlate(db, CorrelationRequest(source_ip="198.51.100.12", anomaly_score=0.8, detection_id=12))
            c_exp_mock = corr.correlate(db, CorrelationRequest(source_ip="198.51.100.13", anomaly_score=0.8, detection_id=13))
            c_unknown = corr.correlate(db, CorrelationRequest(source_ip="203.0.113.250", anomaly_score=0.8, detection_id=14))

            assert c_active_real[0].match_type == "direct_ioc_match"
            assert c_exp_real[0].match_type == "contextual_association"
            assert c_active_mock[0].match_type == "simulated_intelligence"
            assert c_exp_mock[0].match_type == "contextual_association"
            assert c_unknown[0].match_type == "no_match"
    finally:
        eng.dispose()


def test_51c_51d_51e_51f_concurrency_sanitization_bulk_metrics_and_http_lifecycle(monkeypatch) -> None:
    eng, Sess = _make_session()

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "analyst_api_key", "p51-secret")
    headers = {"X-Analyst-Token": "p51-secret"}

    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            db.commit()
            node = db.query(NetworkNode).filter(NetworkNode.node_type == "endpoint").first()
            assert node is not None

            # 5.1D Sanitization: rejects markup and oversized input, preserves valid Unicode
            inc_svc = Phase5IncidentService()
            from fastapi import HTTPException

            with pytest.raises(HTTPException) as exc_xss:
                inc_svc.create_incident(db, Phase5IncidentCreate(title="<script>alert(1)</script>"))
            assert exc_xss.value.status_code == 422

            with pytest.raises(HTTPException) as exc_len:
                inc_svc.add_note(db, "P5-INC-NONE", "A" * 1001)
            assert exc_len.value.status_code == 422

            inc_uni, _ = inc_svc.create_incident(
                db,
                Phase5IncidentCreate(title="Alerta crítico en café-node — revisión", description="Descripción válida", source_node_id=node.id),
            )
            inc_svc.add_note(db, inc_uni.incident_uid, "Nota Unicode: acción verificada")
            inc_svc.add_evidence(db, inc_uni.incident_uid, {"type": "packet_summary", "detail": "observed"})
            inc_other, _ = inc_svc.create_incident(db, Phase5IncidentCreate(title="Related incident"))
            inc_svc.link_related(db, inc_uni.incident_uid, inc_other.incident_uid)
            db.commit()
            assert "café-node" in inc_uni.title
            assert len(inc_uni.evidence_json) == 1
            assert inc_other.id in inc_uni.related_incident_ids_json

            # 5.1F MITRE ATT&CK negative test (no evidence => empty mitre_techniques_json)
            asm_svc = ThreatAssessmentService()
            asm_empty = asm_svc.assess_incident(db, inc_other.incident_uid)
            db.commit()
            assert asm_empty.mitre_techniques_json == []

        # 5.1F HTTP Lifecycle + Response + Audit + Concurrent double-approve
        client = TestClient(app)
        uid = inc_uni.incident_uid
        assert client.post(f"/api/v1/threat-intel/incidents/{uid}/transition", json={"new_status": "TRIAGED"}, headers=headers).status_code == 200
        assert client.post(f"/api/v1/threat-intel/incidents/{uid}/assess", headers=headers).status_code == 200
        assert client.get(f"/api/v1/threat-intel/incidents/{uid}/report", headers=headers).status_code == 200

        r_req = client.post(
            "/api/v1/threat-intel/response/request",
            json={"incident_id": inc_uni.id, "action_type": "isolate_node", "target_ref": node.code, "idempotency_key": "p51-idem-1"},
            headers=headers,
        )
        assert r_req.status_code == 201
        exe_uid = r_req.json()["execution_uid"]

        r_app1 = client.post(f"/api/v1/threat-intel/response/{exe_uid}/approve", json={"reason": "first"}, headers=headers)
        assert r_app1.status_code == 200
        r_app2 = client.post(f"/api/v1/threat-intel/response/{exe_uid}/approve", json={"reason": "duplicate"}, headers=headers)
        assert r_app2.status_code == 409

        r_rb = client.post(f"/api/v1/threat-intel/response/{exe_uid}/rollback", json={"reason": "recover"}, headers=headers)
        assert r_rb.status_code == 200
        assert r_rb.json()["status"] == "ROLLED_BACK"

        r_aud = client.get("/api/v1/threat-intel/audit", headers=headers)
        assert r_aud.status_code == 200
        assert r_aud.json()["pagination"]["total"] >= 4

        # 5.1E Effectiveness metrics bulk query equivalence
        with Sess() as db:
            eff = Phase5AuditService().compute_effectiveness_metrics(db)
            assert eff["total_incidents"] == 2
            assert eff["total_response_executions"] == 1
            assert eff["executions_by_status"]["ROLLED_BACK"] == 1
    finally:
        app.dependency_overrides.clear()
        eng.dispose()


def test_59_correlation_node_isolation_key_bounds_and_race_recovery(tmp_path) -> None:
    db_path = tmp_path / "p59_corr.db"
    eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    try:
        with Sess() as db:
            seed_enterprise_twin(db, seed=42)
            repo = ThreatIntelRepository()
            corr = ThreatCorrelationService()
            nodes = db.query(NetworkNode).order_by(NetworkNode.id).limit(2).all()
            n1, n2 = nodes[0], nodes[1]

            long_url = "https://evil.example.org/" + ("a" * 300)
            repo.ingest_ioc(db, IOCIn(ioc_type="url", value=long_url, source_name="feed-59", confidence=0.9))
            db.commit()

            # Same IOC, different nodes without detection/telemetry IDs -> distinct records
            c1 = corr.correlate(db, CorrelationRequest(url=long_url, node_id=n1.id, anomaly_score=0.8))
            c2 = corr.correlate(db, CorrelationRequest(url=long_url, node_id=n2.id, anomaly_score=0.8))
            db.commit()
            assert len(c1) == 1 and len(c2) == 1
            assert c1[0].correlation_uid != c2[0].correlation_uid
            assert len(c1[0].dedupe_key) <= 256
            assert len(c2[0].dedupe_key) <= 256

            # Same IOC, same node -> deduplicated
            c1_dup = corr.correlate(db, CorrelationRequest(url=long_url, node_id=n1.id, anomaly_score=0.8))
            assert c1_dup[0].correlation_uid == c1[0].correlation_uid

            # Simulate concurrent race on ThreatCorrelation insert (skip pre-check once via monkeypatch)
            repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="198.51.100.77", source_name="feed-59", confidence=0.9))
            db.commit()
            with Sess() as db_win:
                winning = corr.correlate(db_win, CorrelationRequest(source_ip="198.51.100.77", node_id=n1.id, anomaly_score=0.85))
                db_win.commit()
                winning_uid = winning[0].correlation_uid

            orig_scalar = db.scalar
            skipped = {"done": False}

            def _stale_precheck_scalar(stmt, *args, **kwargs):
                sql_str = str(stmt)
                if not skipped["done"] and "ti_correlations" in sql_str:
                    skipped["done"] = True
                    return None
                return orig_scalar(stmt, *args, **kwargs)

            db.scalar = _stale_precheck_scalar  # type: ignore[method-assign]
            recovered = corr.correlate(db, CorrelationRequest(source_ip="198.51.100.77", node_id=n1.id, anomaly_score=0.85))
            db.scalar = orig_scalar  # type: ignore[method-assign]
            assert recovered[0].correlation_uid == winning_uid
    finally:
        eng.dispose()


def test_59_ioc_source_incident_and_response_conflict_recovery_and_unrelated_errors(tmp_path) -> None:
    db_path = tmp_path / "p59_race.db"
    eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    try:
        repo = ThreatIntelRepository()
        inc_svc = Phase5IncidentService()
        resp_svc = Phase5ResponseService()

        # 1. Source & IOC concurrent insert recovery + unrelated pending object preservation
        with Sess() as db_win:
            src_win = repo.get_or_create_source(db_win, name="race-feed")
            ind_win, _ = repo.ingest_ioc(db_win, IOCIn(ioc_type="ipv4", value="203.0.113.77", source_name="race-feed", confidence=0.8))
            db_win.commit()
            src_win_uid = src_win.source_uid
            ind_win_uid = ind_win.indicator_uid

        with Sess() as db:
            # Unrelated pending object in caller transaction
            keep_inc, _ = inc_svc.create_incident(db, Phase5IncidentCreate(title="Unrelated pending incident"))

            orig_scalar = db.scalar
            skip_src = {"done": False}
            skip_ind = {"done": False}

            def _stale_ioc_scalar(stmt, *args, **kwargs):
                s = str(stmt)
                if not skip_src["done"] and "ti_sources" in s:
                    skip_src["done"] = True
                    return None
                if not skip_ind["done"] and "ti_indicators" in s:
                    skip_ind["done"] = True
                    return None
                return orig_scalar(stmt, *args, **kwargs)

            db.scalar = _stale_ioc_scalar  # type: ignore[method-assign]
            got_src = repo.get_or_create_source(db, name="race-feed")
            got_ind, created_ind = repo.ingest_ioc(db, IOCIn(ioc_type="ipv4", value="203.0.113.77", source_name="race-feed", confidence=0.9))
            db.scalar = orig_scalar  # type: ignore[method-assign]
            db.commit()

            assert got_src.source_uid == src_win_uid
            assert created_ind is False
            assert got_ind.indicator_uid == ind_win_uid
            assert inc_svc.get_incident(db, keep_inc.incident_uid) is not None

        # 2. Incident concurrent dedupe recovery (no duplicate evidence/timeline) + oversized correlation key
        long_url = "https://bad.example.net/" + ("x" * 300)
        with Sess() as db:
            repo.ingest_ioc(db, IOCIn(ioc_type="url", value=long_url, source_name="race-feed", confidence=0.9))
            corrs = ThreatCorrelationService().correlate(db, CorrelationRequest(url=long_url, anomaly_score=0.9))
            inc_long, _ = inc_svc.create_from_correlation(db, corrs[0])
            db.commit()
            assert inc_long.dedupe_key is not None and len(inc_long.dedupe_key) <= 256

        with Sess() as db_win:
            inc_win, _ = inc_svc.create_incident(
                db_win,
                Phase5IncidentCreate(title="Race incident", dedupe_key="race-inc-key"),
                initial_evidence=[{"correlation_uid": "CORR-1", "detail": "first"}],
            )
            db_win.commit()
            inc_win_uid = inc_win.incident_uid

        with Sess() as db:
            orig_scalar = db.scalar
            skip_inc = {"done": False}

            def _stale_inc_scalar(stmt, *args, **kwargs):
                if not skip_inc["done"] and "p5_incidents" in str(stmt):
                    skip_inc["done"] = True
                    return None
                return orig_scalar(stmt, *args, **kwargs)

            db.scalar = _stale_inc_scalar  # type: ignore[method-assign]
            rec_inc, rec_created = inc_svc.create_incident(
                db,
                Phase5IncidentCreate(title="Race incident", dedupe_key="race-inc-key"),
                initial_evidence=[{"correlation_uid": "CORR-1", "detail": "first"}],
            )
            db.scalar = orig_scalar  # type: ignore[method-assign]
            db.commit()
            assert rec_created is False
            assert rec_inc.incident_uid == inc_win_uid
            assert len(rec_inc.evidence_json) == 1

        # 3. Response idempotency recovery preserves original status & avoids duplicate timeline/audit
        with Sess() as db_win:
            exe_win, _ = resp_svc.request_action(
                db_win,
                Phase5ResponseRequest(incident_id=inc_win.id, action_type="block_ioc", target_ref="203.0.113.77", idempotency_key="race-resp-key"),
            )
            resp_svc.approve_and_execute(db_win, exe_win.execution_uid)
            db_win.commit()
            exe_win_uid = exe_win.execution_uid

        with Sess() as db:
            inc_before = db.get(type(inc_win), inc_win.id)
            tl_before = len(inc_before.timeline_json)
            orig_scalar = db.scalar
            skip_resp = {"done": False}

            def _stale_resp_scalar(stmt, *args, **kwargs):
                if not skip_resp["done"] and "p5_response_executions" in str(stmt):
                    skip_resp["done"] = True
                    return None
                return orig_scalar(stmt, *args, **kwargs)

            db.scalar = _stale_resp_scalar  # type: ignore[method-assign]
            rec_exe, rec_resp_created = resp_svc.request_action(
                db,
                Phase5ResponseRequest(incident_id=inc_win.id, action_type="block_ioc", target_ref="203.0.113.77", idempotency_key="race-resp-key"),
            )
            db.scalar = orig_scalar  # type: ignore[method-assign]
            db.commit()
            assert rec_resp_created is False
            assert rec_exe.execution_uid == exe_win_uid
            assert rec_exe.status == "SIMULATED_EXECUTED"
            db.refresh(inc_before)
            assert len(inc_before.timeline_json) == tl_before

        # 4. Unrelated IntegrityError (e.g., NOT NULL violation when execution_uid is forced None) is re-raised
        from sqlalchemy.exc import IntegrityError
        with Sess() as db:
            with pytest.raises(IntegrityError):
                with db.begin_nested():
                    from app.threat_intelligence.models import Phase5ResponseExecution
                    db.add(Phase5ResponseExecution(execution_uid=None, idempotency_key="bad", incident_id=inc_win.id, action_type="block_ioc", target_ref="x", requested_by="a"))  # type: ignore[arg-type]
                    db.flush()
    finally:
        eng.dispose()


def test_510_bound_dedupe_key_shared_helper() -> None:
    assert bound_dedupe_key("short-key", 256) == "short-key"
    exact = "a" * 256
    assert bound_dedupe_key(exact, 256) == exact

    oversized = "k:" + "x" * 300
    bounded_a = bound_dedupe_key(oversized, 256)
    bounded_b = bound_dedupe_key(oversized, 256)
    assert bounded_a == bounded_b
    assert len(bounded_a) == 256
    assert len(bounded_a.split(":")[-1]) == 64

    with pytest.raises(ValueError, match=">= 66"):
        bound_dedupe_key("abc", 65)
    with pytest.raises(ValueError, match=">= 66"):
        bound_dedupe_key("abc", 64)


def test_510_service_level_unrelated_integrity_errors_propagate(monkeypatch) -> None:
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(eng, "connect")
    def _enable_fk(dbapi_conn, _conn_record):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    repo = ThreatIntelRepository()
    corr_svc = ThreatCorrelationService()
    inc_svc = Phase5IncidentService()
    resp_svc = Phase5ResponseService()

    try:
        with Sess() as db:
            # 1. get_or_create_source propagates NOT NULL IntegrityError
            with pytest.raises(IntegrityError):
                repo.get_or_create_source(db, name=None)  # type: ignore[arg-type]
            src = repo.get_or_create_source(
                db,
                name="valid-source",
                provider_type="mock_external",
                reliability_score=0.8,
            )
            db.commit()

            # 2. ingest_ioc propagates NOT NULL IntegrityError (dedupe_key=None)
            with monkeypatch.context() as m:
                m.setattr("app.threat_intelligence.repositories.build_ioc_dedupe_key", lambda *_a: None)
                with pytest.raises(IntegrityError):
                    repo.ingest_ioc(
                        db,
                        IOCIn(
                            ioc_type="ipv4",
                            value="198.51.100.77",
                            source_name=src.name,
                            severity="HIGH",
                            confidence=0.9,
                        ),
                    )
            repo.ingest_ioc(
                db,
                IOCIn(
                    ioc_type="ipv4",
                    value="198.51.100.88",
                    source_name=src.name,
                    severity="HIGH",
                    confidence=0.9,
                ),
            )
            db.commit()

            # 3. correlate propagates FK IntegrityError (nonexistent detection_id)
            with pytest.raises(IntegrityError):
                corr_svc.correlate(
                    db,
                    CorrelationRequest(src_ip="198.51.100.88", detection_id=999999),
                )

            # 4. create_incident propagates FK IntegrityError (nonexistent source_node_id)
            with pytest.raises(IntegrityError):
                inc_svc.create_incident(
                    db,
                    Phase5IncidentCreate(
                        title="FK failure incident",
                        source_node_id=999999,
                        dedupe_key="fk-fail-inc",
                    ),
                )
            inc, created = inc_svc.create_incident(
                db,
                Phase5IncidentCreate(title="Valid incident", dedupe_key="valid-inc-510"),
            )
            assert created is True
            db.commit()

            # 5. request_action propagates NOT NULL IntegrityError (target_ref=None)
            bad_resp = Phase5ResponseRequest.model_construct(
                incident_id=inc.id,
                action_type="block_ioc",
                target_ref=None,
                parameters={},
                idempotency_key="not-null-fail-resp",
                reason=None,
            )
            with pytest.raises(IntegrityError):
                resp_svc.request_action(db, bad_resp)
            exe, exe_created = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc.id,
                    action_type="block_ioc",
                    target_ref="198.51.100.88",
                    idempotency_key="valid-resp-510",
                ),
            )
            assert exe_created is True
            db.commit()
    finally:
        eng.dispose()


def test_510_response_concurrency_and_transaction_safety(monkeypatch) -> None:
    eng, Sess = _make_session()
    inc_svc = Phase5IncidentService()
    resp_svc = Phase5ResponseService()

    def _counts(db, inc_id: int) -> tuple[int, int]:
        inc = db.get(Phase5Incident, inc_id)
        tl_count = len(inc.timeline_json) if inc else 0
        audit_count = len(db.scalars(select(Phase5AuditEvent)).all())
        return tl_count, audit_count

    try:
        with Sess() as db:
            seed_enterprise_twin(db)
            db.commit()
            node = db.scalar(select(NetworkNode))
            assert node is not None
            initial_node_status = node.status
            inc, _ = inc_svc.create_incident(
                db,
                Phase5IncidentCreate(title="Concurrency test incident", dedupe_key="conc-inc-510"),
            )
            db.commit()
            inc_id = inc.id
            node_code = node.code

            # A. Approval followed by rejection -> ResponsePolicyError, zero extra timeline/audit events
            exe_a, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc_id,
                    action_type="isolate_node",
                    target_ref=node_code,
                    idempotency_key="conc-a",
                ),
            )
            resp_svc.approve_and_execute(db, exe_a.execution_uid, actor="analyst-a")
            db.commit()
            db.refresh(node)
            assert exe_a.status == "SIMULATED_EXECUTED"
            assert node.status == "isolated"

            tl_a, aud_a = _counts(db, inc_id)
            with pytest.raises(ResponsePolicyError):
                resp_svc.reject_action(db, exe_a.execution_uid, actor="analyst-b")
            db.rollback()
            db.refresh(exe_a)
            db.refresh(node)
            assert exe_a.status == "SIMULATED_EXECUTED"
            assert node.status == "isolated"
            assert _counts(db, inc_id) == (tl_a, aud_a)

            # B. Rejection followed by approval -> ResponsePolicyError, zero extra timeline/audit events
            exe_b, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc_id,
                    action_type="block_ioc",
                    target_ref="203.0.113.55",
                    idempotency_key="conc-b",
                ),
            )
            resp_svc.reject_action(db, exe_b.execution_uid, actor="analyst-a")
            db.commit()
            assert exe_b.status == "REJECTED"

            tl_b, aud_b = _counts(db, inc_id)
            with pytest.raises(ResponsePolicyError):
                resp_svc.approve_and_execute(db, exe_b.execution_uid, actor="analyst-b")
            db.rollback()
            db.refresh(exe_b)
            assert exe_b.status == "REJECTED"
            assert _counts(db, inc_id) == (tl_b, aud_b)

            # C. Duplicate rollback -> second rollback raises ResponsePolicyError, node status preserved
            resp_svc.rollback_action(db, exe_a.execution_uid, actor="analyst-a")
            db.commit()
            db.refresh(node)
            assert exe_a.status == "ROLLED_BACK"
            assert node.status == initial_node_status

            tl_c, aud_c = _counts(db, inc_id)
            with pytest.raises(ResponsePolicyError):
                resp_svc.rollback_action(db, exe_a.execution_uid, actor="analyst-b")
            db.rollback()
            db.refresh(exe_a)
            db.refresh(node)
            assert exe_a.status == "ROLLED_BACK"
            assert node.status == initial_node_status
            assert _counts(db, inc_id) == (tl_c, aud_c)

            # D. Invalid transitions & nonexistent execution
            with pytest.raises(ResponsePolicyError):
                resp_svc.approve_and_execute(db, exe_a.execution_uid)
            with pytest.raises(ResponsePolicyError):
                resp_svc.rollback_action(db, exe_b.execution_uid)
            with pytest.raises(LookupError):
                resp_svc.reject_action(db, "RESP-DOES-NOT-EXIST")
            with pytest.raises(LookupError):
                resp_svc.rollback_action(db, "RESP-DOES-NOT-EXIST")

        # E. Deterministic stale-read race simulation (distinct from true parallel PostgreSQL row-lock contention)
        with Sess() as db_setup:
            exe_race1, _ = resp_svc.request_action(
                db_setup,
                Phase5ResponseRequest(
                    incident_id=inc_id,
                    action_type="block_ioc",
                    target_ref="203.0.113.88",
                    idempotency_key="conc-race-1",
                ),
            )
            exe_race2, _ = resp_svc.request_action(
                db_setup,
                Phase5ResponseRequest(
                    incident_id=inc_id,
                    action_type="quarantine_asset",
                    target_ref=node_code,
                    idempotency_key="conc-race-2",
                ),
            )
            resp_svc.approve_and_execute(db_setup, exe_race2.execution_uid, actor="analyst-setup")
            db_setup.commit()
            race1_uid = exe_race1.execution_uid
            race2_uid = exe_race2.execution_uid

        # E1: db_lose reads PENDING_APPROVAL into its identity map, db_win approves first, db_lose reject fails
        with Sess() as db_lose, Sess() as db_win:
            stale_exe = db_lose.scalar(
                select(Phase5ResponseExecution).where(Phase5ResponseExecution.execution_uid == race1_uid)
            )
            assert stale_exe is not None and stale_exe.status == "PENDING_APPROVAL"

            resp_svc.approve_and_execute(db_win, race1_uid, actor="winner")
            db_win.commit()
            tl_e1, aud_e1 = _counts(db_win, inc_id)

            with pytest.raises(ResponsePolicyError, match="concurrently modified"):
                resp_svc.reject_action(db_lose, race1_uid, actor="loser")
            db_lose.rollback()
            assert _counts(db_win, inc_id) == (tl_e1, aud_e1)

        # E2: db_lose reads SIMULATED_EXECUTED into its identity map, db_win rolls back first, db_lose rollback fails
        with Sess() as db_lose, Sess() as db_win:
            stale_exe2 = db_lose.scalar(
                select(Phase5ResponseExecution).where(Phase5ResponseExecution.execution_uid == race2_uid)
            )
            assert stale_exe2 is not None and stale_exe2.status == "SIMULATED_EXECUTED"

            resp_svc.rollback_action(db_win, race2_uid, actor="winner")
            db_win.commit()
            tl_e2, aud_e2 = _counts(db_win, inc_id)

            with pytest.raises(ResponsePolicyError, match="concurrently modified"):
                resp_svc.rollback_action(db_lose, race2_uid, actor="loser")
            db_lose.rollback()

            check_node = db_win.scalar(select(NetworkNode).where(NetworkNode.code == node_code))
            assert check_node is not None and check_node.status == initial_node_status
            assert _counts(db_win, inc_id) == (tl_e2, aud_e2)

        # F. HTTP-level 409 / 404 verification
        def _override_db():
            with Sess() as db_http:
                yield db_http

        app.dependency_overrides[get_db] = _override_db
        monkeypatch.setattr(settings, "analyst_api_key", "test-analyst-token-510")
        client = TestClient(app)
        headers = {"X-Analyst-Token": "test-analyst-token-510"}
        try:
            r_reject = client.post(
                f"/api/v1/threat-intel/response/{race1_uid}/reject",
                json={"reason": "late reject"},
                headers=headers,
            )
            assert r_reject.status_code == 409

            r_rollback = client.post(
                f"/api/v1/threat-intel/response/{race2_uid}/rollback",
                json={"reason": "duplicate rollback"},
                headers=headers,
            )
            assert r_rollback.status_code == 409

            r_missing = client.post(
                "/api/v1/threat-intel/response/RESP-NONEXISTENT/reject",
                json={"reason": "missing"},
                headers=headers,
            )
            assert r_missing.status_code == 404
        finally:
            app.dependency_overrides.pop(get_db, None)
    finally:
        eng.dispose()
