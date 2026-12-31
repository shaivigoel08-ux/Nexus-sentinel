"""Stage 5.7: Audit querying, response effectiveness metrics, and exportable reports."""

from __future__ import annotations

from datetime import timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import ThreatDetection
from app.threat_intelligence.models import (
    Phase5Assessment,
    Phase5AuditEvent,
    Phase5Incident,
    Phase5ResponseExecution,
    ThreatCorrelation,
)


def _as_utc(dt):
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


class Phase5AuditService:
    """Audit retrieval, timing/effectiveness metrics, and exportable incident reports."""

    def list_audit_events(
        self,
        db: Session,
        *,
        action: str | None = None,
        object_type: str | None = None,
        object_id: str | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[Phase5AuditEvent], int]:
        query = select(Phase5AuditEvent)
        if action:
            query = query.where(Phase5AuditEvent.action == action)
        if object_type:
            query = query.where(Phase5AuditEvent.object_type == object_type)
        if object_id:
            query = query.where(Phase5AuditEvent.object_id == object_id)
        total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = list(
            db.scalars(
                query.order_by(Phase5AuditEvent.created_at.desc(), Phase5AuditEvent.id.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, int(total)

    def compute_effectiveness_metrics(self, db: Session) -> dict[str, Any]:
        """Compute timing, outcome summaries, and before/after simulated-state metrics."""
        incidents = list(db.scalars(select(Phase5Incident)).all())
        executions = list(db.scalars(select(Phase5ResponseExecution)).all())

        inc_by_status: dict[str, int] = {}
        det_to_inc_secs: list[float] = []
        inc_map = {inc.id: inc for inc in incidents}

        det_ids = {inc.detection_id for inc in incidents if inc.detection_id is not None}
        corr_ids = {
            inc.correlation_id
            for inc in incidents
            if inc.detection_id is None and inc.correlation_id is not None
        }
        det_map = (
            {
                d.id: d
                for d in db.scalars(select(ThreatDetection).where(ThreatDetection.id.in_(det_ids))).all()
            }
            if det_ids
            else {}
        )
        corr_map = (
            {
                c.id: c
                for c in db.scalars(select(ThreatCorrelation).where(ThreatCorrelation.id.in_(corr_ids))).all()
            }
            if corr_ids
            else {}
        )

        for inc in incidents:
            inc_by_status[inc.status] = inc_by_status.get(inc.status, 0) + 1
            if inc.detection_id is not None:
                det = det_map.get(inc.detection_id)
                if det is not None and det.timestamp is not None:
                    delta = (_as_utc(inc.created_at) - _as_utc(det.timestamp)).total_seconds()
                    if delta >= 0:
                        det_to_inc_secs.append(delta)
            elif inc.correlation_id is not None:
                corr = corr_map.get(inc.correlation_id)
                if corr is not None and corr.created_at is not None:
                    delta = (_as_utc(inc.created_at) - _as_utc(corr.created_at)).total_seconds()
                    if delta >= 0:
                        det_to_inc_secs.append(delta)

        exec_by_status: dict[str, int] = {}
        inc_to_app_secs: list[float] = []
        app_to_exec_secs: list[float] = []
        state_transitions_captured = 0

        for exe in executions:
            exec_by_status[exe.status] = exec_by_status.get(exe.status, 0) + 1
            if exe.decided_at is not None and exe.incident_id in inc_map:
                inc_t = _as_utc(inc_map[exe.incident_id].created_at)
                dec_t = _as_utc(exe.decided_at)
                if dec_t >= inc_t:
                    inc_to_app_secs.append((dec_t - inc_t).total_seconds())
            if exe.executed_at is not None and exe.decided_at is not None:
                ex_t = _as_utc(exe.executed_at)
                dec_t = _as_utc(exe.decided_at)
                if ex_t >= dec_t:
                    app_to_exec_secs.append((ex_t - dec_t).total_seconds())
            if exe.before_state_json and exe.after_state_json:
                state_transitions_captured += 1

        def _avg(vals: list[float]) -> float | None:
            return round(sum(vals) / len(vals), 4) if vals else None

        total_exec = len(executions)
        sim_exec = exec_by_status.get("SIMULATED_EXECUTED", 0)
        corr_by_match: dict[str, int] = {}
        for mt, cnt in db.execute(
            select(ThreatCorrelation.match_type, func.count(ThreatCorrelation.id)).group_by(ThreatCorrelation.match_type)
        ).all():
            corr_by_match[str(mt)] = int(cnt)
        total_corrs = sum(corr_by_match.values())
        pipeline_runs = int(
            db.scalar(select(func.count(Phase5AuditEvent.id)).where(Phase5AuditEvent.action == "pipeline.process")) or 0
        )
        return {
            "total_incidents": len(incidents),
            "incidents_by_status": inc_by_status,
            "total_response_executions": total_exec,
            "executions_by_status": exec_by_status,
            "simulated_execution_rate": round(sim_exec / total_exec, 4) if total_exec else None,
            "before_after_states_captured": state_transitions_captured,
            "mean_detection_to_incident_seconds": _avg(det_to_inc_secs),
            "mean_incident_to_approval_seconds": _avg(inc_to_app_secs),
            "mean_approval_to_execution_seconds": _avg(app_to_exec_secs),
            "audit_event_count": int(db.scalar(select(func.count(Phase5AuditEvent.id))) or 0),
            "correlations_by_match_type": corr_by_match,
            "pipeline_run_count": pipeline_runs,
            "incident_creation_rate": round(len(incidents) / total_corrs, 4) if total_corrs else None,
            "simulated_only": True,
        }

    def export_incident_report(self, db: Session, incident_uid: str) -> dict[str, Any]:
        """Produce a complete, exportable incident + assessment + response + audit report."""
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")

        assessments = list(
            db.scalars(
                select(Phase5Assessment)
                .where(Phase5Assessment.incident_id == inc.id)
                .order_by(Phase5Assessment.created_at.desc())
            ).all()
        )
        executions = list(
            db.scalars(
                select(Phase5ResponseExecution)
                .where(Phase5ResponseExecution.incident_id == inc.id)
                .order_by(Phase5ResponseExecution.requested_at.asc())
            ).all()
        )
        exec_uids = [e.execution_uid for e in executions]
        audit_events = list(
            db.scalars(
                select(Phase5AuditEvent)
                .where(Phase5AuditEvent.object_id.in_([inc.incident_uid, *exec_uids]))
                .order_by(Phase5AuditEvent.created_at.asc(), Phase5AuditEvent.id.asc())
            ).all()
        )

        return {
            "report_type": "nexus_sentinel_phase5_incident_report",
            "simulated_environment": True,
            "incident": {
                "incident_uid": inc.incident_uid,
                "title": inc.title,
                "description": inc.description,
                "severity": inc.severity,
                "priority": inc.priority,
                "risk_score": inc.risk_score,
                "status": inc.status,
                "assigned_to": inc.assigned_to,
                "created_at": inc.created_at.isoformat(),
                "contained_at": inc.contained_at.isoformat() if inc.contained_at else None,
                "resolved_at": inc.resolved_at.isoformat() if inc.resolved_at else None,
                "closed_at": inc.closed_at.isoformat() if inc.closed_at else None,
                "evidence": inc.evidence_json,
                "notes": inc.notes_json,
                "timeline": inc.timeline_json,
            },
            "assessments": [
                {
                    "assessment_uid": a.assessment_uid,
                    "risk_score": a.risk_score,
                    "confidence": a.confidence,
                    "priority": a.priority,
                    "summary": a.summary,
                    "rationale": a.rationale,
                    "missing_evidence": a.missing_evidence_json,
                    "recommendations": a.recommendations_json,
                    "mitre_techniques": a.mitre_techniques_json,
                    "is_deterministic": a.is_deterministic,
                }
                for a in assessments
            ],
            "response_executions": [
                {
                    "execution_uid": e.execution_uid,
                    "action_type": e.action_type,
                    "target_ref": e.target_ref,
                    "status": e.status,
                    "simulated": e.simulated,
                    "before_state": e.before_state_json,
                    "after_state": e.after_state_json,
                    "outcome_message": e.outcome_message,
                }
                for e in executions
            ],
            "audit_trail": [
                {
                    "event_uid": ev.event_uid,
                    "actor": ev.actor,
                    "action": ev.action,
                    "object_type": ev.object_type,
                    "object_id": ev.object_id,
                    "outcome": ev.outcome,
                    "details": ev.details_json,
                    "created_at": ev.created_at.isoformat(),
                }
                for ev in audit_events
            ],
        }
