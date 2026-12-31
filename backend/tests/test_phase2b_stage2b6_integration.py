"""Stage 2B.6 tests: FastAPI segmentation endpoints, auth, audit logging, and query bounds."""

from __future__ import annotations

from contextlib import contextmanager

from sqlalchemy import event, select

from app.core.config import settings
from app.models.sentinel import AuditLog


@contextmanager
def count_queries(engine):
    counts = {"queries": 0}

    def before(_conn, _cursor, _stmt, _params, _ctx, _exec):
        counts["queries"] += 1

    event.listen(engine, "before_cursor_execute", before)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", before)


def test_segmentation_readonly_and_auth_endpoints(client, db, test_engine):
    # 1. GET /policies
    with count_queries(test_engine) as qc:
        res_pol = client.get("/api/v1/network/policies")
    assert res_pol.status_code == 200
    assert qc["queries"] <= 5
    assert res_pol.json()["pagination"]["total"] == 11

    res_deny = client.get("/api/v1/network/policies?action=deny")
    assert res_deny.status_code == 200
    assert res_deny.json()["pagination"]["total"] == 2

    # 2. POST /policies/evaluate requires analyst token
    denied_eval = client.post(
        "/api/v1/network/policies/evaluate",
        json={"source_code": "NS-EPT-001", "destination_code": "NS-DB-001", "protocol": "PostgreSQL", "destination_port": 5432},
    )
    assert denied_eval.status_code == 403

    # Side-effect free evaluation
    audit_before = len(db.scalars(select(AuditLog).where(AuditLog.action == "network.policy_evaluated")).all())
    ok_eval = client.post(
        "/api/v1/network/policies/evaluate",
        json={
            "source_code": "NS-EPT-001",
            "destination_code": "NS-DB-001",
            "protocol": "PostgreSQL",
            "destination_port": 5432,
            "persist_audit": False,
            "approval_token": settings.analyst_api_key,
        },
    )
    assert ok_eval.status_code == 200
    assert ok_eval.json()["policy_status"] == "prohibited"
    assert ok_eval.json()["persisted_audit"] is False
    assert len(db.scalars(select(AuditLog).where(AuditLog.action == "network.policy_evaluated")).all()) == audit_before

    # Audited evaluation
    ok_eval_audit = client.post(
        "/api/v1/network/policies/evaluate",
        json={
            "source_code": "NS-EPT-001",
            "destination_code": "NS-SRV-001",
            "protocol": "HTTPS",
            "destination_port": 443,
            "persist_audit": True,
            "approval_token": settings.analyst_api_key,
        },
    )
    assert ok_eval_audit.status_code == 200
    assert ok_eval_audit.json()["policy_status"] == "permitted"
    assert ok_eval_audit.json()["persisted_audit"] is True
    assert len(db.scalars(select(AuditLog).where(AuditLog.action == "network.policy_evaluated")).all()) == audit_before + 1

    # 3. POST /segmentation/classify requires analyst token
    denied_cls = client.post("/api/v1/network/segmentation/classify", json={"batch_size": 500})
    assert denied_cls.status_code == 403

    ok_cls = client.post(
        "/api/v1/network/segmentation/classify",
        json={"batch_size": 500, "approval_token": settings.analyst_api_key},
    )
    assert ok_cls.status_code == 200
    assert ok_cls.json()["total_evaluated"] > 0

    # 4. GET /segmentation/violations
    with count_queries(test_engine) as qc_v:
        res_viol = client.get("/api/v1/network/segmentation/violations")
    assert res_viol.status_code == 200
    assert qc_v["queries"] <= 5

    # 5. GET /reachability
    with count_queries(test_engine) as qc_r:
        res_reach = client.get("/api/v1/network/reachability?source=NS-EPT-001&destination=NS-DB-001&mode=effective")
    assert res_reach.status_code == 200
    assert qc_r["queries"] <= 5
    assert res_reach.json()["mode"] == "effective"

    # 6. POST /connections/{id}/remediate
    conns = client.get("/api/v1/network/connections?page_size=10").json()["items"]
    cid = conns[0]["id"]

    denied_rem = client.post(
        f"/api/v1/network/connections/{cid}/remediate",
        json={"action_type": "block_connection", "reason": "Unauthorized attempt"},
    )
    assert denied_rem.status_code == 403

    ok_block = client.post(
        f"/api/v1/network/connections/{cid}/remediate",
        json={
            "action_type": "block_connection",
            "reason": "Integration test block",
            "approval_token": settings.analyst_api_key,
        },
    )
    assert ok_block.status_code == 200
    assert ok_block.json()["new_enforcement_state"] == "blocked"

    stale_rem = client.post(
        f"/api/v1/network/connections/{cid}/remediate",
        json={
            "action_type": "restore_connection",
            "reason": "Stale state check",
            "expected_enforcement_state": "unblocked",
            "approval_token": settings.analyst_api_key,
        },
    )
    assert stale_rem.status_code == 409

    ok_restore = client.post(
        f"/api/v1/network/connections/{cid}/remediate",
        json={
            "action_type": "restore_connection",
            "reason": "Restore after test",
            "expected_enforcement_state": "blocked",
            "approval_token": settings.analyst_api_key,
        },
    )
    assert ok_restore.status_code == 200
    assert ok_restore.json()["new_enforcement_state"] == "unblocked"
