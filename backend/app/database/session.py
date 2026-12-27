"""Engine and session management with PostgreSQL primary + optional SQLite fallback."""

from __future__ import annotations

from collections.abc import Generator
from typing import Any

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.database.base import Base

_effective_url = settings.effective_database_url
_is_sqlite = _effective_url.startswith("sqlite:")

if _is_sqlite:
    engine: Engine = create_engine(
        _effective_url,
        connect_args={"check_same_thread": False},
        pool_pre_ping=True,
        pool_recycle=3600,
        future=True,
    )
else:
    engine: Engine = create_engine(
        _effective_url,
        connect_args={"connect_timeout": settings.db_connect_timeout_seconds},
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_recycle=settings.db_pool_recycle_seconds,
        pool_timeout=settings.db_pool_timeout_seconds,
        pool_pre_ping=True,
        future=True,
    )

if _is_sqlite:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_db_connection() -> dict[str, Any]:
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {
            "connected": True,
            "dialect": engine.dialect.name,
            "fallback": _is_sqlite,
        }
    except Exception as exc:
        return {"connected": False, "dialect": engine.dialect.name, "error": type(exc).__name__}


def init_db() -> None:
    """Create tables for local development; production uses Alembic migrations."""
    import app.models.sentinel  # noqa: F401 - register models
    import app.threat_intelligence.models  # noqa: F401 - register Phase 5 models
    import app.services.phase8_integration.models  # noqa: F401 - register Phase 8 models

    Base.metadata.create_all(bind=engine)
