"""Stage 1B tests: N+1 query elimination, SQL count/analytics, and FK index migration."""

from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, inspect


@contextmanager
def count_queries(engine):
    counts = {"queries": 0}

    def before_cursor_execute(_conn, _cursor, _statement, _parameters, _context, _executemany):
        counts["queries"] += 1

    event.listen(engine, "before_cursor_execute", before_cursor_execute)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", before_cursor_execute)


def test_list_endpoints_avoid_n_plus_one(client, test_engine):
    # Ensure at least a few detections/incidents exist.
    client.post(
        "/api/v1/telemetry/generate",
        json={"count": 5, "scenario": "credential_storm", "target_node_code": "NS-SRV-003", "seed": 77},
    )

    endpoints = [
        "/api/v1/network/nodes?page_size=128",
        "/api/v1/network/connections?page_size=200",
        "/api/v1/telemetry/events?page_size=50",
        "/api/v1/detection/threats?page_size=50",
        "/api/v1/incidents?page_size=50",
    ]
    for path in endpoints:
        with count_queries(test_engine) as counter:
            res = client.get(path)
        assert res.status_code == 200, f"{path} failed: {res.text}"
        body = res.json()
        assert "items" in body and "pagination" in body
        assert counter["queries"] <= 6, f"{path} executed {counter['queries']} queries (expected <= 6)"


def test_analytics_sql_aggregations(client):
    res = client.get("/api/v1/analytics/overview")
    assert res.status_code == 200
    data = res.json()
    assert data["total_nodes"] == 128
    assert data["total_telemetry_events"] >= 240
    assert sum(item["count"] for item in data["severity_distribution"]) == data["total_detections"]
    assert sum(item["count"] for item in data["category_distribution"]) == data["total_detections"]

    filtered = client.get("/api/v1/analytics/overview?severity=CRITICAL")
    assert filtered.status_code == 200
    f_data = filtered.json()
    assert f_data["total_detections"] <= data["total_detections"]


def test_phase1_fk_index_migration_upgrade_downgrade(tmp_path):
    backend_dir = Path(__file__).resolve().parents[1]
    db_path = tmp_path / "migration_test.db"
    db_url = f"sqlite:///{db_path}"

    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    with patch("app.core.config.Settings.effective_database_url", new=db_url):
        command.upgrade(cfg, "b5938ea9f84f")
        eng = create_engine(db_url)
        insp = inspect(eng)
        pre_indexes = {idx["name"] for idx in insp.get_indexes("threat_detections")}
        assert "ix_threat_detections_node_id" not in pre_indexes
        eng.dispose()

        command.upgrade(cfg, "head")
        eng = create_engine(db_url)
        insp = inspect(eng)
        assert "ix_threat_detections_node_id" in {i["name"] for i in insp.get_indexes("threat_detections")}
        assert "ix_threat_detections_telemetry_event_id" in {i["name"] for i in insp.get_indexes("threat_detections")}
        assert "ix_security_incidents_node_id" in {i["name"] for i in insp.get_indexes("security_incidents")}
        assert "ix_security_incidents_detection_id" in {i["name"] for i in insp.get_indexes("security_incidents")}
        assert "ix_risk_assessments_incident_id" in {i["name"] for i in insp.get_indexes("risk_assessments")}
        assert "ix_ai_recommendations_incident_id" in {i["name"] for i in insp.get_indexes("ai_recommendations")}
        assert "ix_response_actions_incident_id" in {i["name"] for i in insp.get_indexes("response_actions")}
        eng.dispose()

        command.downgrade(cfg, "b5938ea9f84f")
        eng = create_engine(db_url)
        insp = inspect(eng)
        post_indexes = {idx["name"] for idx in insp.get_indexes("threat_detections")}
        assert "ix_threat_detections_node_id" not in post_indexes
        eng.dispose()
