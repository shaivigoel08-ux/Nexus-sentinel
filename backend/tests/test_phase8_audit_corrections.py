"""Phase 8.1 regression tests for P8-02 (exception/lease lifecycle) and P8-03 (pagination)."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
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
from app.services.phase8_integration.models import Phase8IntegrationRecord
from app.services.phase8_integration.orchestrator import (
    CampaignIntegrationService,
    IntegrationConflictError,
    RetryableIntegrationError,
)
from app.services.seed import ensure_seeded
from app.services.telemetry import generate_phase3_campaign
from app.telemetry_engine.campaigns import CampaignConfig
from app.threat_intelligence.models import Phase5Incident
from app.threat_intelligence.repositories import ThreatIntelRepository
from app.threat_intelligence.schemas import IOCIn


def _make_memory_db():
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


def _make_file_db(db_file: Path):
    eng = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )

    @event.listens_for(eng, "connect")
    def _pragma(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA journal_mode=WAL")
        cur.close()

    import app.models.sentinel  # noqa: F401
    import app.threat_intelligence.models  # noqa: F401
    import app.services.phase8_integration.models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    with Sess() as db:
        ensure_seeded(db)
    return eng, Sess


def test_p802_exception_classification_and_retry_eligibility() -> None:
    eng, Sess = _make_memory_db()
    try:
        with Sess() as db:
            node = db.scalar(select(NetworkNode))
            assert node is not None
            evs = []
            for idx in range(5):
                ev = TelemetryEvent(
                    event_uid=f"EVT-P802-{idx}",
                    source_node_id=node.id,
                    traffic_bytes=1200.0,
                    connection_frequency=3.0,
                    failed_connections=0.0,
                    auth_failures=0.0,
                    cpu_utilization=15.0,
                    memory_utilization=25.0,
                    packet_loss_pct=0.0,
                    bytes_out_ratio=0.5,
                )
                db.add(ev)
                evs.append(ev)
            db.commit()

            svc = CampaignIntegrationService()

            # 1. TypeError -> non-retryable FAILED
            with patch.object(svc.pipeline, "process_observable_event", side_effect=TypeError("bad type")):
                out_type = svc.process_event(db, evs[0].id, processing_scope="p802-type")
            assert out_type.status == "FAILED"
            assert out_type.error_category == "non_retryable_TypeError"

            # 2. AttributeError -> non-retryable FAILED
            with patch.object(svc.pipeline, "process_observable_event", side_effect=AttributeError("missing attr")):
                out_attr = svc.process_event(db, evs[1].id, processing_scope="p802-attr")
            assert out_attr.status == "FAILED"
            assert out_attr.error_category == "non_retryable_AttributeError"

            # 3. Unexpected internal RuntimeError -> FAILED (no raw stack trace leaked)
            with patch.object(svc.pipeline, "process_observable_event", side_effect=RuntimeError("secret internal")):
                out_int = svc.process_event(db, evs[2].id, processing_scope="p802-int")
            assert out_int.status == "FAILED"
            assert out_int.error_category == "internal_RuntimeError"
            assert "secret internal" not in (out_int.error_message or "")

            # 4. FAILED record cannot be retried
            with pytest.raises(IntegrationConflictError):
                svc.retry_record(db, out_type.processing_uid)

            # 5. Recognized transient RetryableIntegrationError -> RETRYABLE_FAILURE -> retry succeeds
            with patch.object(svc.pipeline, "process_observable_event", side_effect=RetryableIntegrationError("temp")):
                out_tr = svc.process_event(db, evs[3].id, processing_scope="p802-tr")
            assert out_tr.status == "RETRYABLE_FAILURE"
            retried = svc.retry_record(db, out_tr.processing_uid)
            assert retried.status == "COMPLETED"
            assert retried.attempt_count == 2
    finally:
        eng.dispose()


def test_p802_stale_processing_recovery_active_lease_and_concurrency(tmp_path: Path) -> None:
    eng, Sess = _make_file_db(tmp_path / "p802_lease.db")
    try:
        with Sess() as db:
            ThreatIntelRepository().ingest_ioc(
                db, IOCIn(ioc_type="ipv4", value="198.51.100.210", confidence=0.9, source_name="p802-feed")
            )
            camp = generate_phase3_campaign(db, CampaignConfig(scenario_id="credential_campaign", seed=8109, max_events=2))
            ev = db.scalar(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == camp["campaign_uid"]))
            assert ev is not None
            ev_id = ev.id

            # Simulate an active PROCESSING record with future lease_expires_at
            active_rec = Phase8IntegrationRecord(
                processing_uid="P8P-ACTIVE-1",
                idempotency_key=f"p802-active:{ev_id}",
                processing_scope="p802-active",
                telemetry_event_id=ev_id,
                event_uid=ev.event_uid,
                campaign_uid=ev.campaign_uid,
                status="PROCESSING",
                attempt_count=1,
                provenance_json={"lease_expires_at": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()},
            )
            # Simulate a crashed stale PROCESSING record with expired lease_expires_at
            stale_rec = Phase8IntegrationRecord(
                processing_uid="P8P-STALE-1",
                idempotency_key=f"p802-stale:{ev_id}",
                processing_scope="p802-stale",
                telemetry_event_id=ev_id,
                event_uid=ev.event_uid,
                campaign_uid=ev.campaign_uid,
                status="PROCESSING",
                attempt_count=1,
                provenance_json={"lease_expires_at": (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()},
            )
            db.add_all([active_rec, stale_rec])
            db.commit()

        svc = CampaignIntegrationService(processing_lease_seconds=60.0)

        # Active lease must be protected from premature reclaim
        with Sess() as db:
            with pytest.raises(IntegrationConflictError, match="active PROCESSING lease"):
                svc.retry_record(db, "P8P-ACTIVE-1")

        # Concurrent recovery attempts on the stale record: exactly one succeeds/completes, one conflicts or sees duplicate
        barrier = threading.Barrier(2, timeout=10.0)

        def _recover() -> str:
            with Sess() as db:
                barrier.wait()
                try:
                    out = svc.retry_record(
                        db,
                        "P8P-STALE-1",
                        overrides={"destination_ip": "198.51.100.210"},
                    )
                    db.commit()
                    return "duplicate" if out.duplicate else out.status
                except IntegrationConflictError:
                    db.rollback()
                    return "conflict"

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(_recover)
            f2 = pool.submit(_recover)
            outcomes = [f1.result(), f2.result()]

        assert "COMPLETED" in outcomes
        assert all(o in ("COMPLETED", "conflict", "duplicate") for o in outcomes)

        # Duplicate prevention after recovery
        with Sess() as db:
            dup = svc.process_event(
                db, ev_id, processing_scope="p802-stale", overrides={"destination_ip": "198.51.100.210"}
            )
            assert dup.duplicate is True
            assert dup.status == "DUPLICATE"
            assert db.query(Phase5Incident).count() == 1
    finally:
        eng.dispose()


def _create_campaign_events(db, campaign_uid: str, count: int) -> None:
    node = db.scalar(select(NetworkNode))
    assert node is not None
    base_ts = datetime(2026, 12, 27, 12, 0, 0, tzinfo=timezone.utc)
    for i in range(count):
        db.add(
            TelemetryEvent(
                event_uid=f"EVT-{campaign_uid}-{i:03d}",
                timestamp=base_ts + timedelta(seconds=i),
                source_node_id=node.id,
                traffic_bytes=1000.0 + i,
                connection_frequency=2.0,
                failed_connections=0.0,
                auth_failures=0.0,
                cpu_utilization=15.0,
                memory_utilization=25.0,
                packet_loss_pct=0.0,
                bytes_out_ratio=0.5,
                campaign_uid=campaign_uid,
            )
        )
    db.flush()


def test_p803_campaign_pagination_boundaries_and_partial_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    eng, Sess = _make_file_db(tmp_path / "p803_page.db")

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "analyst_api_key", "p803-token")
    try:
        client = TestClient(app)
        headers = {"X-Analyst-Token": "p803-token"}
        with Sess() as db:
            _create_campaign_events(db, "CMP-P803-LT200", 5)
            _create_campaign_events(db, "CMP-P803-EQ200", 200)
            _create_campaign_events(db, "CMP-P803-GT200", 205)
            # Partial failure campaign: 2 valid + 1 invalid negative event
            _create_campaign_events(db, "CMP-P803-PARTIAL", 2)
            node = db.scalar(select(NetworkNode))
            assert node is not None
            db.add(
                TelemetryEvent(
                    event_uid="EVT-CMP-P803-PARTIAL-BAD",
                    timestamp=datetime(2026, 12, 27, 13, 0, 0, tzinfo=timezone.utc),
                    source_node_id=node.id,
                    traffic_bytes=-5.0,
                    connection_frequency=1.0,
                    failed_connections=0.0,
                    auth_failures=0.0,
                    cpu_utilization=10.0,
                    memory_utilization=10.0,
                    packet_loss_pct=0.0,
                    bytes_out_ratio=0.5,
                    campaign_uid="CMP-P803-PARTIAL",
                )
            )
            db.commit()

        # Invalid offset / limit rejected with 422
        assert (
            client.post(
                "/api/v1/phase8/campaigns/CMP-P803-LT200/process",
                json={"offset": -1, "limit": 10},
                headers=headers,
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/v1/phase8/campaigns/CMP-P803-LT200/process",
                json={"offset": 0, "limit": 0},
                headers=headers,
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/v1/phase8/campaigns/CMP-P803-LT200/process",
                json={"offset": 0, "limit": 201},
                headers=headers,
            ).status_code
            == 422
        )

        # < 200 events
        r_lt = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-LT200/process",
            json={"processing_scope": "lt200", "offset": 0, "limit": 10},
            headers=headers,
        ).json()
        assert r_lt["total_campaign_events"] == 5
        assert r_lt["has_more"] is False
        assert r_lt["campaign_completed"] is True

        # == 200 events
        r_eq = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-EQ200/process",
            json={"processing_scope": "eq200", "offset": 0, "limit": 200},
            headers=headers,
        ).json()
        assert r_eq["selected_count"] == 200
        assert r_eq["has_more"] is False
        assert r_eq["campaign_completed"] is True

        # > 200 events: Page 1 (0..199), overlapping check, Page 2 (200..204)
        p1 = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-GT200/process",
            json={"processing_scope": "gt200", "offset": 0, "limit": 200},
            headers=headers,
        ).json()
        assert p1["selected_count"] == 200
        assert p1["has_more"] is True
        assert p1["next_offset"] == 200
        assert p1["page_completed"] is True
        assert p1["campaign_completed"] is False
        assert p1["campaign_status_summary"] == "incomplete"

        # Overlapping page request must report duplicates safely
        overlap = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-GT200/process",
            json={"processing_scope": "gt200", "offset": 195, "limit": 5},
            headers=headers,
        ).json()
        assert overlap["duplicate_count"] == 5

        # Final partial page
        p2 = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-GT200/process",
            json={"processing_scope": "gt200", "offset": 200, "limit": 200},
            headers=headers,
        ).json()
        assert p2["selected_count"] == 5
        assert p2["has_more"] is False
        assert p2["next_offset"] is None
        assert p2["campaign_completed"] is True
        assert p2["campaign_status_summary"] == "completed"
        assert [r["event_uid"] for r in p2["records"]] == [
            f"EVT-CMP-P803-GT200-{i:03d}" for i in range(200, 205)
        ]

        # Partial failure campaign
        r_part = client.post(
            "/api/v1/phase8/campaigns/CMP-P803-PARTIAL/process",
            json={"processing_scope": "partial", "offset": 0, "limit": 10},
            headers=headers,
        ).json()
        assert r_part["completed_count"] == 2
        assert r_part["failed_count"] == 1
        assert r_part["page_completed"] is False
        assert r_part["campaign_completed"] is False
        assert r_part["campaign_status_summary"] == "partial_failure"
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
