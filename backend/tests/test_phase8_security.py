"""Phase 8.5: Enterprise security controls, fail-closed auth, and simulated-only enforcement."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.database.base import Base
from app.database.session import get_db
from app.main import app
from app.services.seed import ensure_seeded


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


def test_phase85_all_phase8_routes_require_auth_and_fail_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    eng, Sess = _make_db()

    def _override_db():
        with Sess() as db:
            yield db

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)

        # 1. Production mode with unconfigured analyst_api_key must fail closed with 503
        monkeypatch.setattr(settings, "environment", "production")
        monkeypatch.setattr(settings, "analyst_api_key", "")
        assert client.get("/api/v1/phase8/records").status_code == 503
        assert client.post("/api/v1/phase8/events/1/process").status_code == 503
        assert client.post("/api/v1/phase8/campaigns/CMP-1/process").status_code == 503
        assert client.get("/api/v1/phase8/campaigns/CMP-1/status").status_code == 503
        assert client.post("/api/v1/phase8/records/P8P-1/retry").status_code == 503

        # 2. Configured token rejects missing/wrong token with 403
        monkeypatch.setattr(settings, "analyst_api_key", "p8-sec-key")
        assert client.get("/api/v1/phase8/records").status_code == 403
        assert client.get("/api/v1/phase8/records", headers={"X-Analyst-Token": "wrong"}).status_code == 403

        # 3. Valid token succeeds with security headers and invalid scope rejected with 422
        ok = client.get("/api/v1/phase8/records", headers={"X-Analyst-Token": "p8-sec-key"})
        assert ok.status_code == 200
        assert ok.headers["X-Content-Type-Options"] == "nosniff"
        assert ok.headers["X-Frame-Options"] == "DENY"

        bad_scope = client.post(
            "/api/v1/phase8/events/1/process",
            json={"processing_scope": "<script>alert(1)</script>"},
            headers={"X-Analyst-Token": "p8-sec-key"},
        )
        assert bad_scope.status_code == 422
    finally:
        app.dependency_overrides.clear()
        eng.dispose()
