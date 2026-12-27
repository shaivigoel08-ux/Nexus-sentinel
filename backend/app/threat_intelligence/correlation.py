"""Stage 5.3: Detection & observable telemetry correlation against Threat Intelligence."""

from __future__ import annotations

import ipaddress
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.threat_intelligence.enrichment import evaluate_freshness
from app.threat_intelligence.ioc_utils import (
    IOCValidationError,
    bound_dedupe_key,
    build_ioc_dedupe_key,
    effective_ioc_status,
    normalize_ioc,
)
from app.threat_intelligence.models import (
    ThreatCorrelation,
    ThreatIndicator,
    ThreatIntelSource,
    utcnow,
)
from app.threat_intelligence.repositories import record_phase5_audit
from app.threat_intelligence.schemas import CorrelationRequest


def _infer_ip_type(val: str) -> str | None:
    try:
        addr = ipaddress.ip_address(val.strip())
        return "ipv4" if addr.version == 4 else "ipv6"
    except ValueError:
        return None


def _infer_hash_type(val: str) -> str | None:
    cleaned = val.strip().lower()
    if len(cleaned) == 32:
        return "md5"
    if len(cleaned) == 40:
        return "sha1"
    if len(cleaned) == 64:
        return "sha256"
    return None


class ThreatCorrelationService:
    """Correlates observable telemetry & detections with normalized IOCs (zero GT leakage)."""

    def correlate(
        self,
        db: Session,
        request: CorrelationRequest,
        *,
        actor: str = "system",
        now: datetime | None = None,
    ) -> list[ThreatCorrelation]:
        """Correlate observable fields in request with stored IOCs. Returns created/existing records."""
        probes: list[tuple[str, str, str]] = []
        for field_name, raw_val in (
            ("source_ip", request.source_ip),
            ("destination_ip", request.destination_ip),
        ):
            if raw_val:
                ip_kind = _infer_ip_type(raw_val)
                if ip_kind:
                    try:
                        _, norm = normalize_ioc(ip_kind, raw_val)
                        probes.append((field_name, ip_kind, norm))
                    except IOCValidationError:
                        pass

        if request.domain:
            try:
                _, norm = normalize_ioc("domain", request.domain)
                probes.append(("domain", "domain", norm))
            except IOCValidationError:
                pass

        if request.url:
            try:
                _, norm = normalize_ioc("url", request.url)
                probes.append(("url", "url", norm))
            except IOCValidationError:
                pass

        if request.file_hash:
            h_kind = _infer_hash_type(request.file_hash)
            if h_kind:
                try:
                    _, norm = normalize_ioc(h_kind, request.file_hash)
                    probes.append(("file_hash", h_kind, norm))
                except IOCValidationError:
                    pass

        results: list[ThreatCorrelation] = []
        for field_name, ioc_type, norm_val in probes:
            dkey = build_ioc_dedupe_key(ioc_type, norm_val)
            ind = db.scalar(select(ThreatIndicator).where(ThreatIndicator.dedupe_key == dkey))
            if ind is None:
                continue

            node_part = request.node_id if request.node_id is not None else "none"
            raw_corr_dedupe = f"{request.detection_id or 'none'}:{request.telemetry_event_id or 'none'}:{node_part}:{field_name}:{dkey}"
            corr_dedupe = bound_dedupe_key(raw_corr_dedupe, 256)
            existing = db.scalar(select(ThreatCorrelation).where(ThreatCorrelation.dedupe_key == corr_dedupe))
            if existing is not None:
                results.append(existing)
                continue

            source = db.get(ThreatIntelSource, ind.source_id)
            reliability = float(source.reliability_score) if source else 0.5
            eff_status = effective_ioc_status(ind.status, ind.expires_at, now)
            freshness = evaluate_freshness(ind, now=now)
            fresh_weight = {"fresh": 1.0, "aging": 0.8, "stale": 0.5, "expired": 0.15}[freshness]

            if eff_status == "revoked":
                continue

            if eff_status == "expired" or eff_status != "active" or freshness in ("stale", "expired"):
                match_type = "contextual_association"
            elif source and source.provider_type == "mock_external":
                match_type = "simulated_intelligence"
            else:
                match_type = "direct_ioc_match"

            corr_score = round(
                min(
                    1.0,
                    max(
                        0.0,
                        (0.45 * ind.confidence + 0.25 * reliability + 0.30 * request.anomaly_score) * fresh_weight,
                    ),
                ),
                4,
            )

            corr = ThreatCorrelation(
                correlation_uid=f"CORR-{uuid.uuid4().hex[:12].upper()}",
                indicator_id=ind.id,
                detection_id=request.detection_id,
                telemetry_event_id=request.telemetry_event_id,
                node_id=request.node_id,
                match_type=match_type,
                matched_field=field_name,
                matched_value=norm_val,
                correlation_score=corr_score,
                status="new",
                evidence_json={
                    "indicator_uid": ind.indicator_uid,
                    "ioc_type": ioc_type,
                    "effective_ioc_status": eff_status,
                    "freshness": freshness,
                    "indicator_confidence": ind.confidence,
                    "source_name": source.name if source else "unknown",
                    "source_reliability": reliability,
                    "anomaly_score": request.anomaly_score,
                },
                explanation=(
                    f"{match_type}: observable {field_name}='{norm_val}' matched {ind.indicator_uid} "
                    f"(status={eff_status}, freshness={freshness}, score={corr_score:.3f}). "
                    "High anomaly or correlation score alone does not prove compromise."
                ),
                dedupe_key=corr_dedupe,
                created_at=utcnow(),
            )
            try:
                with db.begin_nested():
                    db.add(corr)
                    db.flush()
                    record_phase5_audit(
                        db,
                        actor=actor,
                        action="correlation.match",
                        object_type="ti_correlation",
                        object_id=corr.correlation_uid,
                        details={"match_type": match_type, "field": field_name, "score": corr_score},
                    )
                results.append(corr)
            except IntegrityError:
                existing_after = db.scalar(select(ThreatCorrelation).where(ThreatCorrelation.dedupe_key == corr_dedupe))
                if existing_after is None:
                    raise
                results.append(existing_after)

        if not results:
            no_match_key = bound_dedupe_key(
                f"{request.detection_id or 'none'}:{request.telemetry_event_id or 'none'}:{request.node_id if request.node_id is not None else 'none'}:no_match",
                256,
            )
            existing_nm = db.scalar(select(ThreatCorrelation).where(ThreatCorrelation.dedupe_key == no_match_key))
            if existing_nm is not None:
                return [existing_nm]
            nm = ThreatCorrelation(
                correlation_uid=f"CORR-{uuid.uuid4().hex[:12].upper()}",
                indicator_id=None,
                detection_id=request.detection_id,
                telemetry_event_id=request.telemetry_event_id,
                node_id=request.node_id,
                match_type="no_match",
                matched_field=None,
                matched_value=None,
                correlation_score=0.0,
                status="dismissed",
                evidence_json={"anomaly_score": request.anomaly_score, "checked_fields": [p[0] for p in probes]},
                explanation="No normalized observable indicator matched any active or contextual IOC.",
                dedupe_key=no_match_key,
                created_at=utcnow(),
            )
            try:
                with db.begin_nested():
                    db.add(nm)
                    db.flush()
                    record_phase5_audit(
                        db,
                        actor=actor,
                        action="correlation.no_match",
                        object_type="ti_correlation",
                        object_id=nm.correlation_uid,
                        details={"checked_fields": [p[0] for p in probes]},
                    )
                return [nm]
            except IntegrityError:
                existing_nm_after = db.scalar(select(ThreatCorrelation).where(ThreatCorrelation.dedupe_key == no_match_key))
                if existing_nm_after is None:
                    raise
                return [existing_nm_after]

        return results

    def list_correlations(
        self,
        db: Session,
        *,
        match_type: str | None = None,
        page: int = 1,
        page_size: int = 50,
    ) -> tuple[list[ThreatCorrelation], int]:
        query = select(ThreatCorrelation)
        if match_type:
            query = query.where(ThreatCorrelation.match_type == match_type)
        total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
        rows = list(
            db.scalars(
                query.order_by(ThreatCorrelation.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
        )
        return rows, int(total)
