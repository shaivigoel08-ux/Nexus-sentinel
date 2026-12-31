"""Controlled, reversible, and audited network connection remediation service."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import HTTPException, status
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.security import sanitize_text, verify_analyst_token
from app.models.sentinel import AuditLog, NetworkConnection

RemediationActionType = Literal["block_connection", "restrict_connection", "restore_connection"]

_ACTION_TARGET_STATE: dict[str, str] = {
    "block_connection": "blocked",
    "restrict_connection": "restricted",
    "restore_connection": "unblocked",
}


@dataclass(frozen=True)
class RemediationResult:
    connection_id: int
    action_type: str
    previous_enforcement_state: str
    new_enforcement_state: str
    policy_status: str
    active: bool
    actor: str
    reason: str
    audit_log_id: int
    timestamp: datetime
    simulated: bool = True

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def apply_connection_remediation(
    db: Session,
    *,
    connection_id: int,
    action_type: RemediationActionType,
    approval_token: str | None,
    actor: str = "soc-analyst",
    reason: str = "Analyst-approved simulated segmentation remediation",
    expected_enforcement_state: str | None = None,
    commit: bool = False,
) -> RemediationResult:
    """Apply an authorized, atomic, and audited enforcement-state change on a NetworkConnection.

    Preserves policy_status, source_id, target_id, direction, active, and historical evidence.
    Uses a conditional UPDATE on enforcement_state to prevent stale-state or concurrent races.
    """
    if action_type not in _ACTION_TARGET_STATE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unsupported remediation action '{action_type}'",
        )

    verify_analyst_token(approval_token)
    clean_actor = sanitize_text(actor, 64, "actor")
    clean_reason = sanitize_text(reason, 500, "reason")
    if not clean_actor or not clean_reason:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="actor and reason must be non-empty",
        )

    conn = db.get(NetworkConnection, connection_id)
    if conn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Network connection not found")

    prev_state = conn.enforcement_state
    target_state = _ACTION_TARGET_STATE[action_type]

    if expected_enforcement_state is not None and prev_state != expected_enforcement_state:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Stale state conflict: expected '{expected_enforcement_state}', found '{prev_state}'",
        )

    if prev_state == target_state:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Connection {connection_id} is already in enforcement_state '{target_state}'",
        )

    now = datetime.now(timezone.utc)
    try:
        res = db.execute(
            update(NetworkConnection)
            .where(
                NetworkConnection.id == connection_id,
                NetworkConnection.enforcement_state == prev_state,
            )
            .values(enforcement_state=target_state)
        )
        if int(res.rowcount or 0) != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Concurrent remediation conflict; connection state changed",
            )

        audit_entry = AuditLog(
            timestamp=now,
            actor=clean_actor,
            action=f"network.{action_type}",
            target_type="network_connection",
            target_id=str(conn.id),
            outcome="success",
            details={
                "connection_id": conn.id,
                "action_type": action_type,
                "previous_enforcement_state": prev_state,
                "new_enforcement_state": target_state,
                "policy_status": conn.policy_status,
                "policy_rule_id": conn.policy_rule_id,
                "violation_reason": conn.violation_reason,
                "reason": clean_reason,
                "simulated": True,
            },
        )
        db.add(audit_entry)
        db.flush()

        if commit:
            db.commit()
        db.refresh(conn)
    except Exception:
        if commit:
            db.rollback()
        raise

    return RemediationResult(
        connection_id=conn.id,
        action_type=action_type,
        previous_enforcement_state=prev_state,
        new_enforcement_state=conn.enforcement_state,
        policy_status=conn.policy_status,
        active=conn.active,
        actor=clean_actor,
        reason=clean_reason,
        audit_log_id=audit_entry.id,
        timestamp=now,
        simulated=True,
    )
