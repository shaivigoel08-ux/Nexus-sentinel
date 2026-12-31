"""Shared test fixtures with an isolated SQLite database."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

import app.database.session as db_session
import app.main as main_module
import app.simulation.engine as engine_module
from app.core.config import settings
from app.database.base import Base
from app.models.sentinel import NetworkNode
from app.services.seed import reset_and_reseed


@pytest.fixture(scope="session")
def test_engine(tmp_path_factory):
    db_file = tmp_path_factory.mktemp("nexus_sentinel") / "test.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)

    @event.listens_for(eng, "connect")
    def _fk(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    yield eng
    eng.dispose()


@pytest.fixture(scope="session")
def TestSession(test_engine):
    return sessionmaker(bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False)


@pytest.fixture(scope="session", autouse=True)
def patch_runtime(test_engine, TestSession):
    def get_test_db():
        with TestSession() as session:
            yield session

    with (
        patch.object(db_session, "engine", test_engine),
        patch.object(db_session, "SessionLocal", TestSession),
        patch.object(engine_module, "SessionLocal", TestSession),
        patch.object(main_module, "get_db", get_test_db),
        patch.object(db_session, "get_db", get_test_db),
        patch.object(settings, "analyst_api_key", settings.analyst_api_key or "test-analyst-key"),
        patch.object(settings, "simulation_tick_seconds", 0.05),
    ):
        with TestSession() as db:
            reset_and_reseed(db, seed=42)
        yield


@pytest.fixture()
def db(TestSession):
    with TestSession() as session:
        yield session


@pytest.fixture()
def client(TestSession):
    def override_get_db():
        with TestSession() as session:
            yield session

    main_module.app.dependency_overrides[db_session.get_db] = override_get_db
    main_module.app.dependency_overrides[main_module.get_db] = override_get_db
    with TestClient(main_module.app) as tc:
        yield tc
    main_module.app.dependency_overrides.clear()


@pytest.fixture()
def analyst_headers():
    return {"X-Analyst-Token": settings.analyst_api_key}


@pytest.fixture()
def first_node(db):
    return db.query(NetworkNode).order_by(NetworkNode.id).first()
