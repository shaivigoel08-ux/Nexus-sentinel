"""Stage 2B.5 tests: controlled remediation, authorization, rollback, concurrency, and reachability."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.database.base import Base
from app.models.sentinel import AuditLog, NetworkConnection, NetworkNode, NetworkZone, SegmentationPolicy
from app.twin.reachability import compute_reachability
from app.twin.remediation import apply_connection_remediation


def _setup_remediation_db(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'remed.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, expire_on_commit=False)
    db = Sess()

    z_wf = NetworkZone(code="workforce", name="WF", security_level=1, cidr_block="10.50.0.0/16", isolation_policy="workforce_egress", description="wf")
    z_db = NetworkZone(code="data-vault", name="DB", security_level=5, cidr_block="10.40.0.0/20", isolation_policy="restricted_vault", description="db")
    db.add_all([z_wf, z_db])
    db.flush()

    pol_deny = SegmentationPolicy(
        rule_uid="POL-WF-DB", name="Deny WF->DB", source_zone_id=z_wf.id, target_zone_id=z_db.id,
        action="deny", priority=10,
    )
    db.add(pol_deny)
    db.flush()

    n_ept = NetworkNode(code="NS-EPT-001", name="E1", node_type="endpoint", zone="workforce", zone_id=z_wf.id, synthetic_ip="10.50.0.10", tier=4)
    n_db = NetworkNode(code="NS-DB-001", name="D1", node_type="database", zone="data-vault", zone_id=z_db.id, synthetic_ip="10.40.0.10", tier=3)
    db.add_all([n_ept, n_db])
    db.flush()

    conn = NetworkConnection(
        source_id=n_ept.id,
        target_id=n_db.id,
        active=True,
        direction="unidirectional",
        allowed_protocols=["PostgreSQL"],
        allowed_ports=[5432],
        trust_level="internal",
        policy_status="prohibited",
        policy_rule_id=pol_deny.id,
        violation_reason="Denied by POL-WF-DB",
        is_legacy=True,
        enforcement_state="unblocked",
    )
    db.add(conn)
    db.commit()
    return eng, db, Sess, conn


def test_remediation_auth_block_restrict_restore_and_reachability(tmp_path):
    eng, db, _Sess, conn = _setup_remediation_db(tmp_path)
    try:
        with patch.object(settings, "environment", "production"), patch.object(settings, "analyst_api_key", "rem-secret"):
            # Missing / invalid token rejected
            with pytest.raises(HTTPException) as exc1:
                apply_connection_remediation(
                    db, connection_id=conn.id, action_type="block_connection", approval_token=None, commit=True
                )
            assert exc1.value.status_code == 403

            with pytest.raises(HTTPException) as exc2:
                apply_connection_remediation(
                    db, connection_id=conn.id, action_type="block_connection", approval_token="wrong", commit=True
                )
            assert exc2.value.status_code == 403

            # Before block: visible in effective, excluded in permitted_only/policy_compliant
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="effective").reachable is True
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="permitted_only").reachable is False

            # Block connection
            res_block = apply_connection_remediation(
                db,
                connection_id=conn.id,
                action_type="block_connection",
                approval_token="rem-secret",
                actor="analyst-1",
                reason="Block legacy prohibited link",
                commit=True,
            )
            assert res_block.previous_enforcement_state == "unblocked"
            assert res_block.new_enforcement_state == "blocked"
            assert res_block.policy_status == "prohibited"
            assert res_block.active is True

            # Reachability reflects blocked state across all modes
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="effective").reachable is False
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="permitted_only").reachable is False
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="policy_compliant").reachable is False

            # Duplicate block rejected with 409
            with pytest.raises(HTTPException) as exc_dup:
                apply_connection_remediation(
                    db, connection_id=conn.id, action_type="block_connection", approval_token="rem-secret", commit=True
                )
            assert exc_dup.value.status_code == 409

            # Stale expected_enforcement_state rejected with 409
            with pytest.raises(HTTPException) as exc_stale:
                apply_connection_remediation(
                    db,
                    connection_id=conn.id,
                    action_type="restore_connection",
                    approval_token="rem-secret",
                    expected_enforcement_state="unblocked",
                    commit=True,
                )
            assert exc_stale.value.status_code == 409

            # Restrict connection
            res_rest = apply_connection_remediation(
                db,
                connection_id=conn.id,
                action_type="restrict_connection",
                approval_token="rem-secret",
                expected_enforcement_state="blocked",
                commit=True,
            )
            assert res_rest.new_enforcement_state == "restricted"
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="effective").reachable is True
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="policy_compliant").reachable is False

            # Restore connection (must NOT silently mark prohibited as permitted!)
            res_restore = apply_connection_remediation(
                db,
                connection_id=conn.id,
                action_type="restore_connection",
                approval_token="rem-secret",
                commit=True,
            )
            assert res_restore.new_enforcement_state == "unblocked"
            assert res_restore.policy_status == "prohibited"
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="effective").reachable is True
            assert compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="permitted_only").reachable is False

            # Verify 3 AuditLog records created without exposing secret token
            audits = list(db.scalars(select(AuditLog).order_by(AuditLog.id)).all())
            assert len(audits) == 3
            assert all("rem-secret" not in str(a.details) for a in audits)
            assert [a.action for a in audits] == [
                "network.block_connection",
                "network.restrict_connection",
                "network.restore_connection",
            ]
    finally:
        db.close()
        eng.dispose()


def test_remediation_rollback_and_concurrency(tmp_path):
    eng, db, Sess, conn = _setup_remediation_db(tmp_path)
    try:
        with patch.object(settings, "analyst_api_key", "rem-secret"):
            # Simulated concurrent modification via second session
            with Sess() as db2:
                # Session 1 reads conn (unblocked), Session 2 blocks it first
                apply_connection_remediation(
                    db2, connection_id=conn.id, action_type="block_connection", approval_token="rem-secret", commit=True
                )

            # Session 1 still has stale conn.enforcement_state == 'unblocked' in memory -> must 409!
            with pytest.raises(HTTPException) as exc_race:
                apply_connection_remediation(
                    db, connection_id=conn.id, action_type="block_connection", approval_token="rem-secret", commit=True
                )
            assert exc_race.value.status_code == 409

            # Failed audit persistence must roll back enforcement_state when commit=True
            with patch.object(db, "flush", side_effect=RuntimeError("audit write failed")):
                with pytest.raises(RuntimeError, match="audit write failed"):
                    apply_connection_remediation(
                        db, connection_id=conn.id, action_type="restore_connection", approval_token="rem-secret", commit=True
                    )
            db.expire_all()
            assert db.get(NetworkConnection, conn.id).enforcement_state == "blocked"
            assert db.scalar(select(func.count(AuditLog.id))) == 1
    finally:
        db.close()
        eng.dispose()
