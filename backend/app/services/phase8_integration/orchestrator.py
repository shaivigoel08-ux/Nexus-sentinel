"""Phase 8 integration orchestrator connecting persisted telemetry to Phase5Pipeline.

Transaction Ownership Contract:
- The caller (FastAPI route handler or test harness) owns the outer SQLAlchemy
  Session transaction (`db.commit()` / `db.rollback()`).
- `CampaignIntegrationService` uses `db.begin_nested()` savepoints for claim
  insertion and `Phase5Pipeline` execution, never commits mid-flight, and
  flushes state transitions (`PROCESSING` -> `COMPLETED` | `FAILED` | `RETRYABLE_FAILURE`)
  into the caller's transaction.
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.models.sentinel import TelemetryEvent
from app.services.phase8_integration.mapper import TelemetryMappingError, TelemetryMappingService
from app.services.phase8_integration.models import Phase8IntegrationRecord
from app.services.phase8_integration.schemas import (
    CampaignProcessOut,
    CampaignStatusOut,
    IntegrationRecordOut,
)
from app.threat_intelligence.pipeline import Phase5Pipeline

logger = logging.getLogger("nexus.phase8.orchestrator")

DEFAULT_PROCESSING_LEASE_SECONDS = 300.0
NON_RETRYABLE_PROGRAMMING_ERRORS = (ValueError, TypeError, AttributeError, KeyError, LookupError)
TRANSIENT_RETRYABLE_ERRORS = (OperationalError, TimeoutError, ConnectionError, OSError)


class IntegrationConflictError(RuntimeError):
    """Raised when an integration record is concurrently in PROCESSING or ineligible for retry."""


class RetryableIntegrationError(RuntimeError):
    """Explicitly retryable downstream or infrastructure error."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _record_to_out(rec: Phase8IntegrationRecord, *, duplicate: bool = False) -> IntegrationRecordOut:
    return IntegrationRecordOut(
        processing_uid=rec.processing_uid,
        idempotency_key=rec.idempotency_key,
        processing_scope=rec.processing_scope,
        telemetry_event_id=rec.telemetry_event_id,
        event_uid=rec.event_uid,
        campaign_uid=rec.campaign_uid,
        status="DUPLICATE" if duplicate else rec.status,
        duplicate=duplicate,
        attempt_count=rec.attempt_count,
        duration_ms=rec.duration_ms,
        error_category=rec.error_category,
        error_message=rec.error_message,
        ml_anomaly_score=rec.ml_anomaly_score,
        ml_risk_band=rec.ml_risk_band,
        ml_is_anomaly=rec.ml_is_anomaly,
        correlation_uids=list(rec.correlation_uids_json or []),
        incident_uids=list(rec.incident_uids_json or []),
        assessment_uids=list(rec.assessment_uids_json or []),
        provenance=dict(rec.provenance_json or {}),
        created_at=rec.created_at,
        updated_at=rec.updated_at,
        completed_at=rec.completed_at,
    )


class CampaignIntegrationService:
    """Idempotent, concurrency-safe orchestrator bridging Phase 3 telemetry -> Phase 5."""

    def __init__(
        self,
        *,
        pipeline: Phase5Pipeline | None = None,
        mapper: TelemetryMappingService | None = None,
        processing_lease_seconds: float = DEFAULT_PROCESSING_LEASE_SECONDS,
    ) -> None:
        self.pipeline = pipeline or Phase5Pipeline()
        self.mapper = mapper or TelemetryMappingService()
        self.processing_lease_seconds = max(1.0, float(processing_lease_seconds))

    @staticmethod
    def make_idempotency_key(telemetry_event_id: int, processing_scope: str = "default") -> str:
        return f"{processing_scope}:{telemetry_event_id}"

    def _new_lease_metadata(self, *, now: datetime | None = None) -> dict[str, str]:
        started = now or _utcnow()
        expires = started + timedelta(seconds=self.processing_lease_seconds)
        return {
            "lease_token": uuid.uuid4().hex[:16],
            "processing_started_at": started.isoformat(),
            "lease_expires_at": expires.isoformat(),
        }

    def _is_lease_expired(self, rec: Phase8IntegrationRecord, *, now: datetime | None = None) -> bool:
        current = now or _utcnow()
        prov = rec.provenance_json or {}
        raw_exp = prov.get("lease_expires_at")
        if isinstance(raw_exp, str) and raw_exp:
            try:
                return current >= _ensure_utc(datetime.fromisoformat(raw_exp))
            except ValueError:
                pass
        if rec.updated_at is not None:
            return current >= (_ensure_utc(rec.updated_at) + timedelta(seconds=self.processing_lease_seconds))
        return False

    def _claim_or_fetch(
        self,
        db: Session,
        event: TelemetryEvent,
        processing_scope: str,
    ) -> tuple[Phase8IntegrationRecord, bool]:
        """Claim a PROCESSING record or return an existing COMPLETED/FAILED/PROCESSING record."""
        key = self.make_idempotency_key(event.id, processing_scope)
        lease = self._new_lease_metadata()
        rec = Phase8IntegrationRecord(
            processing_uid=f"P8P-{uuid.uuid4().hex[:12].upper()}",
            idempotency_key=key,
            processing_scope=processing_scope,
            telemetry_event_id=event.id,
            event_uid=event.event_uid,
            campaign_uid=event.campaign_uid,
            status="PROCESSING",
            attempt_count=1,
            provenance_json={
                "event_uid": event.event_uid,
                "campaign_uid": event.campaign_uid,
                **lease,
            },
        )
        try:
            with db.begin_nested():
                db.add(rec)
                db.flush()
            return rec, True
        except IntegrityError:
            existing = db.scalar(
                select(Phase8IntegrationRecord).where(Phase8IntegrationRecord.idempotency_key == key)
            )
            if existing is None:
                raise
            return existing, False

    def _execute_claimed(
        self,
        db: Session,
        rec: Phase8IntegrationRecord,
        event: TelemetryEvent,
        *,
        overrides: Optional[Mapping[str, Optional[str]]] = None,
        actor: str = "analyst",
    ) -> IntegrationRecordOut:
        started = time.perf_counter()
        existing_prov = dict(rec.provenance_json or {})
        try:
            mapped = self.mapper.map_event(db, event, overrides=overrides)
            with db.begin_nested():
                result = self.pipeline.process_observable_event(
                    db,
                    features=mapped.inference_features,
                    node_id=mapped.node_id,
                    node_type=mapped.node_type,
                    timestamp_utc=mapped.timestamp_utc,
                    telemetry_event_id=mapped.telemetry_event_id,
                    source_ip=mapped.source_ip,
                    destination_ip=mapped.destination_ip,
                    domain=mapped.domain,
                    url=mapped.url,
                    file_hash=mapped.file_hash,
                    actor=actor,
                )
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
            ml_info = result.get("ml_assessment", {})
            rec.status = "COMPLETED"
            rec.duration_ms = elapsed_ms
            rec.error_category = None
            rec.error_message = None
            rec.ml_anomaly_score = ml_info.get("anomaly_score")
            rec.ml_risk_band = ml_info.get("risk_band")
            rec.ml_is_anomaly = ml_info.get("is_anomaly")
            rec.correlation_uids_json = [
                c["correlation_uid"] if isinstance(c, Mapping) else c.correlation_uid
                for c in result.get("correlations", [])
            ]
            rec.incident_uids_json = [
                i["incident_uid"] if isinstance(i, Mapping) else i.incident_uid
                for i in result.get("incidents", [])
            ]
            rec.assessment_uids_json = [
                a["assessment_uid"] if isinstance(a, Mapping) else a.assessment_uid
                for a in result.get("assessments", [])
            ]
            rec.provenance_json = {
                **existing_prov,
                **mapped.provenance,
                "warnings": result.get("warnings", []),
                "model_name": ml_info.get("model_name"),
                "model_version": ml_info.get("model_version"),
            }
            rec.completed_at = _utcnow()
            db.flush()
            return _record_to_out(rec, duplicate=False)
        except TelemetryMappingError as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
            rec.status = "FAILED"
            rec.duration_ms = elapsed_ms
            rec.error_category = "mapping_validation_error"
            rec.error_message = str(exc)
            rec.provenance_json = {**existing_prov, "last_error_category": rec.error_category}
            db.flush()
            return _record_to_out(rec, duplicate=False)
        except (RetryableIntegrationError, *TRANSIENT_RETRYABLE_ERRORS) as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
            logger.warning(
                "Retryable failure processing event_uid=%s (%s): %s",
                event.event_uid,
                type(exc).__name__,
                exc,
            )
            rec.status = "RETRYABLE_FAILURE"
            rec.duration_ms = elapsed_ms
            rec.error_category = type(exc).__name__
            rec.error_message = str(exc)
            rec.provenance_json = {**existing_prov, "last_error_category": rec.error_category}
            db.flush()
            return _record_to_out(rec, duplicate=False)
        except NON_RETRYABLE_PROGRAMMING_ERRORS as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
            logger.exception(
                "Non-retryable contract/programming error processing event_uid=%s (%s)",
                event.event_uid,
                type(exc).__name__,
            )
            rec.status = "FAILED"
            rec.duration_ms = elapsed_ms
            rec.error_category = f"non_retryable_{type(exc).__name__}"
            rec.error_message = f"Non-retryable processing error ({type(exc).__name__})."
            rec.provenance_json = {**existing_prov, "last_error_category": rec.error_category}
            db.flush()
            return _record_to_out(rec, duplicate=False)
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 3)
            logger.exception(
                "Unexpected internal failure processing event_uid=%s (%s)",
                event.event_uid,
                type(exc).__name__,
            )
            rec.status = "FAILED"
            rec.duration_ms = elapsed_ms
            rec.error_category = f"internal_{type(exc).__name__}"
            rec.error_message = "Internal pipeline processing failure."
            rec.provenance_json = {**existing_prov, "last_error_category": rec.error_category}
            db.flush()
            return _record_to_out(rec, duplicate=False)

    def process_event(
        self,
        db: Session,
        event_id: int,
        *,
        processing_scope: str = "default",
        overrides: Optional[Mapping[str, Optional[str]]] = None,
        actor: str = "analyst",
    ) -> IntegrationRecordOut:
        event = db.get(TelemetryEvent, event_id)
        if event is None:
            raise LookupError(f"TelemetryEvent id={event_id} not found.")

        rec, claimed = self._claim_or_fetch(db, event, processing_scope)
        if not claimed:
            if rec.status == "COMPLETED":
                return _record_to_out(rec, duplicate=True)
            if rec.status == "PROCESSING":
                raise IntegrationConflictError(
                    f"TelemetryEvent id={event_id} is currently PROCESSING under '{rec.processing_uid}'."
                )
            return _record_to_out(rec, duplicate=False)

        return self._execute_claimed(db, rec, event, overrides=overrides, actor=actor)

    def retry_record(
        self,
        db: Session,
        processing_uid: str,
        *,
        overrides: Optional[Mapping[str, Optional[str]]] = None,
        actor: str = "analyst",
    ) -> IntegrationRecordOut:
        rec = db.scalar(
            select(Phase8IntegrationRecord)
            .where(Phase8IntegrationRecord.processing_uid == processing_uid)
            .with_for_update()
        )
        if rec is None:
            raise LookupError(f"Integration record '{processing_uid}' not found.")
        if rec.status == "COMPLETED":
            return _record_to_out(rec, duplicate=True)
        if rec.status == "FAILED":
            raise IntegrationConflictError(
                f"Integration record '{processing_uid}' is in terminal FAILED state and cannot be retried."
            )

        now = _utcnow()
        if rec.status == "PROCESSING":
            if not self._is_lease_expired(rec, now=now):
                raise IntegrationConflictError(
                    f"Integration record '{processing_uid}' has an active PROCESSING lease and cannot be reclaimed."
                )
            expected_status = "PROCESSING"
            last_err_cat = "stale_processing_lease_expired"
        elif rec.status == "RETRYABLE_FAILURE":
            expected_status = "RETRYABLE_FAILURE"
            last_err_cat = rec.error_category or "retryable_failure"
        else:
            raise IntegrationConflictError(
                f"Integration record '{processing_uid}' cannot be retried from status '{rec.status}'."
            )

        old_attempt = rec.attempt_count
        new_lease = self._new_lease_metadata(now=now)
        new_prov = {
            **dict(rec.provenance_json or {}),
            **new_lease,
            "last_error_category": last_err_cat,
        }

        claim = db.execute(
            update(Phase8IntegrationRecord)
            .where(
                Phase8IntegrationRecord.id == rec.id,
                Phase8IntegrationRecord.status == expected_status,
                Phase8IntegrationRecord.attempt_count == old_attempt,
            )
            .values(
                status="PROCESSING",
                attempt_count=old_attempt + 1,
                provenance_json=new_prov,
                updated_at=now,
            )
        )
        if claim.rowcount != 1:
            raise IntegrationConflictError(
                f"Integration record '{processing_uid}' was concurrently claimed."
            )
        db.refresh(rec)

        event = db.get(TelemetryEvent, rec.telemetry_event_id)
        if event is None:
            rec.status = "FAILED"
            rec.error_category = "missing_event"
            rec.error_message = f"TelemetryEvent id={rec.telemetry_event_id} no longer exists."
            db.flush()
            return _record_to_out(rec, duplicate=False)

        return self._execute_claimed(db, rec, event, overrides=overrides, actor=actor)

    def process_campaign(
        self,
        db: Session,
        campaign_uid: str,
        *,
        processing_scope: str = "default",
        limit: int = 40,
        offset: int = 0,
        overrides: Optional[Mapping[str, Optional[str]]] = None,
        actor: str = "analyst",
    ) -> CampaignProcessOut:
        if offset < 0:
            raise ValueError("offset must be >= 0.")
        if limit < 1 or limit > 200:
            raise ValueError("limit must be between 1 and 200.")

        total_campaign_events = int(
            db.scalar(
                select(func.count(TelemetryEvent.id)).where(TelemetryEvent.campaign_uid == campaign_uid)
            )
            or 0
        )
        if total_campaign_events == 0:
            raise LookupError(f"No telemetry events found for campaign_uid='{campaign_uid}'.")

        events = list(
            db.scalars(
                select(TelemetryEvent)
                .where(TelemetryEvent.campaign_uid == campaign_uid)
                .order_by(TelemetryEvent.timestamp.asc(), TelemetryEvent.id.asc())
                .offset(offset)
                .limit(limit)
            ).all()
        )

        records: list[IntegrationRecordOut] = []
        completed_count = 0
        duplicate_count = 0
        failed_count = 0
        retryable_count = 0
        for ev in events:
            out = self.process_event(
                db,
                ev.id,
                processing_scope=processing_scope,
                overrides=overrides,
                actor=actor,
            )
            records.append(out)
            if out.duplicate:
                duplicate_count += 1
            elif out.status == "COMPLETED":
                completed_count += 1
            elif out.status == "FAILED":
                failed_count += 1
            elif out.status == "RETRYABLE_FAILURE":
                retryable_count += 1

        has_more = (offset + len(events)) < total_campaign_events
        next_offset = (offset + len(events)) if has_more else None
        page_completed = (len(events) > 0) and (failed_count == 0) and (retryable_count == 0)

        scope_records = list(
            db.scalars(
                select(Phase8IntegrationRecord).where(
                    Phase8IntegrationRecord.campaign_uid == campaign_uid,
                    Phase8IntegrationRecord.processing_scope == processing_scope,
                )
            ).all()
        )
        total_completed_scope = sum(1 for r in scope_records if r.status == "COMPLETED")
        any_failures_scope = any(r.status in ("FAILED", "RETRYABLE_FAILURE") for r in scope_records)
        campaign_completed = (total_completed_scope == total_campaign_events) and (total_campaign_events > 0)
        if campaign_completed:
            summary = "completed"
        elif any_failures_scope:
            summary = "partial_failure"
        else:
            summary = "incomplete"

        return CampaignProcessOut(
            campaign_uid=campaign_uid,
            processing_scope=processing_scope,
            offset=offset,
            limit=limit,
            selected_count=len(events),
            total_events_found=len(events),
            total_campaign_events=total_campaign_events,
            processed_count=len(records),
            completed_count=completed_count,
            duplicate_count=duplicate_count,
            failed_count=failed_count,
            retryable_failure_count=retryable_count,
            has_more=has_more,
            next_offset=next_offset,
            page_completed=page_completed,
            campaign_completed=campaign_completed,
            campaign_status_summary=summary,
            records=records,
        )

    def campaign_status(self, db: Session, campaign_uid: str) -> CampaignStatusOut:
        events = list(
            db.scalars(select(TelemetryEvent.id).where(TelemetryEvent.campaign_uid == campaign_uid)).all()
        )
        records = list(
            db.scalars(
                select(Phase8IntegrationRecord).where(Phase8IntegrationRecord.campaign_uid == campaign_uid)
            ).all()
        )
        incidents: set[str] = set()
        for r in records:
            for uid_val in r.incident_uids_json or []:
                incidents.add(uid_val)
        completed = sum(1 for r in records if r.status == "COMPLETED")
        total_events = len(events)
        pending = max(0, total_events - len(records))
        return CampaignStatusOut(
            campaign_uid=campaign_uid,
            total_telemetry_events=total_events,
            total_records=len(records),
            completed_count=completed,
            failed_count=sum(1 for r in records if r.status == "FAILED"),
            retryable_failure_count=sum(1 for r in records if r.status == "RETRYABLE_FAILURE"),
            processing_count=sum(1 for r in records if r.status == "PROCESSING"),
            pending_count=pending,
            campaign_completed=(total_events > 0 and completed >= total_events and pending == 0),
            unique_incidents=sorted(incidents),
        )
