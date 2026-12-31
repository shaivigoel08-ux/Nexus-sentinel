"""Stage 5.2: IOC enrichment, freshness evaluation, confidence normalization & history."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.threat_intelligence.ioc_utils import effective_ioc_status, normalize_utc
from app.threat_intelligence.models import (
    IOCEnrichmentRecord,
    ThreatIndicator,
    ThreatIntelSource,
    utcnow,
)
from app.threat_intelligence.repositories import record_phase5_audit


def evaluate_freshness(
    indicator: ThreatIndicator,
    *,
    now: datetime | None = None,
) -> str:
    """Evaluate indicator freshness without fabricating external state."""
    ref = normalize_utc(now) or datetime.now(timezone.utc)
    eff_status = effective_ioc_status(indicator.status, indicator.expires_at, ref)
    if eff_status == "expired":
        return "expired"
    last_seen = normalize_utc(indicator.last_seen) or ref
    age = ref - last_seen
    if age <= timedelta(days=7):
        return "fresh"
    if age <= timedelta(days=30):
        return "aging"
    return "stale"


class LocalMockEnrichmentAdapter:
    """Deterministic local/mock enrichment adapter (external providers disabled by default)."""

    adapter_name = "local-deterministic-mock-enrichment"

    def __init__(self, *, external_enabled: bool = False) -> None:
        self.external_enabled = external_enabled

    def enrich(
        self,
        indicator: ThreatIndicator,
        source: ThreatIntelSource | None,
        related_indicators: list[ThreatIndicator],
        *,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        freshness = evaluate_freshness(indicator, now=now)
        reliability = float(source.reliability_score) if source else 0.5
        freshness_factor = {"fresh": 1.0, "aging": 0.85, "stale": 0.6, "expired": 0.2}[freshness]
        norm_conf = round(min(1.0, max(0.0, (0.65 * indicator.confidence + 0.35 * reliability) * freshness_factor)), 4)

        # Extract only explicitly tagged actor/campaign context; never invent actors/campaigns.
        actors = sorted({t.split(":", 1)[1] for t in (indicator.tags_json or []) if t.startswith("actor:")})
        campaigns = sorted({t.split(":", 1)[1] for t in (indicator.tags_json or []) if t.startswith("campaign:")})
        related = [
            {
                "indicator_uid": rel.indicator_uid,
                "ioc_type": rel.ioc_type,
                "normalized_value": rel.normalized_value,
                "shared_tags": sorted(set(indicator.tags_json or []) & set(rel.tags_json or [])),
            }
            for rel in related_indicators[:10]
        ]

        external_note = (
            "External enrichment provider disabled by default; deterministic local/mock context used."
            if not self.external_enabled
            else "External enrichment provider unavailable; fell back gracefully to deterministic local/mock context."
        )
        return {
            "adapter_name": self.adapter_name,
            "is_simulated": True,
            "normalized_confidence": norm_conf,
            "freshness_status": freshness,
            "related_iocs": related,
            "threat_actors": actors,
            "campaigns": campaigns,
            "summary": (
                f"Local enrichment for {indicator.ioc_type}:{indicator.normalized_value} "
                f"(status={effective_ioc_status(indicator.status, indicator.expires_at, now)}, "
                f"freshness={freshness}, normalized_confidence={norm_conf:.2f}). {external_note}"
            ),
            "raw_context": {
                "source_name": source.name if source else "unknown",
                "source_reliability": reliability,
                "external_provider_used": False,
                "simulated_enrichment": True,
            },
        }


class IOCEnrichmentService:
    """Service managing IOC enrichment, related indicators, and enrichment history."""

    def __init__(self, adapter: LocalMockEnrichmentAdapter | None = None) -> None:
        self.adapter = adapter or LocalMockEnrichmentAdapter(external_enabled=False)

    def enrich_indicator(
        self,
        db: Session,
        indicator_uid: str,
        *,
        actor: str = "analyst",
        now: datetime | None = None,
    ) -> IOCEnrichmentRecord:
        ind = db.scalar(select(ThreatIndicator).where(ThreatIndicator.indicator_uid == indicator_uid))
        if ind is None:
            raise LookupError(f"Indicator '{indicator_uid}' not found.")

        source = db.get(ThreatIntelSource, ind.source_id)
        candidates = list(
            db.scalars(
                select(ThreatIndicator)
                .where(ThreatIndicator.id != ind.id)
                .order_by(ThreatIndicator.last_seen.desc())
                .limit(50)
            ).all()
        )
        ind_tags = set(ind.tags_json or [])
        related = [c for c in candidates if ind_tags and (ind_tags & set(c.tags_json or []))]

        data = self.adapter.enrich(ind, source, related, now=now)
        rec = IOCEnrichmentRecord(
            enrichment_uid=f"ENR-{uuid.uuid4().hex[:12].upper()}",
            indicator_id=ind.id,
            adapter_name=data["adapter_name"],
            is_simulated=data["is_simulated"],
            normalized_confidence=data["normalized_confidence"],
            freshness_status=data["freshness_status"],
            related_iocs_json=data["related_iocs"],
            threat_actors_json=data["threat_actors"],
            campaigns_json=data["campaigns"],
            summary=data["summary"],
            raw_context_json=data["raw_context"],
            enriched_at=normalize_utc(now) or utcnow(),
        )
        db.add(rec)
        db.flush()
        record_phase5_audit(
            db,
            actor=actor,
            action="ioc.enrich",
            object_type="ti_enrichment",
            object_id=rec.enrichment_uid,
            details={"indicator_uid": ind.indicator_uid, "freshness": rec.freshness_status, "simulated": rec.is_simulated},
        )
        return rec

    def get_enrichment_history(self, db: Session, indicator_uid: str, *, limit: int = 20) -> list[IOCEnrichmentRecord]:
        ind = db.scalar(select(ThreatIndicator).where(ThreatIndicator.indicator_uid == indicator_uid))
        if ind is None:
            raise LookupError(f"Indicator '{indicator_uid}' not found.")
        return list(
            db.scalars(
                select(IOCEnrichmentRecord)
                .where(IOCEnrichmentRecord.indicator_id == ind.id)
                .order_by(IOCEnrichmentRecord.enriched_at.desc())
                .limit(limit)
            ).all()
        )
