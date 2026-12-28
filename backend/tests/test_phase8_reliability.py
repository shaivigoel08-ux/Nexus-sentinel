"""Phase 8.4/8.6: Alembic 0007 migration roundtrip, concurrency, and WebSocket reliability."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import threading

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect, select
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.database.base import Base
from app.models.sentinel import TelemetryEvent
from app.services.phase8_integration.orchestrator import CampaignIntegrationService, IntegrationConflictError
from app.services.seed import ensure_seeded
from app.services.telemetry import generate_phase3_campaign
from app.telemetry_engine.campaigns import CampaignConfig
from app.websocket.manager import ConnectionManager

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_phase86_alembic_0007_upgrade_downgrade_roundtrip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "p8_alembic.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setattr(settings, "database_url", db_url)
    monkeypatch.setattr(settings, "allow_sqlite_fallback", True)

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    try:
        tables = set(inspect(eng).get_table_names())
        assert "p8_integration_records" in tables
    finally:
        eng.dispose()

    command.downgrade(cfg, "a3c9e12b4f10")
    eng2 = create_engine(db_url)
    try:
        tables2 = set(inspect(eng2).get_table_names())
        assert "p8_integration_records" not in tables2
    finally:
        eng2.dispose()

    command.upgrade(cfg, "head")
    eng3 = create_engine(db_url)
    try:
        assert "p8_integration_records" in set(inspect(eng3).get_table_names())
    finally:
        eng3.dispose()


def test_phase84_concurrent_duplicate_event_processing(tmp_path: Path) -> None:
    db_file = tmp_path / "p8_conc.db"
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

    try:
        Base.metadata.create_all(bind=eng)
        Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
        with Sess() as db:
            ensure_seeded(db)
            camp = generate_phase3_campaign(
                db, CampaignConfig(scenario_id="credential_campaign", seed=8601, max_events=2)
            )
            ev = db.scalar(select(TelemetryEvent).where(TelemetryEvent.campaign_uid == camp["campaign_uid"]))
            assert ev is not None
            ev_id = ev.id

        svc = CampaignIntegrationService()
        barrier = threading.Barrier(2, timeout=10.0)

        def _worker() -> str:
            with Sess() as db:
                barrier.wait()
                try:
                    out = svc.process_event(db, ev_id, processing_scope="conc-dup")
                    db.commit()
                    return "duplicate" if out.duplicate else out.status
                except IntegrationConflictError:
                    db.rollback()
                    return "conflict"

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(_worker)
            f2 = pool.submit(_worker)
            outcomes = [f1.result(), f2.result()]

        assert "COMPLETED" in outcomes
        assert all(o in ("COMPLETED", "duplicate", "conflict") for o in outcomes)
    finally:
        eng.dispose()


@pytest.mark.anyio
async def test_phase84_websocket_manager_bounds_and_disconnect_cleanup() -> None:
    class _FakeWS:
        def __init__(self, fail: bool = False) -> None:
            self.fail = fail
            self.sent: list[dict] = []
            self.closed = False
            self.headers: dict[str, str] = {}

        async def accept(self) -> None:
            return None

        async def send_json(self, payload: dict) -> None:
            if self.fail:
                raise RuntimeError("broken pipe")
            self.sent.append(payload)

        async def close(self, code: int = 1000, reason: str = "") -> None:
            self.closed = True

    mgr = ConnectionManager()
    good = _FakeWS(fail=False)
    bad = _FakeWS(fail=False)
    assert await mgr.connect(good) is True
    assert await mgr.connect(bad) is True
    assert mgr.connection_count == 2

    bad.fail = True
    await mgr.broadcast("phase8", {"ok": True}, channel="telemetry")
    assert len(good.sent) == 2  # welcome + broadcast
    assert mgr.connection_count == 1

    await mgr.close_all()
    assert good.closed is True
    assert mgr.connection_count == 0
