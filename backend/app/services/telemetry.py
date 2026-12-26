"""Synthetic telemetry generation and ML evaluation integration."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any, Optional

import numpy as np
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.ml.classify import classify_detection
from app.ml.dataset import SCENARIO_TO_CATEGORY, generate_event_features
from app.ml.detector import get_detector
from app.ml.features import build_feature_dict
from app.models.sentinel import (
    AuditLog,
    NetworkConnection,
    NetworkNode,
    SecurityIncident,
    TelemetryDataset,
    TelemetryEvent,
    ThreatDetection,
    utcnow,
)
from app.services.detection import emit_batch, persist_detection_and_incident
from app.services.seed import PROTOCOLS, uid
from app.telemetry_engine.anomalies import AnomalyConfig, AnomalyGenerator
from app.telemetry_engine.campaigns import CampaignConfig, CampaignGenerator, GeneratedCampaignEvent
from app.telemetry_engine.datasets import DatasetConfig, export_dataset, generate_dataset
from app.telemetry_engine.normal import NormalTrafficGenerator, TopologyTrafficIndex
from app.telemetry_engine.validation import PROTOCOL_PORT_MAP

SCENARIOS = {
    "normal",
    "credential_storm",
    "exfiltration_surge",
    "resource_hijack",
    "network_flood",
    "packet_loss_anomaly",
}


def generate_telemetry_batch(
    db: Session,
    count: int = 10,
    scenario: str = "normal",
    target_node_code: str | None = None,
    seed: int | None = None,
    simulation_session=None,
) -> dict[str, Any]:
    if scenario not in SCENARIOS:
        raise ValueError(f"Unsupported scenario: {scenario}")
    rng = np.random.default_rng(seed if seed is not None else 42)
    nodes = db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all()
    if not nodes:
        raise ValueError("Network has not been seeded")

    target = next((n for n in nodes if n.code == target_node_code), None) if target_node_code else None
    if target_node_code and target is None:
        raise ValueError(f"Unknown node code: {target_node_code}")

    detector = get_detector()
    detections_created = 0
    incidents_created_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    emitted: list[dict[str, Any]] = []
    pending_events: list[tuple[str, dict[str, Any], str | None]] = []

    try:
        if scenario == "normal":
            index = TopologyTrafficIndex.from_db(db)
            source_id = target.id if target else None
            if source_id is not None and not index.outgoing_edges.get(source_id):
                source_id = None
            norm_gen = NormalTrafficGenerator(index, seed=seed if seed is not None else 42)
            norm_events = list(norm_gen.iter_events(count=count, source_node_id=source_id))
            if not norm_events and source_id is not None:
                norm_events = list(norm_gen.iter_events(count=count, source_node_id=None))
            if not norm_events:
                raise ValueError("No eligible topology routes available for normal telemetry generation")

            nodes_by_id = index.nodes_by_id
            for nev in norm_events:
                source = nodes_by_id[nev.source_node_id]
                event = TelemetryEvent(
                    event_uid=uid("EVT"),
                    timestamp=nev.timestamp,
                    source_node_id=nev.source_node_id,
                    destination_node_id=nev.destination_node_id,
                    protocol=nev.protocol,
                    destination_port=nev.destination_port,
                    scenario_tag="normal",
                    synthetic_label="normal",
                    is_policy_violation=False,
                    duration_ms=nev.duration_ms,
                    **nev.features,
                )
                db.add(event)
                db.flush()

                result = detector.evaluate(build_feature_dict(event))
                classification = classify_detection(result, source.criticality, "normal")
                outcome = persist_detection_and_incident(
                    db,
                    event=event,
                    source=source,
                    detector_result=result,
                    classification=classification,
                    session=simulation_session,
                    commit=False,
                    pending_events=pending_events,
                )
                if outcome["detection"]:
                    detections_created += 1
                emitted.append(
                    {
                        "event_uid": event.event_uid,
                        "node_code": source.code,
                        "scenario": "normal",
                        "anomaly_score": result.anomaly_score,
                        "is_anomaly": result.is_anomaly,
                        "severity": classification.severity,
                        "detection_uid": outcome["detection"].detection_uid if outcome["detection"] else None,
                    }
                )
        else:
            for i in range(count):
                source = target if target else nodes[int(rng.integers(0, len(nodes)))]
                destination = nodes[int(rng.integers(0, len(nodes)))]
                features = generate_event_features(scenario, source.node_type, rng)
                proto = PROTOCOLS[int(rng.integers(0, len(PROTOCOLS)))]
                ports = sorted(PROTOCOL_PORT_MAP.get(proto, frozenset({443})))
                port = ports[int(rng.integers(0, len(ports)))]
                event = TelemetryEvent(
                    event_uid=uid("EVT"),
                    timestamp=utcnow() + timedelta(milliseconds=i),
                    source_node_id=source.id,
                    destination_node_id=destination.id,
                    protocol=proto,
                    destination_port=port,
                    scenario_tag=scenario,
                    synthetic_label="anomalous",
                    ground_truth_category=SCENARIO_TO_CATEGORY.get(scenario),
                    is_policy_violation=False,
                    duration_ms=round(float(rng.uniform(40, 350)), 2),
                    **features,
                )
                db.add(event)
                db.flush()

                result = detector.evaluate(build_feature_dict(event))
                classification = classify_detection(result, source.criticality, scenario)
                outcome = persist_detection_and_incident(
                    db,
                    event=event,
                    source=source,
                    detector_result=result,
                    classification=classification,
                    session=simulation_session,
                    commit=False,
                    pending_events=pending_events,
                )
                if outcome["detection"]:
                    detections_created += 1
                emitted.append(
                    {
                        "event_uid": event.event_uid,
                        "node_code": source.code,
                        "scenario": scenario,
                        "anomaly_score": result.anomaly_score,
                        "is_anomaly": result.is_anomaly,
                        "severity": classification.severity,
                        "detection_uid": outcome["detection"].detection_uid if outcome["detection"] else None,
                    }
                )

        db.commit()
    except Exception:
        db.rollback()
        pending_events.clear()
        raise

    emit_batch(pending_events)
    incidents_created = max(0, (db.scalar(select(func.count(SecurityIncident.id))) or 0) - incidents_created_before)
    return {
        "generated": count,
        "scenario": scenario,
        "target_node_code": target.code if target else None,
        "detections_created": detections_created,
        "incidents_created": incidents_created,
        "model_version": detector.metadata()["model_version"],
        "events": emitted,
    }


def telemetry_stats(db: Session) -> dict[str, Any]:
    total = db.scalar(select(func.count(TelemetryEvent.id))) or 0
    anomalous = db.scalar(select(func.count(TelemetryEvent.id)).where(TelemetryEvent.synthetic_label == "anomalous")) or 0
    detections = db.scalar(select(func.count(ThreatDetection.id))) or 0
    return {
        "total_events": total,
        "normal_events": total - anomalous,
        "anomalous_scenario_events": anomalous,
        "ml_detections": detections,
        "synthetic_only": True,
    }


def prune_old_records(db: Session, batch_size: int | None = None, commit: bool = True) -> dict[str, int]:
    """Bounded, evidence-preserving retention cleanup for telemetry, detections, and audit logs.

    When commit=True (default), this function owns the transaction and commits or rolls back.
    When commit=False, the caller owns the transaction; this function will neither commit nor
    roll back unrelated caller work.
    """
    limit = min(500, max(1, batch_size if batch_size is not None else settings.retention_batch_size))
    deleted_detections = 0
    deleted_telemetry = 0
    deleted_audit_logs = 0

    try:
        # 1. Prune oldest unlinked ThreatDetection rows (never those referenced by SecurityIncident).
        total_det = db.scalar(select(func.count(ThreatDetection.id))) or 0
        if total_det > settings.max_detections:
            det_batch = min(limit, total_det - settings.max_detections)
            protected_det_ids = select(SecurityIncident.detection_id)
            eligible_det_ids = (
                select(ThreatDetection.id)
                .where(ThreatDetection.id.not_in(protected_det_ids))
                .order_by(ThreatDetection.detected_at.asc(), ThreatDetection.id.asc())
                .limit(det_batch)
            )
            res = db.execute(delete(ThreatDetection).where(ThreatDetection.id.in_(eligible_det_ids)))
            deleted_detections = int(res.rowcount or 0)

        # 2. Prune oldest TelemetryEvent rows not referenced by any remaining ThreatDetection.
        total_tel = db.scalar(select(func.count(TelemetryEvent.id))) or 0
        if total_tel > settings.max_telemetry_events:
            tel_batch = min(limit, total_tel - settings.max_telemetry_events)
            protected_tel_ids = select(ThreatDetection.telemetry_event_id)
            eligible_tel_ids = (
                select(TelemetryEvent.id)
                .where(TelemetryEvent.id.not_in(protected_tel_ids))
                .order_by(TelemetryEvent.timestamp.asc(), TelemetryEvent.id.asc())
                .limit(tel_batch)
            )
            res = db.execute(delete(TelemetryEvent).where(TelemetryEvent.id.in_(eligible_tel_ids)))
            deleted_telemetry = int(res.rowcount or 0)

        # 3. Independently prune oldest AuditLog rows.
        total_audit = db.scalar(select(func.count(AuditLog.id))) or 0
        if total_audit > settings.max_audit_logs:
            audit_batch = min(limit, total_audit - settings.max_audit_logs)
            eligible_audit_ids = (
                select(AuditLog.id)
                .order_by(AuditLog.timestamp.asc(), AuditLog.id.asc())
                .limit(audit_batch)
            )
            res = db.execute(delete(AuditLog).where(AuditLog.id.in_(eligible_audit_ids)))
            deleted_audit_logs = int(res.rowcount or 0)

        if commit:
            db.commit()
    except Exception:
        if commit:
            db.rollback()
        raise

    return {
        "deleted_detections": deleted_detections,
        "deleted_telemetry": deleted_telemetry,
        "deleted_audit_logs": deleted_audit_logs,
    }


def generate_phase3_anomaly_batch(
    db: Session,
    config: AnomalyConfig,
    simulation_session=None,
) -> dict[str, Any]:
    """Generate and persist Stage 3.3 anomalies, evaluate via ML detector, and emit post-commit."""
    index = TopologyTrafficIndex.from_db(db)
    connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
    gen = AnomalyGenerator(index, connections=connections)
    anomaly_events = list(gen.iter_anomalies(config))

    detector = get_detector()
    detections_created = 0
    incidents_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    pending_events: list[tuple[str, dict[str, Any], str | None]] = []
    emitted: list[dict[str, Any]] = []

    try:
        for aev in anomaly_events:
            source = index.nodes_by_id[aev.source_node_id]
            event = TelemetryEvent(
                event_uid=uid("EVT"),
                timestamp=aev.timestamp,
                source_node_id=aev.source_node_id,
                destination_node_id=aev.destination_node_id,
                protocol=aev.protocol,
                destination_port=aev.destination_port,
                scenario_tag=aev.scenario_tag,
                synthetic_label=aev.synthetic_label,
                ground_truth_category=aev.ground_truth_category,
                is_policy_violation=aev.is_policy_violation,
                dataset_uid=aev.dataset_uid,
                duration_ms=aev.duration_ms,
                **aev.features,
            )
            db.add(event)
            db.flush()

            result = detector.evaluate(build_feature_dict(event))
            classification = classify_detection(result, source.criticality, aev.scenario_tag)
            outcome = persist_detection_and_incident(
                db,
                event=event,
                source=source,
                detector_result=result,
                classification=classification,
                session=simulation_session,
                commit=False,
                pending_events=pending_events,
            )
            if outcome["detection"]:
                detections_created += 1
            emitted.append(
                {
                    "event_uid": event.event_uid,
                    "node_code": source.code,
                    "anomaly_category": aev.anomaly_category,
                    "anomaly_score": result.anomaly_score,
                    "is_anomaly": result.is_anomaly,
                    "severity": classification.severity,
                }
            )
        db.commit()
    except Exception:
        db.rollback()
        pending_events.clear()
        raise

    emit_batch(pending_events)
    incidents_created = max(0, (db.scalar(select(func.count(SecurityIncident.id))) or 0) - incidents_before)
    return {
        "generated": len(emitted),
        "detections_created": detections_created,
        "incidents_created": incidents_created,
        "events": emitted,
    }


def generate_phase3_campaign(
    db: Session,
    config: CampaignConfig,
    simulation_session=None,
) -> dict[str, Any]:
    """Execute a Stage 3.4 stateful campaign, persist events, evaluate ML, and emit post-commit."""
    index = TopologyTrafficIndex.from_db(db)
    connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
    gen = CampaignGenerator(index, connections=connections)
    campaign = gen.generate_campaign(config)

    detector = get_detector()
    detections_created = 0
    incidents_before = db.scalar(select(func.count(SecurityIncident.id))) or 0
    pending_events: list[tuple[str, dict[str, Any], str | None]] = []

    try:
        for cev in campaign.events:
            source = index.nodes_by_id[cev.source_node_id]
            event = TelemetryEvent(
                event_uid=uid("EVT"),
                timestamp=cev.timestamp,
                source_node_id=cev.source_node_id,
                destination_node_id=cev.destination_node_id,
                protocol=cev.protocol,
                destination_port=cev.destination_port,
                scenario_tag=cev.scenario_tag,
                synthetic_label=cev.synthetic_label,
                campaign_uid=cev.campaign_uid,
                campaign_stage=cev.campaign_stage,
                ground_truth_category=cev.ground_truth_category,
                is_policy_violation=cev.is_policy_violation,
                dataset_uid=cev.dataset_uid,
                duration_ms=cev.duration_ms,
                **cev.features,
            )
            db.add(event)
            db.flush()

            result = detector.evaluate(build_feature_dict(event))
            classification = classify_detection(result, source.criticality, cev.scenario_tag)
            outcome = persist_detection_and_incident(
                db,
                event=event,
                source=source,
                detector_result=result,
                classification=classification,
                session=simulation_session,
                commit=False,
                pending_events=pending_events,
            )
            if outcome["detection"]:
                detections_created += 1
        db.commit()
    except Exception:
        db.rollback()
        pending_events.clear()
        raise

    emit_batch(pending_events)
    incidents_created = max(0, (db.scalar(select(func.count(SecurityIncident.id))) or 0) - incidents_before)
    return {
        "campaign_uid": campaign.campaign_uid,
        "scenario_id": campaign.scenario_id,
        "state": campaign.state.value,
        "completed_stages": campaign.completed_stages,
        "failure_reason": campaign.failure_reason,
        "events_generated": len(campaign.events),
        "detections_created": detections_created,
        "incidents_created": incidents_created,
    }


def persist_campaign_events_slice(
    db: Session,
    events: list[GeneratedCampaignEvent],
    *,
    start_offset: int = 0,
    simulation_session=None,
) -> dict[str, Any]:
    """Persist a bounded slice of pre-generated campaign events atomically and idempotently."""
    if not events:
        return {"persisted": 0, "detections_created": 0}

    candidate_uids = [f"{cev.campaign_uid}-{start_offset + idx:04d}" for idx, cev in enumerate(events)]
    existing_uids = set(
        db.scalars(select(TelemetryEvent.event_uid).where(TelemetryEvent.event_uid.in_(candidate_uids))).all()
    )

    node_ids = {cev.source_node_id for cev in events}
    nodes_by_id = {
        n.id: n for n in db.scalars(select(NetworkNode).where(NetworkNode.id.in_(node_ids))).all()
    }

    detector = get_detector()
    detections_created = 0
    persisted_count = 0
    pending_events: list[tuple[str, dict[str, Any], str | None]] = []

    try:
        for idx, cev in enumerate(events):
            ev_uid = candidate_uids[idx]
            if ev_uid in existing_uids:
                continue
            source = nodes_by_id[cev.source_node_id]
            event = TelemetryEvent(
                event_uid=ev_uid,
                timestamp=cev.timestamp,
                source_node_id=cev.source_node_id,
                destination_node_id=cev.destination_node_id,
                protocol=cev.protocol,
                destination_port=cev.destination_port,
                scenario_tag=cev.scenario_tag,
                synthetic_label=cev.synthetic_label,
                campaign_uid=cev.campaign_uid,
                campaign_stage=cev.campaign_stage,
                ground_truth_category=cev.ground_truth_category,
                is_policy_violation=cev.is_policy_violation,
                dataset_uid=cev.dataset_uid,
                duration_ms=cev.duration_ms,
                **cev.features,
            )
            db.add(event)
            db.flush()

            result = detector.evaluate(build_feature_dict(event))
            classification = classify_detection(result, source.criticality, cev.scenario_tag)
            outcome = persist_detection_and_incident(
                db,
                event=event,
                source=source,
                detector_result=result,
                classification=classification,
                session=simulation_session,
                commit=False,
                pending_events=pending_events,
            )
            if outcome["detection"]:
                detections_created += 1
            persisted_count += 1
        db.commit()
    except Exception:
        db.rollback()
        pending_events.clear()
        raise

    emit_batch(pending_events)
    return {"persisted": persisted_count, "detections_created": detections_created}


def generate_and_persist_dataset(
    db: Session,
    config: DatasetConfig,
    *,
    export_dir: Optional[Path] = None,
    export_format: Optional[str] = None,
) -> dict[str, Any]:
    """Generate a Stage 3.5 dataset, persist TelemetryDataset + events atomically, and optionally export."""
    resolved_uid = config.resolved_uid()
    existing = db.scalar(select(TelemetryDataset).where(TelemetryDataset.dataset_uid == resolved_uid))
    if existing is not None:
        raise ValueError(f"Dataset with dataset_uid '{resolved_uid}' already exists")

    index = TopologyTrafficIndex.from_db(db)
    connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
    dataset = generate_dataset(index, config, connections=connections)

    export_info: Optional[dict[str, Any]] = None
    manifest = dataset.manifest
    if export_dir is not None and export_format is not None:
        out_path = Path(export_dir) / f"{manifest.dataset_uid}.{export_format.lower()}"
        exp = export_dataset(dataset, out_path, export_format=export_format)
        manifest = exp.manifest
        export_info = {"path": str(exp.path), "format": exp.export_format, "sha256": exp.sha256}

    try:
        db.add(manifest.to_orm_model())
        db.flush()
        orm_events = [
            TelemetryEvent(
                event_uid=rec.observable.event_uid,
                timestamp=rec.observable.timestamp,
                source_node_id=rec.observable.source_node_id,
                destination_node_id=rec.observable.destination_node_id,
                protocol=rec.observable.protocol,
                destination_port=rec.observable.destination_port,
                duration_ms=rec.observable.duration_ms,
                scenario_tag=rec.ground_truth.scenario_tag,
                synthetic_label=rec.ground_truth.synthetic_label,
                campaign_uid=rec.ground_truth.campaign_uid,
                campaign_stage=rec.ground_truth.campaign_stage,
                ground_truth_category=rec.ground_truth.ground_truth_category,
                is_policy_violation=rec.ground_truth.is_policy_violation,
                dataset_uid=manifest.dataset_uid,
                **rec.observable.features,
            )
            for rec in dataset.records
        ]
        db.add_all(orm_events)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {
        "dataset_uid": manifest.dataset_uid,
        "name": manifest.name,
        "seed": manifest.seed,
        "normal_event_count": manifest.normal_event_count,
        "anomaly_event_count": manifest.anomaly_event_count,
        "campaign_count": manifest.campaign_count,
        "total_event_count": manifest.total_event_count,
        "label_distribution": manifest.label_distribution,
        "export": export_info,
    }
