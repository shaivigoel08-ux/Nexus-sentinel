"""Unified dataset generation, manifest versioning, splitting, and chunked export (Stage 3.5)."""

from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import os
import tempfile
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence

from app.ml.features import FEATURE_NAMES
from app.models.sentinel import NetworkConnection, TelemetryDataset
from app.telemetry_engine.anomalies import (
    ANOMALY_CATEGORIES,
    AnomalyConfig,
    AnomalyGenerator,
)
from app.telemetry_engine.campaigns import (
    CampaignConfig,
    CampaignGenerator,
)
from app.telemetry_engine.ground_truth import (
    DatasetRecord,
    extract_ground_truth_dict,
    extract_observable_dict,
    from_anomaly_event,
    from_campaign_event,
    from_normal_event,
    verify_no_ml_leakage,
)
from app.telemetry_engine.normal import NormalTrafficGenerator, TopologyTrafficIndex
from app.telemetry_engine.temporal import TemporalConfig, ensure_utc

MAX_DATASET_EVENTS = 2000
DEFAULT_EXPORT_CHUNK_SIZE = 250

EXPORT_FIELD_ORDER: tuple[str, ...] = (
    "event_uid",
    "timestamp",
    "source_node_id",
    "source_code",
    "destination_node_id",
    "destination_code",
    "protocol",
    "destination_port",
    "duration_ms",
    *FEATURE_NAMES,
    "synthetic_label",
    "ground_truth_category",
    "scenario_tag",
    "anomaly_category",
    "ground_truth_severity",
    "campaign_uid",
    "campaign_stage",
    "is_policy_violation",
    "attempted_only",
    "dataset_uid",
)


class DatasetValidationError(ValueError):
    """Raised when dataset configuration, composition, or manifest validation fails."""


class DatasetExportError(RuntimeError):
    """Raised when dataset export or checksum verification fails."""


@dataclass(frozen=True)
class DatasetConfig:
    """Configuration for unified reproducible dataset generation."""

    name: str = "nexus-sentinel-dataset"
    dataset_uid: Optional[str] = None
    seed: int = 42
    start_utc: Optional[datetime] = None
    end_utc: Optional[datetime] = None
    normal_count: int = 50
    anomaly_counts: Optional[dict[str, int]] = None
    campaign_configs: tuple[CampaignConfig, ...] = ()
    target_node_ids: Optional[tuple[int, ...]] = None
    intensity: float = 1.8
    generator_version: str = "3.0.0"
    schema_version: str = "3.1.0"

    def resolved_uid(self) -> str:
        if self.dataset_uid:
            return self.dataset_uid
        digest = hashlib.sha256(f"{self.name}:{self.seed}:{self.generator_version}".encode("utf-8")).hexdigest()[:8]
        return f"DS-{self.seed:06d}-{digest.upper()}"

    def validate(self) -> "DatasetConfig":
        if not self.name.strip():
            raise DatasetValidationError("Dataset name must be non-empty")
        if self.seed < 0:
            raise DatasetValidationError(f"seed must be >= 0, got {self.seed}")
        if self.normal_count < 0:
            raise DatasetValidationError(f"normal_count must be >= 0, got {self.normal_count}")
        if not (0.5 <= self.intensity <= 5.0):
            raise DatasetValidationError(f"intensity must be in [0.5, 5.0], got {self.intensity}")
        if self.anomaly_counts is not None:
            for cat, cnt in self.anomaly_counts.items():
                if cat not in ANOMALY_CATEGORIES:
                    raise DatasetValidationError(f"Unsupported anomaly category: {cat}")
                if cnt < 0:
                    raise DatasetValidationError(f"Anomaly count for {cat} must be >= 0, got {cnt}")
        if self.start_utc is not None and self.end_utc is not None:
            if ensure_utc(self.end_utc) <= ensure_utc(self.start_utc):
                raise DatasetValidationError("end_utc must be strictly greater than start_utc")

        est_total = self.normal_count + sum((self.anomaly_counts or {}).values()) + sum(
            c.max_events for c in self.campaign_configs
        )
        if est_total == 0:
            raise DatasetValidationError("Dataset must request at least one normal, anomaly, or campaign event")
        if est_total > MAX_DATASET_EVENTS:
            raise DatasetValidationError(
                f"Requested dataset upper bound ({est_total}) exceeds MAX_DATASET_EVENTS ({MAX_DATASET_EVENTS})"
            )
        for c_cfg in self.campaign_configs:
            c_cfg.validate()
        return self


@dataclass(frozen=True)
class DatasetManifest:
    """Reproducible metadata manifest for a generated dataset."""

    dataset_uid: str
    name: str
    generator_version: str
    schema_version: str
    seed: int
    config: dict[str, Any]
    start_timestamp: datetime
    end_timestamp: datetime
    asset_selection: list[int]
    normal_event_count: int
    anomaly_event_count: int
    campaign_count: int
    total_event_count: int
    label_distribution: dict[str, int]
    category_distribution: dict[str, int]
    campaign_provenance: list[dict[str, Any]]
    created_at: datetime
    export_format: Optional[str] = None
    export_checksum: Optional[str] = None

    def to_orm_model(self) -> TelemetryDataset:
        """Convert manifest into existing TelemetryDataset ORM model without duplicating schemas."""
        return TelemetryDataset(
            dataset_uid=self.dataset_uid,
            name=self.name,
            generator_version=self.generator_version,
            schema_version=self.schema_version,
            seed=self.seed,
            config={
                **self.config,
                "start_timestamp": self.start_timestamp.isoformat(),
                "end_timestamp": self.end_timestamp.isoformat(),
                "asset_selection": self.asset_selection,
                "normal_event_count": self.normal_event_count,
                "anomaly_event_count": self.anomaly_event_count,
                "campaign_count": self.campaign_count,
                "campaign_provenance": self.campaign_provenance,
                "export_format": self.export_format,
                "export_checksum": self.export_checksum,
            },
            event_count=self.total_event_count,
            label_distribution=dict(self.label_distribution),
            created_at=self.created_at,
        )


@dataclass(frozen=True)
class GeneratedDataset:
    manifest: DatasetManifest
    records: list[DatasetRecord]


@dataclass(frozen=True)
class DatasetSplits:
    train: list[DatasetRecord]
    validation: list[DatasetRecord]
    test: list[DatasetRecord]
    strategy: str


@dataclass(frozen=True)
class ExportResult:
    path: Path
    export_format: str
    record_count: int
    sha256: str
    manifest: DatasetManifest


def validate_manifest(manifest: DatasetManifest, records: Optional[Sequence[DatasetRecord]] = None) -> DatasetManifest:
    """Verify manifest internal consistency and optionally cross-check against records."""
    if not manifest.dataset_uid.strip() or not manifest.name.strip():
        raise DatasetValidationError("Manifest dataset_uid and name must be non-empty")
    if manifest.normal_event_count < 0 or manifest.anomaly_event_count < 0:
        raise DatasetValidationError("Manifest counts must be non-negative")
    if manifest.total_event_count != manifest.normal_event_count + manifest.anomaly_event_count:
        raise DatasetValidationError("total_event_count must equal normal_event_count + anomaly_event_count")
    if sum(manifest.label_distribution.values()) != manifest.total_event_count:
        raise DatasetValidationError("label_distribution sum does not match total_event_count")
    if sum(manifest.category_distribution.values()) != manifest.total_event_count:
        raise DatasetValidationError("category_distribution sum does not match total_event_count")
    if manifest.end_timestamp < manifest.start_timestamp:
        raise DatasetValidationError("Manifest end_timestamp precedes start_timestamp")

    if records is not None:
        if len(records) != manifest.total_event_count:
            raise DatasetValidationError(
                f"Manifest total_event_count ({manifest.total_event_count}) != records ({len(records)})"
            )
        verify_no_ml_leakage(records)
        actual_labels: dict[str, int] = {}
        for rec in records:
            lbl = rec.ground_truth.synthetic_label
            actual_labels[lbl] = actual_labels.get(lbl, 0) + 1
        if actual_labels != manifest.label_distribution:
            raise DatasetValidationError("Manifest label_distribution does not match records")
    return manifest


def generate_dataset(
    index: TopologyTrafficIndex,
    config: DatasetConfig,
    *,
    connections: Optional[Sequence[NetworkConnection]] = None,
    temporal_config: Optional[TemporalConfig] = None,
) -> GeneratedDataset:
    """Compose normal, anomaly, and campaign generators into a validated, reproducible dataset."""
    cfg = config.validate()
    dataset_uid = cfg.resolved_uid()
    start = ensure_utc(cfg.start_utc or datetime(2026, 1, 5, 12, 0, tzinfo=timezone.utc))
    end = ensure_utc(cfg.end_utc or (start + timedelta(hours=4)))

    records: list[DatasetRecord] = []
    seq_idx = 0

    # 1. Normal events (Stage 3.2)
    if cfg.normal_count > 0:
        norm_gen = NormalTrafficGenerator(index, seed=cfg.seed + 1, temporal_config=temporal_config)
        norm_events = list(
            norm_gen.iter_events(
                count=cfg.normal_count,
                start_utc=start,
                end_utc=end,
                source_node_id=cfg.target_node_ids[0] if (cfg.target_node_ids and len(cfg.target_node_ids) == 1) else None,
            )
        )
        if len(norm_events) != cfg.normal_count:
            raise DatasetValidationError(
                f"Requested {cfg.normal_count} normal events, but topology yielded {len(norm_events)}"
            )
        for ev in norm_events:
            seq_idx += 1
            records.append(from_normal_event(ev, event_uid=f"{dataset_uid}-N-{seq_idx:05d}", dataset_uid=dataset_uid))

    # 2. Standalone anomaly events (Stage 3.3)
    if cfg.anomaly_counts:
        anom_gen = AnomalyGenerator(index, connections=list(connections or []), temporal_config=temporal_config)
        for cat_idx, cat in enumerate(sorted(cfg.anomaly_counts.keys())):
            cnt = cfg.anomaly_counts[cat]
            if cnt == 0:
                continue
            a_cfg = AnomalyConfig(
                count=cnt,
                seed=cfg.seed + 100 + cat_idx,
                category=cat,
                target_node_ids=cfg.target_node_ids,
                start_utc=start,
                end_utc=end,
                intensity=cfg.intensity,
                dataset_uid=dataset_uid,
            )
            a_events = list(anom_gen.iter_anomalies(a_cfg))
            if len(a_events) != cnt:
                raise DatasetValidationError(f"Requested {cnt} '{cat}' anomalies, generated {len(a_events)}")
            for ev in a_events:
                seq_idx += 1
                records.append(from_anomaly_event(ev, event_uid=f"{dataset_uid}-A-{seq_idx:05d}", dataset_uid=dataset_uid))

    # 3. Multi-stage campaigns (Stage 3.4)
    campaign_provenance: list[dict[str, Any]] = []
    if cfg.campaign_configs:
        cmp_gen = CampaignGenerator(index, connections=connections)
        for cmp_idx, c_cfg in enumerate(cfg.campaign_configs):
            resolved_cmp = CampaignConfig(
                scenario_id=c_cfg.scenario_id,
                campaign_uid=c_cfg.campaign_uid or f"CMP-{cfg.seed:06d}-{cmp_idx + 1:03d}",
                source_node_id=c_cfg.source_node_id,
                target_node_id=c_cfg.target_node_id,
                seed=c_cfg.seed if c_cfg.seed != 42 else cfg.seed + 1000 + cmp_idx,
                start_utc=c_cfg.start_utc or start,
                max_events=c_cfg.max_events,
                max_duration_seconds=c_cfg.max_duration_seconds,
                stop_after_stage=c_cfg.stop_after_stage,
                intensity=c_cfg.intensity,
                dataset_uid=dataset_uid,
                custom_definition=c_cfg.custom_definition,
            )
            cmp_res = cmp_gen.generate_campaign(resolved_cmp)
            campaign_provenance.append(
                {
                    "campaign_uid": cmp_res.campaign_uid,
                    "scenario_id": cmp_res.scenario_id,
                    "state": cmp_res.state.value,
                    "event_count": len(cmp_res.events),
                    "completed_stages": list(cmp_res.completed_stages),
                    "failure_reason": cmp_res.failure_reason,
                }
            )
            for ev in cmp_res.events:
                seq_idx += 1
                records.append(from_campaign_event(ev, event_uid=f"{dataset_uid}-C-{seq_idx:05d}", dataset_uid=dataset_uid))

    if len(records) > MAX_DATASET_EVENTS:
        raise DatasetValidationError(f"Generated dataset ({len(records)}) exceeds MAX_DATASET_EVENTS ({MAX_DATASET_EVENTS})")

    # Deterministic chronological ordering
    records.sort(key=lambda r: (r.observable.timestamp, r.observable.event_uid))
    verify_no_ml_leakage(records)

    label_dist: dict[str, int] = {}
    cat_dist: dict[str, int] = {}
    assets: set[int] = set()
    normal_actual = 0
    anomaly_actual = 0
    for rec in records:
        assets.add(rec.observable.source_node_id)
        if rec.observable.destination_node_id is not None:
            assets.add(rec.observable.destination_node_id)
        lbl = rec.ground_truth.synthetic_label
        cat = rec.ground_truth.ground_truth_category
        label_dist[lbl] = label_dist.get(lbl, 0) + 1
        cat_dist[cat] = cat_dist.get(cat, 0) + 1
        if lbl == "normal":
            normal_actual += 1
        else:
            anomaly_actual += 1

    min_ts = min(r.observable.timestamp for r in records)
    max_ts = max(r.observable.timestamp for r in records)
    manifest = DatasetManifest(
        dataset_uid=dataset_uid,
        name=cfg.name,
        generator_version=cfg.generator_version,
        schema_version=cfg.schema_version,
        seed=cfg.seed,
        config={
            "normal_count": cfg.normal_count,
            "anomaly_counts": dict(cfg.anomaly_counts or {}),
            "campaign_count": len(cfg.campaign_configs),
            "intensity": cfg.intensity,
            "start_utc": start.isoformat(),
            "end_utc": end.isoformat(),
        },
        start_timestamp=min_ts,
        end_timestamp=max_ts,
        asset_selection=sorted(assets),
        normal_event_count=normal_actual,
        anomaly_event_count=anomaly_actual,
        campaign_count=len(campaign_provenance),
        total_event_count=len(records),
        label_distribution=label_dist,
        category_distribution=cat_dist,
        campaign_provenance=campaign_provenance,
        created_at=start,
    )
    validate_manifest(manifest, records=records)
    return GeneratedDataset(manifest=manifest, records=records)


def split_dataset(
    records: Sequence[DatasetRecord],
    *,
    train_ratio: float = 0.7,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    strategy: str = "campaign_grouped",
) -> DatasetSplits:
    """Split dataset chronologically or campaign-grouped without leaking campaigns across splits."""
    if abs((train_ratio + val_ratio + test_ratio) - 1.0) > 1e-6 or min(train_ratio, val_ratio, test_ratio) < 0.0:
        raise DatasetValidationError("Split ratios must be non-negative and sum to 1.0")
    if strategy not in ("chronological", "campaign_grouped"):
        raise DatasetValidationError(f"Unsupported split strategy: {strategy}")

    ordered = sorted(records, key=lambda r: (r.observable.timestamp, r.observable.event_uid))
    n = len(ordered)
    if n == 0:
        return DatasetSplits(train=[], validation=[], test=[], strategy=strategy)

    n_train = int(round(n * train_ratio))
    n_val = int(round(n * val_ratio))

    if strategy == "chronological":
        # Map each campaign_uid to [first_idx, last_idx], then merge overlapping/nested spans
        # into disjoint atomic blocks so no campaign can ever straddle a split boundary.
        spans: dict[str, list[int]] = {}
        for idx, rec in enumerate(ordered):
            cuid = rec.ground_truth.campaign_uid
            if cuid is not None:
                if cuid not in spans:
                    spans[cuid] = [idx, idx]
                else:
                    spans[cuid][1] = idx

        merged: list[list[int]] = []
        for s, e in sorted(spans.values(), key=lambda iv: (iv[0], iv[1])):
            if not merged or s > merged[-1][1]:
                merged.append([s, e])
            else:
                merged[-1][1] = max(merged[-1][1], e)

        cut1 = n_train
        for s, e in merged:
            if s < cut1 <= e:
                # Prefer moving cut1 earlier so future campaign events do not leak into train
                cut1 = s if s > 0 else (e + 1)
                break

        cut2 = max(cut1, n_train + n_val)
        for s, e in merged:
            if s < cut2 <= e:
                cut2 = s if s >= cut1 else (e + 1)
                break

        train = list(ordered[:cut1])
        val = list(ordered[cut1:cut2])
        test = list(ordered[cut2:])
        return DatasetSplits(train=train, validation=val, test=test, strategy=strategy)

    # campaign_grouped: group by campaign_uid (standalone events are singleton groups)
    groups: list[list[DatasetRecord]] = []
    cmp_groups: dict[str, list[DatasetRecord]] = {}
    for rec in ordered:
        cuid = rec.ground_truth.campaign_uid
        if cuid is None:
            groups.append([rec])
        else:
            if cuid not in cmp_groups:
                cmp_groups[cuid] = []
                groups.append(cmp_groups[cuid])
            cmp_groups[cuid].append(rec)

    train_out: list[DatasetRecord] = []
    val_out: list[DatasetRecord] = []
    test_out: list[DatasetRecord] = []
    for grp in groups:
        if len(train_out) < n_train:
            train_out.extend(grp)
        elif len(val_out) < n_val:
            val_out.extend(grp)
        else:
            test_out.extend(grp)

    return DatasetSplits(train=train_out, validation=val_out, test=test_out, strategy=strategy)


def _record_to_flat_row(record: DatasetRecord) -> dict[str, Any]:
    merged = {**extract_observable_dict(record), **extract_ground_truth_dict(record)}
    return {k: merged[k] for k in EXPORT_FIELD_ORDER}


def _iter_chunks(records: Sequence[DatasetRecord], chunk_size: int) -> Iterator[Sequence[DatasetRecord]]:
    if chunk_size < 1:
        raise DatasetExportError("chunk_size must be >= 1")
    for idx in range(0, len(records), chunk_size):
        yield records[idx : idx + chunk_size]


def verify_export_checksum(path: Path, expected_sha256: str) -> bool:
    """Compute SHA-256 of an exported file in bounded 64KB chunks and compare."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            buf = fh.read(65536)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest() == expected_sha256


def export_dataset(
    dataset: GeneratedDataset,
    output_path: Path | str,
    *,
    export_format: str = "jsonl",
    chunk_size: int = DEFAULT_EXPORT_CHUNK_SIZE,
) -> ExportResult:
    """Stream-export dataset in CSV or JSONL with atomic temp-file replacement and SHA-256."""
    fmt = export_format.lower().strip()
    if fmt == "parquet":
        if importlib.util.find_spec("pyarrow") is None:
            raise DatasetExportError(
                "Optional dependency 'pyarrow' is not installed; use 'csv' or 'jsonl' export."
            )
        raise DatasetExportError("Parquet export is reserved as optional; use 'csv' or 'jsonl'.")
    if fmt not in ("csv", "jsonl"):
        raise DatasetExportError(f"Unsupported export format: {export_format}")

    validate_manifest(dataset.manifest, records=dataset.records)
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)

    tmp_path: Optional[Path] = None
    hasher = hashlib.sha256()
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            newline="",
            dir=str(target.parent),
            prefix=f".{target.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            if fmt == "jsonl":
                for chunk in _iter_chunks(dataset.records, chunk_size):
                    lines = [json.dumps(_record_to_flat_row(r), sort_keys=False) + "\n" for r in chunk]
                    payload = "".join(lines)
                    tmp.write(payload)
                    hasher.update(payload.encode("utf-8"))
            else:
                writer = csv.DictWriter(tmp, fieldnames=list(EXPORT_FIELD_ORDER), lineterminator="\n")
                writer.writeheader()
                for chunk in _iter_chunks(dataset.records, chunk_size):
                    for rec in chunk:
                        writer.writerow(_record_to_flat_row(rec))

        if fmt == "csv":
            # Compute deterministic SHA-256 of the finalized CSV bytes before atomic rename
            h_csv = hashlib.sha256()
            with tmp_path.open("rb") as rb:
                while True:
                    buf = rb.read(65536)
                    if not buf:
                        break
                    h_csv.update(buf)
            sha256_hex = h_csv.hexdigest()
        else:
            sha256_hex = hasher.hexdigest()

        os.replace(tmp_path, target)
        tmp_path = None
    except Exception as exc:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        if isinstance(exc, DatasetExportError):
            raise
        raise DatasetExportError(f"Failed to export dataset to {target}: {exc}") from exc

    updated_manifest = DatasetManifest(
        **{
            **asdict(dataset.manifest),
            "export_format": fmt,
            "export_checksum": sha256_hex,
        }
    )
    return ExportResult(
        path=target,
        export_format=fmt,
        record_count=len(dataset.records),
        sha256=sha256_hex,
        manifest=updated_manifest,
    )
