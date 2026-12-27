"""Repository and Stage 5.1 Threat Intelligence ingestion/management service."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Sequence

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.threat_intelligence.ioc_utils import (
    IOCValidationError,
    build_ioc_dedupe_key,
    effective_ioc_status,
    normalize_ioc,
    normalize_utc,
)
from app.threat_intelligence.models import (
    Phase5AuditEvent,
    ThreatIndicator,
    ThreatIntelSource,
    utcnow,
)
from app.threat_intelligence.schemas import IOCIn, ThreatSourceCreate


def record_phase5_audit(
    db: Session,
    *,
    actor: str,
    action: str,
    object_type: str,
    object_id: str,
    outcome: str = "success",
    details: dict[str, Any] | None = None,
) -> Phase5AuditEvent:
    """Append an immutable-by-convention audit event inside the current transaction."""
    ev = Phase5AuditEvent(
        event_uid=f"P5-AUD-{uuid.uuid4().hex[:12].upper()}",
        actor=actor,
        action=action,
        object_type=object_type,
        object_id=object_id,
        outcome=outcome,
        details_json=details or {},
        created_at=utcnow(),
    )
    db.add(ev)
    return ev


class ThreatIntelRepository:
    """Repository for threat-intelligence sources and normalized IOCs."""

    def get_or_create_source(
        self,
        db: Session,
        *,
        name: str,
        provider_type: str = "internal",
        reliability_score: float = 0.75,
        enabled: bool = True,
        description: str | None = None,
    ) -> ThreatIntelSource:
        existing = db.scalar(select(ThreatIntelSource).where(ThreatIntelSource.name == name))
        if existing is not None:
            return existing
        src = ThreatIntelSource(
            source_uid=f"TISRC-{uuid.uuid4().hex[:10].upper()}",
            name=name,
            provider_type=provider_type,
            reliability_score=reliability_score,
            enabled=enabled,
            description=description,
        )
        try:
            with db.begin_nested():
                db.add(src)
                db.flush()
            return src
        except IntegrityError:
            existing_after = db.scalar(select(ThreatIntelSource).where(ThreatIntelSource.name == name))
            if existing_after is None:
                raise
            return existing_after

    def create_source(self, db: Session, payload: ThreatSourceCreate, *, actor: str = "analyst") -> ThreatIntelSource:
        existing = db.scalar(select(ThreatIntelSource).where(ThreatIntelSource.name == payload.name))
        if existing is not None:
            raise ValueError(f"Threat intelligence source '{payload.name}' already exists.")
        src = ThreatIntelSource(
            source_uid=f"TISRC-{uuid.uuid4().hex[:10].upper()}",
            name=payload.name,
            provider_type=payload.provider_type,
            reliability_score=payload.reliability_score,
            enabled=payload.enabled,
            description=payload.description,
        )
        db.add(src)
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="threat_source.create",
            object_type="ti_source",
            object_id=src.source_uid,
            details={"name": src.name, "provider_type": src.provider_type, "reliability_score": src.reliability_score},
        )
        return src

    def list_sources(self, db: Session) -> list[ThreatIntelSource]:
        return list(db.scalars(select(ThreatIntelSource).order_by(ThreatIntelSource.id)).all())

    def ingest_ioc(
        self,
        db: Session,
        payload: IOCIn,
        *,
        actor: str = "analyst",
        now: datetime | None = None,
    ) -> tuple[ThreatIndicator, bool]:
        """Validate, normalize, and deduplicate an IOC. Returns (indicator, created)."""
        ioc_type, norm_val = normalize_ioc(payload.ioc_type, payload.value)
        dedupe_key = build_ioc_dedupe_key(ioc_type, norm_val)
        src = self.get_or_create_source(db, name=payload.source_name)
        if not src.enabled:
            raise IOCValidationError(f"Threat intelligence source '{src.name}' is disabled.")

        ref_now = normalize_utc(now) or utcnow()
        exp = normalize_utc(payload.expires_at)
        eff_status = effective_ioc_status(payload.status, exp, ref_now)

        existing = db.scalar(select(ThreatIndicator).where(ThreatIndicator.dedupe_key == dedupe_key))
        if existing is not None:
            return self._merge_existing_ioc(
                db,
                existing=existing,
                src=src,
                payload=payload,
                dedupe_key=dedupe_key,
                eff_status=eff_status,
                exp=exp,
                ref_now=ref_now,
                actor=actor,
            )

        ind = ThreatIndicator(
            indicator_uid=f"IOC-{uuid.uuid4().hex[:12].upper()}",
            source_id=src.id,
            ioc_type=ioc_type,
            raw_value=payload.value.strip(),
            normalized_value=norm_val,
            dedupe_key=dedupe_key,
            status=eff_status,
            confidence=float(payload.confidence),
            severity=payload.severity,
            tags_json=sorted(set(payload.tags)),
            provenance_json=[
                {
                    "source_uid": src.source_uid,
                    "source_name": src.name,
                    "reliability": src.reliability_score,
                    "reported_confidence": float(payload.confidence),
                    "observed_at": ref_now.isoformat(),
                }
            ],
            first_seen=ref_now,
            last_seen=ref_now,
            expires_at=exp,
        )
        try:
            with db.begin_nested():
                db.add(ind)
                db.flush()
                record_phase5_audit(
                    db,
                    actor=actor,
                    action="ioc.ingest",
                    object_type="ti_indicator",
                    object_id=ind.indicator_uid,
                    details={"ioc_type": ioc_type, "normalized_value": norm_val, "source": src.name, "status": eff_status},
                )
            return ind, True
        except IntegrityError:
            existing_after = db.scalar(select(ThreatIndicator).where(ThreatIndicator.dedupe_key == dedupe_key))
            if existing_after is None:
                raise
            return self._merge_existing_ioc(
                db,
                existing=existing_after,
                src=src,
                payload=payload,
                dedupe_key=dedupe_key,
                eff_status=eff_status,
                exp=exp,
                ref_now=ref_now,
                actor=actor,
            )

    def _merge_existing_ioc(
        self,
        db: Session,
        *,
        existing: ThreatIndicator,
        src: ThreatIntelSource,
        payload: IOCIn,
        dedupe_key: str,
        eff_status: str,
        exp: datetime | None,
        ref_now: datetime,
        actor: str,
    ) -> tuple[ThreatIndicator, bool]:
        existing.last_seen = ref_now
        existing.confidence = max(existing.confidence, float(payload.confidence))
        if payload.severity == "CRITICAL" or (payload.severity == "HIGH" and existing.severity in ("LOW", "MEDIUM")):
            existing.severity = payload.severity
        if exp is not None and (existing.expires_at is None or exp > normalize_utc(existing.expires_at)):
            existing.expires_at = exp
        if existing.status != "revoked":
            existing.status = effective_ioc_status(eff_status, existing.expires_at, ref_now)
        merged_tags = sorted(set(existing.tags_json or []) | set(payload.tags))
        existing.tags_json = merged_tags
        prov = list(existing.provenance_json or [])
        if not any(p.get("source_uid") == src.source_uid for p in prov):
            prov.append(
                {
                    "source_uid": src.source_uid,
                    "source_name": src.name,
                    "reliability": src.reliability_score,
                    "reported_confidence": float(payload.confidence),
                    "observed_at": ref_now.isoformat(),
                }
            )
            existing.provenance_json = prov
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="ioc.deduplicated_update",
            object_type="ti_indicator",
            object_id=existing.indicator_uid,
            details={"dedupe_key": dedupe_key, "source": src.name},
        )
        return existing, False

    def bulk_ingest_iocs(
        self,
        db: Session,
        items: Sequence[IOCIn],
        *,
        actor: str = "analyst",
    ) -> dict[str, Any]:
        """Ingest a batch of IOCs with per-item validation isolation and error reporting."""
        created_count = 0
        updated_count = 0
        errors: list[dict[str, Any]] = []
        ingested_uids: list[str] = []

        for idx, item in enumerate(items):
            try:
                with db.begin_nested():
                    ind, created = self.ingest_ioc(db, item, actor=actor)
                    ingested_uids.append(ind.indicator_uid)
                    if created:
                        created_count += 1
                    else:
                        updated_count += 1
            except (IOCValidationError, ValueError) as exc:
                errors.append({"index": idx, "value": item.value, "ioc_type": item.ioc_type, "error": str(exc)})
                record_phase5_audit(
                    db,
                    actor=actor,
                    action="ioc.ingest_rejected",
                    object_type="ti_indicator",
                    object_id=f"batch-idx-{idx}",
                    outcome="rejected",
                    details={"ioc_type": item.ioc_type, "error": str(exc)},
                )

        return {
            "total_submitted": len(items),
            "created_count": created_count,
            "deduplicated_count": updated_count,
            "rejected_count": len(errors),
            "indicator_uids": ingested_uids,
            "errors": errors,
        }

    def lookup_ioc(self, db: Session, ioc_type: str, value: str) -> ThreatIndicator | None:
        kind, norm_val = normalize_ioc(ioc_type, value)
        dedupe_key = build_ioc_dedupe_key(kind, norm_val)
        return db.scalar(select(ThreatIndicator).where(ThreatIndicator.dedupe_key == dedupe_key))

    def list_indicators(
        self,
        db: Session,
        *,
        ioc_type: str | None = None,
        status: str | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[ThreatIndicator], int]:
        query = select(ThreatIndicator)
        if ioc_type:
            query = query.where(ThreatIndicator.ioc_type == ioc_type.strip().lower())
        if status:
            query = query.where(ThreatIndicator.status == status.strip().lower())
        total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = list(
            db.scalars(
                query.order_by(ThreatIndicator.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, int(total)

    def update_indicator_status(
        self,
        db: Session,
        indicator_uid: str,
        new_status: str,
        *,
        actor: str = "analyst",
    ) -> ThreatIndicator:
        ind = db.scalar(select(ThreatIndicator).where(ThreatIndicator.indicator_uid == indicator_uid))
        if ind is None:
            raise LookupError(f"Indicator '{indicator_uid}' not found.")
        prev = ind.status
        ind.status = new_status
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="ioc.status_update",
            object_type="ti_indicator",
            object_id=ind.indicator_uid,
            details={"previous_status": prev, "new_status": new_status},
        )
        return ind
