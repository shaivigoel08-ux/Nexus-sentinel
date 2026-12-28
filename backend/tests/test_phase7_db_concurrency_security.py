"""Phase 7.3 & 7.4: Database reliability, Alembic roundtrip, concurrency, and security hardening tests."""

from __future__ import annotations

import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, event, func, inspect, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.threat_intelligence.models import Phase5AuditEvent
from app.threat_intelligence.repositories import record_phase5_audit
from app.services.seed import ensure_seeded

BACKEND_DIR = Path(__file__).resolve().parents[1]


EXPECTED_NEON_TEST_HOST = "ep-proud-truth-bsjurhtq.c-7.ap-southeast-1.aws.neon.tech"
EXPECTED_NEON_TEST_DB = "neondb"
ALLOWED_POSTGRES_SCHEMES = {"postgresql", "postgres", "postgresql+psycopg2", "postgresql+psycopg"}
ALLOWED_SSL_MODES = {"require", "verify-ca", "verify-full"}


def _validate_isolated_postgres_url(raw_url: str) -> str:
    """Validate that PHASE7_TEST_POSTGRES_URL targets only the verified Neon child branch."""
    url = raw_url.strip()
    if not url:
        raise RuntimeError("PHASE7_TEST_POSTGRES_URL is empty.")
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    sslmode = (qs.get("sslmode") or [None])[0]
    host = (parsed.hostname or "").lower()
    db_name = parsed.path.lstrip("/")

    if parsed.scheme not in ALLOWED_POSTGRES_SCHEMES:
        raise RuntimeError("PHASE7_TEST_POSTGRES_URL must use a PostgreSQL scheme.")
    if host != EXPECTED_NEON_TEST_HOST:
        raise RuntimeError("PHASE7_TEST_POSTGRES_URL host does not match verified Neon child branch.")
    if db_name != EXPECTED_NEON_TEST_DB:
        raise RuntimeError("PHASE7_TEST_POSTGRES_URL database must be 'neondb'.")
    if sslmode not in ALLOWED_SSL_MODES:
        raise RuntimeError("PHASE7_TEST_POSTGRES_URL must enforce sslmode=require or stricter.")
    return url


def _is_isolated_postgres_configured() -> bool:
    """Return True when PHASE7_TEST_POSTGRES_URL is set; fail closed if set to an invalid target."""
    raw = os.environ.get("PHASE7_TEST_POSTGRES_URL", "").strip()
    if not raw:
        return False
    _validate_isolated_postgres_url(raw)
    return True


def _make_session():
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


def test_phase73_alembic_full_upgrade_downgrade_roundtrip(tmp_path, monkeypatch) -> None:
    db_file = tmp_path / "p7_alembic.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setattr(settings, "database_url", db_url)
    monkeypatch.setattr(settings, "allow_sqlite_fallback", True)
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "head")
    eng = create_engine(f"sqlite:///{db_file}")
    try:
        tables = set(inspect(eng).get_table_names())
        assert {
            "network_nodes",
            "network_connections",
            "segmentation_policies",
            "ti_sources",
            "ti_indicators",
            "ti_correlations",
            "p5_incidents",
            "p5_assessments",
            "p5_response_executions",
            "p5_audit_events",
        }.issubset(tables)
    finally:
        eng.dispose()

    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")


def test_phase73_orm_append_only_audit_and_rollback_atomicity() -> None:
    eng, Sess = _make_session()
    try:
        with Sess() as db:
            ev = record_phase5_audit(
                db,
                actor="phase7-test",
                action="security.check",
                object_type="p5_test",
                object_id="OBJ-1",
            )
            db.commit()
            ev_id = ev.id

        with Sess() as db:
            loaded = db.get(Phase5AuditEvent, ev_id)
            assert loaded is not None
            loaded.actor = "tampered"
            with pytest.raises(ValueError, match="append-only"):
                db.flush()
            db.rollback()

            loaded2 = db.get(Phase5AuditEvent, ev_id)
            assert loaded2 is not None
            assert loaded2.actor == "phase7-test"
            db.delete(loaded2)
            with pytest.raises(ValueError, match="append-only"):
                db.flush()
            db.rollback()
    finally:
        eng.dispose()


@pytest.mark.skipif(
    not _is_isolated_postgres_configured(),
    reason="Isolated Neon PostgreSQL child-branch URL (PHASE7_TEST_POSTGRES_URL) not configured; production DB prohibited.",
)
def test_phase73_postgres_row_lock_contention() -> None:  # pragma: no cover - requires isolated Neon Postgres
    """Exercise real concurrent SELECT ... FOR UPDATE row-lock contention on verified Neon child branch."""
    from app.threat_intelligence.incidents import Phase5IncidentService
    from app.threat_intelligence.models import Phase5Incident, Phase5ResponseExecution
    from app.threat_intelligence.response import Phase5ResponseService, ResponsePolicyError
    from app.threat_intelligence.schemas import Phase5IncidentCreate, Phase5ResponseRequest

    url = _validate_isolated_postgres_url(os.environ["PHASE7_TEST_POSTGRES_URL"])
    eng = create_engine(url, pool_size=4, max_overflow=2, pool_pre_ping=True)
    run_id = uuid.uuid4().hex[:12]
    dedupe_key = f"p7-pg-lock-inc-{run_id}"
    idempotency_key = f"p7-pg-lock-resp-{run_id}"
    inc_uid: str | None = None
    exe_uid: str | None = None

    try:
        # Verify required schema exists without running DDL/migrations.
        inspector = inspect(eng)
        required_tables = {
            "p5_incidents": {"id", "incident_uid", "dedupe_key", "status"},
            "p5_response_executions": {"id", "execution_uid", "idempotency_key", "incident_id", "status"},
            "p5_audit_events": {"id", "event_uid", "object_id", "action"},
        }
        existing_tables = set(inspector.get_table_names(schema="public"))
        for table_name, req_cols in required_tables.items():
            assert table_name in existing_tables, f"Missing required table '{table_name}' on Neon child branch."
            cols = {c["name"] for c in inspector.get_columns(table_name, schema="public")}
            missing_cols = req_cols - cols
            assert not missing_cols, f"Missing required columns on '{table_name}': {sorted(missing_cols)}"

        Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
        inc_svc = Phase5IncidentService()
        resp_svc = Phase5ResponseService()

        with Sess() as db:
            inc, inc_created = inc_svc.create_incident(
                db,
                Phase5IncidentCreate(title=f"PG contention test {run_id}", dedupe_key=dedupe_key),
            )
            assert inc_created is True
            exe, exe_created = resp_svc.request_action(
                db,
                Phase5ResponseRequest(
                    incident_id=inc.id,
                    action_type="block_ioc",
                    target_ref="198.51.100.99",
                    idempotency_key=idempotency_key,
                ),
            )
            assert exe_created is True
            db.commit()
            inc_uid = inc.incident_uid
            exe_uid = exe.execution_uid

        barrier = threading.Barrier(2, timeout=15.0)

        def _worker(kind: str) -> str:
            with Sess() as db:
                try:
                    barrier.wait()
                    if kind == "approve":
                        resp_svc.approve_and_execute(db, exe_uid, actor="pg-worker-1")
                    else:
                        resp_svc.reject_action(db, exe_uid, actor="pg-worker-2")
                    db.commit()
                    return f"{kind}:ok"
                except ResponsePolicyError:
                    db.rollback()
                    return f"{kind}:conflict"
                except Exception:
                    db.rollback()
                    raise

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(_worker, ["approve", "reject"]))

        print(f"PG_CONCURRENCY_OUTCOMES[{run_id}]: {outcomes}")
        assert sorted(o.split(":")[1] for o in outcomes) == ["conflict", "ok"]

        winner = next(o.split(":")[0] for o in outcomes if o.endswith(":ok"))
        with Sess() as db:
            rows = db.scalars(
                select(Phase5ResponseExecution).where(Phase5ResponseExecution.execution_uid == exe_uid)
            ).all()
            assert len(rows) == 1
            final_exe = rows[0]
            final_inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == inc_uid))
            assert final_inc is not None

            if winner == "approve":
                assert final_exe.status == "SIMULATED_EXECUTED"
                assert final_exe.approved_by == "pg-worker-1"
                assert final_exe.rejected_by is None
                assert final_inc.status == "CONTAINED"
            else:
                assert final_exe.status == "REJECTED"
                assert final_exe.rejected_by == "pg-worker-2"
                assert final_exe.approved_by is None
                assert final_inc.status == "NEW"
            print(f"PG_FINAL_STATE[{run_id}]: winner={winner} exe_status={final_exe.status} inc_status={final_inc.status}")
    finally:
        # Remove only records created by this test run (Core SQL for append-only audit rows).
        if inc_uid or exe_uid:
            object_ids = [oid for oid in (inc_uid, exe_uid) if oid]
            with eng.begin() as conn:
                conn.execute(delete(Phase5AuditEvent).where(Phase5AuditEvent.object_id.in_(object_ids)))
                if exe_uid:
                    conn.execute(delete(Phase5ResponseExecution).where(Phase5ResponseExecution.execution_uid == exe_uid))
                if inc_uid:
                    conn.execute(delete(Phase5Incident).where(Phase5Incident.incident_uid == inc_uid))

                rem_audit = conn.execute(
                    select(func.count()).select_from(Phase5AuditEvent).where(Phase5AuditEvent.object_id.in_(object_ids))
                ).scalar_one()
                rem_exe = conn.execute(
                    select(func.count()).select_from(Phase5ResponseExecution).where(Phase5ResponseExecution.execution_uid == exe_uid)
                ).scalar_one() if exe_uid else 0
                rem_inc = conn.execute(
                    select(func.count()).select_from(Phase5Incident).where(Phase5Incident.incident_uid == inc_uid)
                ).scalar_one() if inc_uid else 0
                assert rem_audit == 0 and rem_exe == 0 and rem_inc == 0
        eng.dispose()


def test_phase74_security_headers_auth_and_input_hardening(monkeypatch) -> None:
    eng, Sess = _make_session()

    def _override_db():
        with Sess() as db:
            yield db

    with Sess() as db:
        ensure_seeded(db)
        db.commit()

    app.dependency_overrides[get_db] = _override_db
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "analyst_api_key", "")
    client = TestClient(app)

    try:
        # 1. Security headers & zero secret disclosure on /health and /api/v1/status
        r_health = client.get("/health")
        assert r_health.status_code == 200
        assert r_health.headers["X-Content-Type-Options"] == "nosniff"
        assert r_health.headers["X-Frame-Options"] == "DENY"
        assert r_health.headers["Referrer-Policy"] == "no-referrer"
        assert "postgresql://" not in r_health.text

        # 2. Fail-closed 503 when analyst_api_key is unconfigured in production
        r_unconf = client.get("/api/v1/threat-intel/indicators")
        assert r_unconf.status_code == 503

        # 3. 403 on missing or invalid token
        monkeypatch.setattr(settings, "analyst_api_key", "p7-sec-token")
        assert client.get("/api/v1/threat-intel/indicators").status_code == 403
        assert client.get("/api/v1/threat-intel/indicators", headers={"X-Analyst-Token": "wrong"}).status_code == 403

        headers = {"X-Analyst-Token": "p7-sec-token"}
        # 4. SQLi / malformed IOC / XSS markup rejection
        r_sqli = client.get("/api/v1/network/nodes", params={"search": "'; DROP TABLE network_nodes;--"})
        assert r_sqli.status_code == 200
        assert r_sqli.json()["items"] == []

        r_bad_ioc = client.post(
            "/api/v1/threat-intel/indicators",
            json={"ioc_type": "ipv4", "value": "999.999.999.999"},
            headers=headers,
        )
        assert r_bad_ioc.status_code == 422

        r_xss_inc = client.post(
            "/api/v1/threat-intel/incidents",
            json={"title": "<script>alert(1)</script>"},
            headers=headers,
        )
        assert r_xss_inc.status_code == 422

        # 5. Request size limit guard (413)
        r_big = client.post(
            "/api/v1/threat-intel/incidents",
            content=b"{}",
            headers={**headers, "Content-Length": str(settings.max_request_bytes + 1)},
        )
        assert r_big.status_code == 413
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
