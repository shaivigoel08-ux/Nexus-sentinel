"""Stage 5.6: Controlled, analyst-approved simulated defensive response engine."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkNode
from app.threat_intelligence.incidents import Phase5IncidentService, _append_timeline
from app.threat_intelligence.models import Phase5Incident, Phase5ResponseExecution, utcnow
from app.threat_intelligence.repositories import record_phase5_audit
from app.threat_intelligence.schemas import Phase5ResponseRequest

ACTION_CATALOGUE: dict[str, dict[str, Any]] = {
    "denylist_ioc": {"risk_level": "LOW", "description": "Add indicator to simulated denylist.", "simulated_only": True},
    "increase_monitoring": {"risk_level": "LOW", "description": "Increase simulated telemetry sampling on target.", "simulated_only": True},
    "block_ioc": {"risk_level": "MEDIUM", "description": "Block indicator in simulated network policy.", "simulated_only": True},
    "disable_account": {"risk_level": "MEDIUM", "description": "Disable simulated identity account.", "simulated_only": True},
    "quarantine_asset": {"risk_level": "HIGH", "description": "Quarantine simulated Digital Twin asset.", "simulated_only": True},
    "isolate_node": {"risk_level": "HIGH", "description": "Isolate simulated Digital Twin node.", "simulated_only": True},
}


class ResponsePolicyError(ValueError):
    """Raised when response request or approval violates policy."""


class Phase5ResponseService:
    """Controlled simulation response engine requiring explicit analyst approval."""

    def __init__(self) -> None:
        self._incident_svc = Phase5IncidentService()

    def get_catalogue(self) -> dict[str, dict[str, Any]]:
        return ACTION_CATALOGUE

    def request_action(
        self,
        db: Session,
        payload: Phase5ResponseRequest,
        *,
        actor: str = "analyst",
    ) -> tuple[Phase5ResponseExecution, bool]:
        """Queue a simulated response action for analyst approval (idempotent)."""
        existing = db.scalar(
            select(Phase5ResponseExecution).where(Phase5ResponseExecution.idempotency_key == payload.idempotency_key)
        )
        if existing is not None:
            return existing, False

        inc = db.get(Phase5Incident, payload.incident_id)
        if inc is None:
            raise LookupError(f"Incident id={payload.incident_id} not found.")
        if inc.status == "CLOSED":
            raise ResponsePolicyError("Cannot request response actions on a CLOSED incident.")

        spec = ACTION_CATALOGUE.get(payload.action_type)
        if spec is None:
            raise ResponsePolicyError(f"Unsupported response action '{payload.action_type}'.")

        before_state: dict[str, Any] = {"simulated": True, "target_ref": payload.target_ref}
        if payload.action_type in ("isolate_node", "quarantine_asset", "increase_monitoring"):
            node = db.scalar(select(NetworkNode).where(NetworkNode.code == payload.target_ref))
            if node is not None:
                before_state["node_id"] = node.id
                before_state["node_status"] = node.status

        exe = Phase5ResponseExecution(
            execution_uid=f"P5-RSP-{uuid.uuid4().hex[:10].upper()}",
            idempotency_key=payload.idempotency_key,
            incident_id=inc.id,
            action_type=payload.action_type,
            risk_level=spec["risk_level"],
            target_ref=payload.target_ref,
            parameters_json=payload.parameters,
            status="PENDING_APPROVAL",
            simulated=True,
            requested_by=actor,
            before_state_json=before_state,
            after_state_json={},
            outcome_message="Awaiting explicit analyst approval before simulated execution.",
            requested_at=utcnow(),
        )
        try:
            with db.begin_nested():
                db.add(exe)
                db.flush()
        except IntegrityError:
            existing_after = db.scalar(
                select(Phase5ResponseExecution).where(Phase5ResponseExecution.idempotency_key == payload.idempotency_key)
            )
            if existing_after is None:
                raise
            return existing_after, False

        _append_timeline(
            inc,
            event_type="response_requested",
            actor=actor,
            message=f"Requested simulated {payload.action_type} on {payload.target_ref} (pending approval).",
            details={"execution_uid": exe.execution_uid},
        )
        record_phase5_audit(
            db,
            actor=actor,
            action="response.request",
            object_type="p5_response_execution",
            object_id=exe.execution_uid,
            details={"action_type": payload.action_type, "target_ref": payload.target_ref, "simulated": True},
        )
        db.flush()
        return exe, True

    def _claim_execution_transition(
        self,
        db: Session,
        execution_uid: str,
        *,
        expected_status: str,
        next_status: str,
        action_label: str,
    ) -> Phase5ResponseExecution:
        """Row-lock and atomically claim an execution status transition."""
        exe = db.scalar(
            select(Phase5ResponseExecution)
            .where(Phase5ResponseExecution.execution_uid == execution_uid)
            .with_for_update()
        )
        if exe is None:
            raise LookupError(f"Response execution '{execution_uid}' not found.")
        if exe.status != expected_status:
            raise ResponsePolicyError(
                f"Execution '{execution_uid}' cannot be {action_label} from status '{exe.status}'."
            )

        claim = db.execute(
            update(Phase5ResponseExecution)
            .where(
                Phase5ResponseExecution.id == exe.id,
                Phase5ResponseExecution.status == expected_status,
            )
            .values(status=next_status)
        )
        if claim.rowcount != 1:
            raise ResponsePolicyError(
                f"Execution '{execution_uid}' was concurrently modified and cannot be {action_label}."
            )
        db.refresh(exe)
        return exe

    def approve_and_execute(
        self,
        db: Session,
        execution_uid: str,
        *,
        actor: str = "analyst",
        reason: str | None = None,
        simulate_failure: bool = False,
    ) -> Phase5ResponseExecution:
        """Approve and execute a simulated response action (row-locked + atomic claim)."""
        target_status = "FAILED" if simulate_failure else "SIMULATED_EXECUTED"
        exe = self._claim_execution_transition(
            db,
            execution_uid,
            expected_status="PENDING_APPROVAL",
            next_status=target_status,
            action_label="approved",
        )

        now = utcnow()
        exe.approved_by = actor
        exe.decided_at = now
        inc = db.get(Phase5Incident, exe.incident_id)

        record_phase5_audit(
            db,
            actor=actor,
            action="response.approve",
            object_type="p5_response_execution",
            object_id=exe.execution_uid,
            details={"reason": reason, "simulated": True},
        )

        if simulate_failure:
            exe.status = "FAILED"
            exe.after_state_json = dict(exe.before_state_json)
            exe.outcome_message = f"Simulated execution failure for {exe.action_type} on {exe.target_ref}."
            if inc is not None:
                _append_timeline(
                    inc,
                    event_type="response_failed",
                    actor=actor,
                    message=exe.outcome_message,
                    details={"execution_uid": exe.execution_uid},
                )
            db.flush()
            record_phase5_audit(
                db,
                actor=actor,
                action="response.simulated_failure",
                object_type="p5_response_execution",
                object_id=exe.execution_uid,
                outcome="failed",
                details={"action_type": exe.action_type, "target_ref": exe.target_ref},
            )
            return exe

        after_state: dict[str, Any] = {
            **exe.before_state_json,
            "simulated": True,
            "applied_action": exe.action_type,
        }
        if exe.action_type in ("isolate_node", "quarantine_asset"):
            node = db.scalar(select(NetworkNode).where(NetworkNode.code == exe.target_ref))
            if node is not None:
                node.status = "isolated" if exe.action_type == "isolate_node" else "quarantined"
                after_state["node_status"] = node.status
        elif exe.action_type == "increase_monitoring":
            after_state["monitoring_level"] = "elevated"
        elif exe.action_type in ("block_ioc", "denylist_ioc"):
            after_state["simulated_policy_state"] = "blocked" if exe.action_type == "block_ioc" else "denylisted"
        elif exe.action_type == "disable_account":
            after_state["simulated_account_state"] = "disabled"

        exe.status = "SIMULATED_EXECUTED"
        exe.executed_at = utcnow()
        exe.after_state_json = after_state
        exe.outcome_message = (
            f"Simulated {exe.action_type} executed on {exe.target_ref}. "
            "No real infrastructure was modified."
        )

        if inc is not None:
            _append_timeline(
                inc,
                event_type="response_simulated_executed",
                actor=actor,
                message=exe.outcome_message,
                details={"execution_uid": exe.execution_uid},
            )
            if inc.status in ("NEW", "TRIAGED", "INVESTIGATING", "CONTAINMENT_PENDING"):
                inc.status = "CONTAINED"
                inc.contained_at = utcnow()
                _append_timeline(inc, event_type="status_transition", actor=actor, message="Incident transitioned to CONTAINED after approved simulation.")

        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="response.simulated_execute",
            object_type="p5_response_execution",
            object_id=exe.execution_uid,
            details={"before": exe.before_state_json, "after": exe.after_state_json, "simulated": True},
        )
        return exe

    def reject_action(
        self,
        db: Session,
        execution_uid: str,
        *,
        actor: str = "analyst",
        reason: str | None = None,
    ) -> Phase5ResponseExecution:
        exe = self._claim_execution_transition(
            db,
            execution_uid,
            expected_status="PENDING_APPROVAL",
            next_status="REJECTED",
            action_label="rejected",
        )
        exe.rejected_by = actor
        exe.rejection_reason = reason or "Rejected by analyst."
        exe.decided_at = utcnow()
        exe.outcome_message = f"Rejected by {actor}: {exe.rejection_reason}"

        inc = db.get(Phase5Incident, exe.incident_id)
        if inc is not None:
            _append_timeline(inc, event_type="response_rejected", actor=actor, message=exe.outcome_message, details={"execution_uid": exe.execution_uid})
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="response.reject",
            object_type="p5_response_execution",
            object_id=exe.execution_uid,
            outcome="rejected",
            details={"reason": exe.rejection_reason},
        )
        return exe

    def rollback_action(
        self,
        db: Session,
        execution_uid: str,
        *,
        actor: str = "analyst",
        reason: str | None = None,
    ) -> Phase5ResponseExecution:
        """Simulate rollback/recovery of a previously simulated response execution."""
        exe = self._claim_execution_transition(
            db,
            execution_uid,
            expected_status="SIMULATED_EXECUTED",
            next_status="ROLLED_BACK",
            action_label="rolled back",
        )

        if exe.action_type in ("isolate_node", "quarantine_asset"):
            node = db.scalar(select(NetworkNode).where(NetworkNode.code == exe.target_ref))
            if node is not None:
                node.status = str(exe.before_state_json.get("node_status", "healthy"))

        exe.rolled_back_at = utcnow()
        exe.after_state_json = {**exe.before_state_json, "rolled_back": True, "simulated": True}
        exe.outcome_message = f"Simulated rollback completed for {exe.action_type} on {exe.target_ref}."

        inc = db.get(Phase5Incident, exe.incident_id)
        if inc is not None:
            _append_timeline(inc, event_type="response_rolled_back", actor=actor, message=exe.outcome_message, details={"execution_uid": exe.execution_uid, "reason": reason})
            if inc.status == "CONTAINED":
                inc.status = "RECOVERY"
                _append_timeline(inc, event_type="status_transition", actor=actor, message="Incident transitioned from CONTAINED to RECOVERY after rollback.")

        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="response.rollback",
            object_type="p5_response_execution",
            object_id=exe.execution_uid,
            details={"reason": reason, "restored_state": exe.after_state_json},
        )
        return exe

    def list_executions(
        self,
        db: Session,
        *,
        incident_id: int | None = None,
        status: str | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[Phase5ResponseExecution], int]:
        query = select(Phase5ResponseExecution)
        if incident_id is not None:
            query = query.where(Phase5ResponseExecution.incident_id == incident_id)
        if status:
            query = query.where(Phase5ResponseExecution.status == status.strip().upper())
        total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = list(
            db.scalars(
                query.order_by(Phase5ResponseExecution.requested_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, int(total)
