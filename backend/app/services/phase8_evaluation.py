"""Phase 8 reproducible scenario runner, post-inference evaluator, and research benchmark."""

from __future__ import annotations

import math
import statistics
import time
from dataclasses import dataclass
from typing import Any, Sequence

from sklearn.metrics import average_precision_score, roc_auc_score
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.sentinel import TelemetryEvent
from app.services.phase8_integration.orchestrator import CampaignIntegrationService
from app.services.phase8_integration.schemas import IntegrationRecordOut
from app.services.telemetry import generate_phase3_campaign, generate_telemetry_batch
from app.telemetry_engine.campaigns import CampaignConfig
from app.telemetry_engine.validation import assert_no_ground_truth_leakage


@dataclass(frozen=True)
class ScenarioDefinition:
    scenario_id: str
    description: str
    kind: str  # "normal" | "campaign"
    campaign_or_scenario: str
    seed: int
    max_events: int
    expect_anomalies: bool


DEFAULT_SCENARIO_CATALOG: tuple[ScenarioDefinition, ...] = (
    ScenarioDefinition(
        scenario_id="S1-normal",
        description="Normal enterprise background traffic",
        kind="normal",
        campaign_or_scenario="normal",
        seed=8101,
        max_events=8,
        expect_anomalies=False,
    ),
    ScenarioDefinition(
        scenario_id="S2-credential-campaign",
        description="Multi-stage credential compromise campaign",
        kind="campaign",
        campaign_or_scenario="credential_campaign",
        seed=8102,
        max_events=8,
        expect_anomalies=True,
    ),
    ScenarioDefinition(
        scenario_id="S3-exfiltration-campaign",
        description="Multi-stage data exfiltration campaign",
        kind="campaign",
        campaign_or_scenario="data_exfiltration_campaign",
        seed=8103,
        max_events=8,
        expect_anomalies=True,
    ),
    ScenarioDefinition(
        scenario_id="S4-lateral-movement",
        description="Multi-stage lateral movement across topology",
        kind="campaign",
        campaign_or_scenario="lateral_movement_campaign",
        seed=8104,
        max_events=8,
        expect_anomalies=True,
    ),
)


def percentile(values: Sequence[float], pct: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return float(ordered[0])
    rank = (pct / 100.0) * (len(ordered) - 1)
    lo = int(math.floor(rank))
    hi = min(len(ordered) - 1, lo + 1)
    frac = rank - lo
    return float(ordered[lo] + frac * (ordered[hi] - ordered[lo]))


def summarize_latencies(latencies_ms: Sequence[float]) -> dict[str, Any]:
    if not latencies_ms:
        return {
            "count": 0,
            "min_ms": None,
            "p50_ms": None,
            "p95_ms": None,
            "p99_ms": None,
            "max_ms": None,
            "mean_ms": None,
            "stdev_ms": None,
        }
    return {
        "count": len(latencies_ms),
        "min_ms": round(min(latencies_ms), 3),
        "p50_ms": round(percentile(latencies_ms, 50.0) or 0.0, 3),
        "p95_ms": round(percentile(latencies_ms, 95.0) or 0.0, 3),
        "p99_ms": round(percentile(latencies_ms, 99.0) or 0.0, 3) if len(latencies_ms) >= 30 else None,
        "max_ms": round(max(latencies_ms), 3),
        "mean_ms": round(statistics.mean(latencies_ms), 3),
        "stdev_ms": round(statistics.stdev(latencies_ms), 3) if len(latencies_ms) >= 2 else 0.0,
    }


def compute_post_inference_metrics(
    db: Session,
    records: Sequence[IntegrationRecordOut],
) -> dict[str, Any]:
    """Evaluate Phase 8 integration records strictly AFTER inference using stored labels."""
    tp = fp = tn = fn = 0
    y_true: list[int] = []
    y_score: list[float] = []
    latencies: list[float] = []

    for rec in records:
        if rec.duration_ms is not None:
            latencies.append(float(rec.duration_ms))
        if rec.status not in ("COMPLETED", "DUPLICATE") or rec.ml_is_anomaly is None or rec.ml_anomaly_score is None:
            continue
        ev = db.get(TelemetryEvent, rec.telemetry_event_id)
        if ev is None:
            continue
        is_pos = 1 if ev.synthetic_label != "normal" else 0
        pred_pos = bool(rec.ml_is_anomaly)
        y_true.append(is_pos)
        y_score.append(float(rec.ml_anomaly_score))
        if is_pos == 1 and pred_pos:
            tp += 1
        elif is_pos == 0 and pred_pos:
            fp += 1
        elif is_pos == 0 and not pred_pos:
            tn += 1
        else:
            fn += 1

    precision = (tp / (tp + fp)) if (tp + fp) > 0 else None
    recall = (tp / (tp + fn)) if (tp + fn) > 0 else None
    f1 = (2 * precision * recall / (precision + recall)) if (precision and recall and (precision + recall) > 0) else None
    fpr = (fp / (fp + tn)) if (fp + tn) > 0 else None

    roc_auc = float(roc_auc_score(y_true, y_score)) if len(set(y_true)) == 2 else None
    pr_auc = float(average_precision_score(y_true, y_score)) if len(set(y_true)) == 2 else None

    return {
        "sample_count": len(y_true),
        "positive_count": sum(y_true),
        "negative_count": len(y_true) - sum(y_true),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "precision": round(precision, 4) if precision is not None else None,
        "recall": round(recall, 4) if recall is not None else None,
        "f1": round(f1, 4) if f1 is not None else None,
        "fpr": round(fpr, 4) if fpr is not None else None,
        "roc_auc": round(roc_auc, 4) if roc_auc is not None else None,
        "pr_auc": round(pr_auc, 4) if pr_auc is not None else None,
        "latency": summarize_latencies(latencies),
    }


class Phase8ScenarioRunner:
    """Deterministic scenario runner exercising Phase 3 -> Phase 8 -> Phase 5 integration."""

    def __init__(self, orchestrator: CampaignIntegrationService | None = None) -> None:
        self.orchestrator = orchestrator or CampaignIntegrationService()

    def run_scenario(
        self,
        db: Session,
        defn: ScenarioDefinition,
        *,
        processing_scope: str = "phase8-eval",
        overrides: dict[str, str | None] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        if defn.kind == "normal":
            batch = generate_telemetry_batch(
                db,
                count=defn.max_events,
                scenario="normal",
                seed=defn.seed,
            )
            event_uids = [e["event_uid"] for e in batch["events"]]
            events = list(
                db.scalars(
                    select(TelemetryEvent)
                    .where(TelemetryEvent.event_uid.in_(event_uids))
                    .order_by(TelemetryEvent.id.asc())
                ).all()
            )
            records = [
                self.orchestrator.process_event(
                    db,
                    ev.id,
                    processing_scope=f"{processing_scope}:{defn.scenario_id}",
                    overrides=overrides,
                    actor="phase8-runner",
                )
                for ev in events
            ]
            campaign_uid = None
        else:
            camp = generate_phase3_campaign(
                db,
                CampaignConfig(
                    scenario_id=defn.campaign_or_scenario,
                    seed=defn.seed,
                    max_events=defn.max_events,
                ),
            )
            campaign_uid = camp["campaign_uid"]
            out = self.orchestrator.process_campaign(
                db,
                campaign_uid,
                processing_scope=f"{processing_scope}:{defn.scenario_id}",
                limit=defn.max_events,
                overrides=overrides,
                actor="phase8-runner",
            )
            records = out.records

        # Verify zero ground-truth leakage across all mapped features for processed events.
        for rec in records:
            ev = db.get(TelemetryEvent, rec.telemetry_event_id)
            if ev is not None:
                feats = self.orchestrator.mapper.build_inference_features(ev)
                assert_no_ground_truth_leakage(feats)

        total_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        metrics = compute_post_inference_metrics(db, records)
        return {
            "scenario_id": defn.scenario_id,
            "description": defn.description,
            "seed": defn.seed,
            "campaign_uid": campaign_uid,
            "total_duration_ms": total_ms,
            "records_count": len(records),
            "completed_count": sum(1 for r in records if r.status == "COMPLETED"),
            "anomalies_flagged": sum(1 for r in records if r.ml_is_anomaly),
            "incidents_created": sorted({uid for r in records for uid in r.incident_uids}),
            "metrics": metrics,
            "records": records,
        }
