"""Phase 8.2: End-to-end scenario suite covering all 13 operational & failure categories."""

from __future__ import annotations

import math
from unittest.mock import patch

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.models.sentinel import NetworkNode, TelemetryEvent
from app.services.phase8_evaluation import DEFAULT_SCENARIO_CATALOG, Phase8ScenarioRunner
from app.services.phase8_integration.orchestrator import CampaignIntegrationService
from app.services.seed import ensure_seeded
from app.services.telemetry import generate_phase3_campaign
from app.telemetry_engine.campaigns import CampaignConfig
from app.threat_intelligence.incidents import Phase5IncidentService
from app.threat_intelligence.models import Phase5AuditEvent, Phase5Incident, Phase5ResponseExecution
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.response import Phase5ResponseService, ResponsePolicyError
from app.threat_intelligence.schemas import IOCIn, Phase5ResponseRequest


def _make_db():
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


def test_phase82_default_scenario_catalog_and_deterministic_replay() -> None:
    eng1, Sess1 = _make_db()
    eng2, Sess2 = _make_db()
    try:
        runner = Phase8ScenarioRunner()
        res1 = []
        res2 = []
        with Sess1() as db1:
            for defn in DEFAULT_SCENARIO_CATALOG:
                res1.append(runner.run_scenario(db1, defn, processing_scope="s-eval"))
            db1.commit()
        with Sess2() as db2:
            for defn in DEFAULT_SCENARIO_CATALOG:
                res2.append(runner.run_scenario(db2, defn, processing_scope="s-eval"))
            db2.commit()

        for r1, r2 in zip(res1, res2):
            assert r1["completed_count"] == r1["records_count"] > 0
            assert r1["anomalies_flagged"] == r2["anomalies_flagged"]
            assert [round(x.ml_anomaly_score or 0.0, 6) for x in r1["records"]] == [
                round(x.ml_anomaly_score or 0.0, 6) for x in r2["records"]
            ]
    finally:
        eng1.dispose()
        eng2.dispose()


def test_phase82_ioc_positive_negative_and_response_lifecycle() -> None:
    eng, Sess = _make_db()
    try:
        with Sess() as db:
            ThreatIntelRepository().ingest_ioc(
                db,
                IOCIn(ioc_type="ipv4", value="203.0.113.77", confidence=0.92, source_name="p8-scenario"),
            )
            camp = generate_phase3_campaign(
                db, CampaignConfig(scenario_id="multi_stage_apt_campaign", seed=8201, max_events=4)
            )
            events = list(
                db.scalars(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == camp["campaign_uid"])).all()
            )
            svc = CampaignIntegrationService()

            # IOC-negative event -> no incident created
            neg_out = svc.process_event(
                db,
                events[0].id,
                processing_scope="ioc-neg",
                overrides={"destination_ip": "10.99.99.99"},
            )
            assert neg_out.status == "COMPLETED"
            assert neg_out.incident_uids == []

            # IOC-positive event -> incident created
            pos_out = svc.process_event(
                db,
                events[1].id,
                processing_scope="ioc-pos",
                overrides={"destination_ip": "203.0.113.77"},
            )
            assert pos_out.status == "COMPLETED"
            assert len(pos_out.incident_uids) == 1
            inc_uid = pos_out.incident_uids[0]

            # Repeated event processing -> DUPLICATE
            dup_out = svc.process_event(
                db,
                events[1].id,
                processing_scope="ioc-pos",
                overrides={"destination_ip": "203.0.113.77"},
            )
            assert dup_out.status == "DUPLICATE"
            assert dup_out.duplicate is True

            # Incident investigation + response rejection
            inc_svc = Phase5IncidentService()
            resp_svc = Phase5ResponseService()
            inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == inc_uid))
            assert inc is not None
            inc_svc.transition(db, inc_uid, new_status="TRIAGED", actor="soc-1")
            inc_svc.add_note(db, inc_uid, note="Verified IOC match in Phase 8 scenario", actor="soc-1")

            rej_exe, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc.id,
                    action_type="block_ioc",
                    target_ref="203.0.113.77",
                    idempotency_key="p8-rej-1",
                ),
                actor="soc-1",
            )
            rej_res = resp_svc.reject_action(db, rej_exe.execution_uid, actor="soc-lead", reason="False alarm check")
            assert rej_res.status == "REJECTED"
            # Rejected action cannot be approved/executed
            try:
                resp_svc.approve_and_execute(db, rej_exe.execution_uid, actor="soc-lead")
                raise AssertionError("Rejected action should not execute")
            except ResponsePolicyError:
                pass

            # Approve -> simulated execute -> rollback -> audit verification
            app_exe, _ = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc.id,
                    action_type="block_ioc",
                    target_ref="203.0.113.77",
                    idempotency_key="p8-app-1",
                ),
                actor="soc-1",
            )
            exec_res = resp_svc.approve_and_execute(db, app_exe.execution_uid, actor="soc-lead")
            assert exec_res.status == "SIMULATED_EXECUTED"
            assert exec_res.simulated is True

            rb_res = resp_svc.rollback_action(db, app_exe.execution_uid, actor="soc-lead")
            assert rb_res.status == "ROLLED_BACK"

            db.commit()
            audit_rows = list(
                db.scalars(
                    select(Phase5AuditEvent).where(
                        Phase5AuditEvent.object_id.in_([inc_uid, rej_exe.execution_uid, app_exe.execution_uid])
                    )
                ).all()
            )
            assert len(audit_rows) >= 6
            assert db.query(Phase5ResponseExecution).count() == 2
    finally:
        eng.dispose()


def test_phase82_invalid_telemetry_and_pipeline_recovery() -> None:
    eng, Sess = _make_db()
    try:
        with Sess() as db:
            node = db.scalar(select(NetworkNode))
            assert node is not None
            bad = TelemetryEvent(
                event_uid="EVT-P82-INF",
                source_node_id=node.id,
                traffic_bytes=-1.0,
                connection_frequency=2.0,
                failed_connections=0.0,
                auth_failures=0.0,
                cpu_utilization=10.0,
                memory_utilization=20.0,
                packet_loss_pct=0.0,
                bytes_out_ratio=0.5,
            )
            good = TelemetryEvent(
                event_uid="EVT-P82-GOOD",
                source_node_id=node.id,
                traffic_bytes=5000.0,
                connection_frequency=5.0,
                failed_connections=0.0,
                auth_failures=0.0,
                cpu_utilization=20.0,
                memory_utilization=30.0,
                packet_loss_pct=0.1,
                bytes_out_ratio=0.4,
            )
            db.add_all([bad, good])
            db.commit()

            svc = CampaignIntegrationService()
            bad_out = svc.process_event(db, bad.id, processing_scope="p82-inv")
            assert bad_out.status == "FAILED"

            with patch.object(svc.pipeline, "process_observable_event", side_effect=ConnectionError("db blip")):
                fail_out = svc.process_event(db, good.id, processing_scope="p82-rec")
            assert fail_out.status == "RETRYABLE_FAILURE"

            rec_out = svc.retry_record(db, fail_out.processing_uid)
            assert rec_out.status == "COMPLETED"
            assert rec_out.attempt_count == 2
    finally:
        eng.dispose()
