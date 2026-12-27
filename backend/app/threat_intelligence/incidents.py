"""Stage 5.4: Phase 5 Incident Management Lifecycle with strict state-transition validation."""

from __future__ import annotations

import re
import uuid
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import sanitize_text
from app.threat_intelligence.ioc_utils import bound_dedupe_key
from app.threat_intelligence.models import Phase5Incident, ThreatCorrelation, utcnow
from app.threat_intelligence.repositories import record_phase5_audit
from app.threat_intelligence.schemas import Phase5IncidentCreate

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_DISALLOWED_MARKUP_RE = re.compile(r"[<>]")


def _sanitize_incident_text(value: str, *, max_length: int, field_name: str) -> str:
    """Strip control characters, enforce max length, and reject HTML/script angle brackets."""
    cleaned = _CTRL_RE.sub("", value).strip()
    if len(cleaned) > max_length:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field_name} exceeds maximum length of {max_length}",
        )
    if _DISALLOWED_MARKUP_RE.search(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field_name} contains unsupported markup characters",
        )
    return cleaned

INCIDENT_STATES: tuple[str, ...] = (
    "NEW",
    "TRIAGED",
    "INVESTIGATING",
    "CONTAINMENT_PENDING",
    "CONTAINED",
    "RECOVERY",
    "RESOLVED",
    "CLOSED",
)

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "NEW": {"TRIAGED", "INVESTIGATING", "CLOSED"},
    "TRIAGED": {"INVESTIGATING", "CONTAINMENT_PENDING", "RESOLVED", "CLOSED"},
    "INVESTIGATING": {"CONTAINMENT_PENDING", "RESOLVED", "CLOSED"},
    "CONTAINMENT_PENDING": {"CONTAINED", "INVESTIGATING", "RESOLVED"},
    "CONTAINED": {"RECOVERY", "RESOLVED"},
    "RECOVERY": {"RESOLVED", "CONTAINED"},
    "RESOLVED": {"CLOSED", "INVESTIGATING"},
    "CLOSED": set(),
}


class InvalidLifecycleTransitionError(ValueError):
    """Raised when an incident lifecycle transition violates policy."""


def _append_timeline(inc: Phase5Incident, *, event_type: str, actor: str, message: str, details: dict[str, Any] | None = None) -> None:
    tl = list(inc.timeline_json or [])
    tl.append(
        {
            "event_type": event_type,
            "actor": actor,
            "message": message,
            "details": details or {},
            "timestamp": utcnow().isoformat(),
        }
    )
    inc.timeline_json = tl


class Phase5IncidentService:
    """Service managing incident creation, deduplication, lifecycle, notes, and evidence."""

    def create_incident(
        self,
        db: Session,
        payload: Phase5IncidentCreate,
        *,
        actor: str = "analyst",
        initial_evidence: list[dict[str, Any]] | None = None,
    ) -> tuple[Phase5Incident, bool]:
        """Create or deduplicate an incident. Returns (incident, created)."""
        clean_title = _sanitize_incident_text(payload.title, max_length=256, field_name="title")
        clean_desc = _sanitize_incident_text(payload.description, max_length=2000, field_name="description")

        if payload.dedupe_key:
            existing = db.scalar(select(Phase5Incident).where(Phase5Incident.dedupe_key == payload.dedupe_key))
            if existing is not None:
                return self._merge_duplicate_incident(
                    db,
                    existing=existing,
                    dedupe_key=payload.dedupe_key,
                    initial_evidence=initial_evidence,
                    actor=actor,
                )

        inc = Phase5Incident(
            incident_uid=f"P5-INC-{uuid.uuid4().hex[:10].upper()}",
            dedupe_key=payload.dedupe_key,
            title=clean_title,
            description=clean_desc,
            severity=payload.severity,
            priority=payload.priority,
            risk_score=float(payload.risk_score),
            status="NEW",
            source_node_id=payload.source_node_id,
            correlation_id=payload.correlation_id,
            detection_id=payload.detection_id,
            evidence_json=list(initial_evidence or []),
            notes_json=[],
            timeline_json=[],
        )
        _append_timeline(inc, event_type="incident_created", actor=actor, message=f"Incident created in NEW state: {clean_title}")
        try:
            with db.begin_nested():
                db.add(inc)
                db.flush()
                record_phase5_audit(
                    db,
                    actor=actor,
                    action="incident.create",
                    object_type="p5_incident",
                    object_id=inc.incident_uid,
                    details={"severity": inc.severity, "priority": inc.priority, "risk_score": inc.risk_score},
                )
            return inc, True
        except IntegrityError:
            if not payload.dedupe_key:
                raise
            existing_after = db.scalar(select(Phase5Incident).where(Phase5Incident.dedupe_key == payload.dedupe_key))
            if existing_after is None:
                raise
            return self._merge_duplicate_incident(
                db,
                existing=existing_after,
                dedupe_key=payload.dedupe_key,
                initial_evidence=initial_evidence,
                actor=actor,
            )

    def _merge_duplicate_incident(
        self,
        db: Session,
        *,
        existing: Phase5Incident,
        dedupe_key: str,
        initial_evidence: list[dict[str, Any]] | None,
        actor: str,
    ) -> tuple[Phase5Incident, bool]:
        if initial_evidence:
            ev_list = list(existing.evidence_json or [])
            seen_corr = {item.get("correlation_uid") for item in ev_list if isinstance(item, dict) and item.get("correlation_uid")}
            for item in initial_evidence:
                cid = item.get("correlation_uid") if isinstance(item, dict) else None
                if cid and cid in seen_corr:
                    continue
                if item not in ev_list:
                    ev_list.append(item)
            existing.evidence_json = ev_list
        _append_timeline(
            existing,
            event_type="incident_deduplicated",
            actor=actor,
            message="Duplicate incident trigger merged into existing incident.",
            details={"dedupe_key": dedupe_key},
        )
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="incident.deduplicate",
            object_type="p5_incident",
            object_id=existing.incident_uid,
            details={"dedupe_key": dedupe_key},
        )
        return existing, False

    def create_from_correlation(
        self,
        db: Session,
        correlation: ThreatCorrelation,
        *,
        actor: str = "system",
    ) -> tuple[Phase5Incident, bool]:
        """Create or deduplicate an incident from a ThreatCorrelation."""
        if correlation.match_type == "no_match":
            raise ValueError("Cannot automatically create a correlated incident from a 'no_match' correlation.")

        score = float(correlation.correlation_score)
        if score >= 0.8:
            severity, priority = "CRITICAL", "P1"
        elif score >= 0.6:
            severity, priority = "HIGH", "P2"
        elif score >= 0.4:
            severity, priority = "MEDIUM", "P3"
        else:
            severity, priority = "LOW", "P4"

        raw_dedupe = f"corr:{correlation.matched_field or 'obs'}:{correlation.matched_value or correlation.correlation_uid}:{correlation.node_id if correlation.node_id is not None else 'none'}"
        dedupe_key = bound_dedupe_key(raw_dedupe, 256)
        payload = Phase5IncidentCreate(
            title=f"Correlated {correlation.match_type} on {correlation.matched_field or 'telemetry'}",
            description=correlation.explanation,
            severity=severity,
            priority=priority,
            risk_score=round(score * 100.0, 2),
            source_node_id=correlation.node_id,
            correlation_id=correlation.id,
            detection_id=correlation.detection_id,
            dedupe_key=dedupe_key,
        )
        return self.create_incident(
            db,
            payload,
            actor=actor,
            initial_evidence=[{"type": "threat_correlation", "correlation_uid": correlation.correlation_uid, **correlation.evidence_json}],
        )

    def transition(
        self,
        db: Session,
        incident_uid: str,
        new_status: str,
        *,
        actor: str = "analyst",
        note: str | None = None,
    ) -> Phase5Incident:
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")

        allowed = ALLOWED_TRANSITIONS.get(inc.status, set())
        if new_status not in allowed:
            record_phase5_audit(
                db,
                actor=actor,
                action="incident.transition_rejected",
                object_type="p5_incident",
                object_id=inc.incident_uid,
                outcome="rejected",
                details={"from": inc.status, "to": new_status},
            )
            raise InvalidLifecycleTransitionError(f"Invalid transition from '{inc.status}' to '{new_status}'.")

        prev = inc.status
        inc.status = new_status
        now = utcnow()
        if new_status == "CONTAINED":
            inc.contained_at = now
        elif new_status == "RESOLVED":
            inc.resolved_at = now
        elif new_status == "CLOSED":
            inc.closed_at = now

        _append_timeline(
            inc,
            event_type="status_transition",
            actor=actor,
            message=f"Transitioned from {prev} to {new_status}." + (f" Note: {note}" if note else ""),
            details={"from": prev, "to": new_status},
        )
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="incident.transition",
            object_type="p5_incident",
            object_id=inc.incident_uid,
            details={"from": prev, "to": new_status, "note": note},
        )
        return inc

    def assign(self, db: Session, incident_uid: str, assigned_to: str, *, actor: str = "analyst") -> Phase5Incident:
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")
        prev = inc.assigned_to
        inc.assigned_to = assigned_to
        _append_timeline(inc, event_type="assigned", actor=actor, message=f"Assigned to {assigned_to}.")
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="incident.assign",
            object_type="p5_incident",
            object_id=inc.incident_uid,
            details={"previous": prev, "assigned_to": assigned_to},
        )
        return inc

    def add_note(self, db: Session, incident_uid: str, note: str, *, actor: str = "analyst") -> Phase5Incident:
        clean_note = _sanitize_incident_text(note, max_length=1000, field_name="note")
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")
        notes = list(inc.notes_json or [])
        notes.append({"author": actor, "note": clean_note, "created_at": utcnow().isoformat()})
        inc.notes_json = notes
        _append_timeline(inc, event_type="note_added", actor=actor, message="Analyst note added.")
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="incident.note_add",
            object_type="p5_incident",
            object_id=inc.incident_uid,
            details={"note_length": len(clean_note)},
        )
        return inc

    def add_evidence(self, db: Session, incident_uid: str, evidence: dict[str, Any], *, actor: str = "analyst") -> Phase5Incident:
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        if inc is None:
            raise LookupError(f"Incident '{incident_uid}' not found.")
        ev_list = list(inc.evidence_json or [])
        ev_list.append({**evidence, "added_by": actor, "added_at": utcnow().isoformat()})
        inc.evidence_json = ev_list
        _append_timeline(inc, event_type="evidence_added", actor=actor, message="Evidence item attached.")
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="incident.evidence_add",
            object_type="p5_incident",
            object_id=inc.incident_uid,
            details={"evidence_type": evidence.get("type", "generic")},
        )
        return inc

    def link_related(self, db: Session, incident_uid: str, related_uid: str, *, actor: str = "analyst") -> Phase5Incident:
        inc = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))
        rel = db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == related_uid))
        if inc is None or rel is None:
            raise LookupError("Incident or related incident not found.")
        if inc.id == rel.id:
            raise ValueError("Cannot link an incident to itself.")
        rels = list(inc.related_incident_ids_json or [])
        if rel.id not in rels:
            rels.append(rel.id)
            inc.related_incident_ids_json = rels
            _append_timeline(inc, event_type="related_linked", actor=actor, message=f"Linked related incident {rel.incident_uid}.")
            db.flush()
            record_phase5_audit(
                db,
                actor=actor,
                action="incident.link_related",
                object_type="p5_incident",
                object_id=inc.incident_uid,
                details={"related_uid": rel.incident_uid},
            )
        return inc

    def get_incident(self, db: Session, incident_uid: str) -> Phase5Incident | None:
        return db.scalar(select(Phase5Incident).where(Phase5Incident.incident_uid == incident_uid))

    def list_incidents(
        self,
        db: Session,
        *,
        status: str | None = None,
        severity: str | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[Phase5Incident], int]:
        query = select(Phase5Incident)
        if status:
            query = query.where(Phase5Incident.status == status.strip().upper())
        if severity:
            query = query.where(Phase5Incident.severity == severity.strip().upper())
        total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = list(
            db.scalars(
                query.order_by(Phase5Incident.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, int(total)
