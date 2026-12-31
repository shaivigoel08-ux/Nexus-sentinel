"""Stage 1A tests: database URL normalization, fail-closed auth, proxy headers, rate limiter, startup retries."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import OperationalError

import app.main as main_module
from app.core.config import Settings, settings
from app.core.security import SlidingWindowLimiter, get_client_ip, verify_analyst_token


def test_database_url_normalization():
    assert (
        Settings.normalize_database_url("postgres://user:pass@host.neon.tech/db?sslmode=require")
        == "postgresql+psycopg://user:pass@host.neon.tech/db?sslmode=require"
    )
    assert (
        Settings.normalize_database_url("postgresql://user:pass@host.neon.tech/db")
        == "postgresql+psycopg://user:pass@host.neon.tech/db"
    )
    assert (
        Settings.normalize_database_url("postgresql+psycopg://user:pass@host.neon.tech/db")
        == "postgresql+psycopg://user:pass@host.neon.tech/db"
    )
    assert Settings.normalize_database_url("sqlite:///./local.db") == "sqlite:///./local.db"
    assert (
        Settings.psycopg_connect_url("postgresql+psycopg://user:pass@host/db")
        == "postgresql://user:pass@host/db"
    )


def test_production_auth_fails_closed():
    with (
        patch.object(settings, "environment", "production"),
        patch.object(settings, "analyst_api_key", ""),
    ):
        with pytest.raises(HTTPException) as exc:
            verify_analyst_token(None)
        assert exc.value.status_code == 503

    with (
        patch.object(settings, "environment", "production"),
        patch.object(settings, "analyst_api_key", "secret-key"),
    ):
        with pytest.raises(HTTPException) as exc:
            verify_analyst_token("wrong-key")
        assert exc.value.status_code == 403
        assert verify_analyst_token("secret-key") == "analyst"


def test_trusted_proxy_client_ip():
    req = SimpleNamespace(
        headers={"x-forwarded-for": "203.0.113.9, 10.0.0.1"},
        client=SimpleNamespace(host="127.0.0.1"),
    )
    # Default untrusted mode must ignore spoofed X-Forwarded-For and use direct peer
    with patch.object(settings, "trusted_proxy_headers", False):
        assert get_client_ip(req) == "127.0.0.1"
    with patch.object(settings, "trusted_proxy_headers", True):
        assert get_client_ip(req) == "203.0.113.9"

    # Spoofed/malformed X-Forwarded-For falls back to direct peer
    malformed = SimpleNamespace(
        headers={"x-forwarded-for": "spoofed-host, 10.0.0.1"},
        client=SimpleNamespace(host="127.0.0.1"),
    )
    with patch.object(settings, "trusted_proxy_headers", True):
        assert get_client_ip(malformed) == "127.0.0.1"

    # True-Client-IP takes precedence over X-Forwarded-For when trusted
    cf_req = SimpleNamespace(
        headers={"true-client-ip": "198.51.100.42", "x-forwarded-for": "203.0.113.9, 10.0.0.1"},
        client=SimpleNamespace(host="127.0.0.1"),
    )
    with patch.object(settings, "trusted_proxy_headers", True):
        assert get_client_ip(cf_req) == "198.51.100.42"
    with patch.object(settings, "trusted_proxy_headers", False):
        assert get_client_ip(cf_req) == "127.0.0.1"


def test_rate_limiter_bounded_keys():
    limiter = SlidingWindowLimiter(limit=5, window_seconds=60.0, max_keys=3)
    assert limiter.allow("ip-1") is True
    assert limiter.allow("ip-2") is True
    assert limiter.allow("ip-3") is True
    assert limiter.allow("ip-4") is True
    assert len(limiter._hits) == 3
    assert "ip-4" in limiter._hits


def test_startup_database_retry_succeeds_after_transient_error():
    calls = {"count": 0}

    def flaky_init_db():
        calls["count"] += 1
        if calls["count"] < 2:
            raise OperationalError("SELECT 1", {}, Exception("cold start"))

    with (
        patch.object(main_module, "init_db", flaky_init_db),
        patch.object(main_module, "ensure_seeded", lambda _db: None),
        patch.object(settings, "db_startup_max_retries", 3),
        patch.object(settings, "db_startup_retry_delay_seconds", 0.01),
    ):
        asyncio.run(main_module._initialize_database_with_retry())
    assert calls["count"] == 2
