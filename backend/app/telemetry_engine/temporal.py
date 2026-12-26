"""UTC temporal modelling and Non-Homogeneous Poisson Process (NHPP) arrivals."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

import numpy as np

from app.telemetry_engine.distributions import sample_exponential_interarrival
from app.telemetry_engine.profiles import BehaviourProfile


class TemporalConfigError(ValueError):
    """Raised when temporal configuration or time range is invalid."""


@dataclass(frozen=True)
class MaintenanceWindow:
    """Scheduled legitimate maintenance window (still labeled normal)."""

    name: str
    start_hour_utc: int
    end_hour_utc: int
    weekdays: tuple[int, ...] = (0, 1, 2, 3, 4, 5, 6)
    traffic_multiplier: float = 1.45
    cpu_multiplier: float = 1.25


DEFAULT_MAINTENANCE_WINDOWS: tuple[MaintenanceWindow, ...] = (
    MaintenanceWindow(
        name="nightly-backup-and-ci",
        start_hour_utc=2,
        end_hour_utc=4,
        weekdays=(0, 1, 2, 3, 4, 5, 6),
        traffic_multiplier=1.4,
        cpu_multiplier=1.25,
    ),
)


@dataclass(frozen=True)
class TemporalConfig:
    """Configuration for diurnal, weekday/weekend, and NHPP arrival curves."""

    base_rate_per_minute: float = 12.0
    weekend_multiplier: float = 0.45
    off_hours_floor: float = 0.25
    maintenance_windows: tuple[MaintenanceWindow, ...] = DEFAULT_MAINTENANCE_WINDOWS

    def validate(self) -> "TemporalConfig":
        if self.base_rate_per_minute <= 0.0:
            raise TemporalConfigError("base_rate_per_minute must be > 0")
        if not (0.0 < self.weekend_multiplier <= 2.0):
            raise TemporalConfigError("weekend_multiplier must be in (0, 2.0]")
        if not (0.05 <= self.off_hours_floor <= 1.0):
            raise TemporalConfigError("off_hours_floor must be in [0.05, 1.0]")
        return self


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive or aware datetime to UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _in_hour_window(hour: int, start_hour: int, end_hour: int) -> bool:
    if start_hour <= end_hour:
        return start_hour <= hour <= end_hour
    return hour >= start_hour or hour <= end_hour


def active_maintenance_window(
    timestamp_utc: datetime,
    config: TemporalConfig,
) -> Optional[MaintenanceWindow]:
    ts = ensure_utc(timestamp_utc)
    for win in config.maintenance_windows:
        if ts.weekday() in win.weekdays and _in_hour_window(ts.hour, win.start_hour_utc, win.end_hour_utc):
            return win
    return None


def diurnal_curve_factor(
    timestamp_utc: datetime,
    profile: Optional[BehaviourProfile] = None,
    config: Optional[TemporalConfig] = None,
) -> float:
    """Compute smooth diurnal activity multiplier in [off_hours_floor, 1.0+]."""
    cfg = (config or TemporalConfig()).validate()
    ts = ensure_utc(timestamp_utc)
    hour_frac = ts.hour + (ts.minute / 60.0)

    pattern = profile.activity_pattern if profile else "continuous_24x7"
    start_hr, end_hr = profile.peak_hours_utc if profile else (8, 18)

    if pattern == "continuous_24x7" and (start_hr, end_hr) == (0, 23):
        # Gentle 24x7 enterprise wave centered around 14:00 UTC
        wave = 0.5 + 0.5 * math.cos((hour_frac - 14.0) * math.pi / 12.0)
        factor = max(cfg.off_hours_floor, 0.65 + 0.35 * wave)
    elif _in_hour_window(ts.hour, start_hr, end_hr):
        midpoint = (start_hr + end_hr) / 2.0 if start_hr <= end_hr else ((start_hr + end_hr + 24) / 2.0) % 24
        dist = min(abs(hour_frac - midpoint), 24.0 - abs(hour_frac - midpoint))
        factor = 0.8 + 0.25 * math.cos(dist * math.pi / 12.0)
    else:
        factor = cfg.off_hours_floor

    if ts.weekday() >= 5:
        weekend_scale = cfg.weekend_multiplier if pattern != "continuous_24x7" else max(0.7, cfg.weekend_multiplier)
        factor *= weekend_scale

    win = active_maintenance_window(ts, cfg)
    if win is not None and (pattern == "batch_scheduled" or (profile and profile.node_type in ("server", "database"))):
        factor = max(factor, 0.85) * win.traffic_multiplier

    return max(0.05, round(factor, 6))


def nhpp_rate_per_second(
    timestamp_utc: datetime,
    profile: Optional[BehaviourProfile] = None,
    config: Optional[TemporalConfig] = None,
) -> float:
    """Instantaneous NHPP arrival rate lambda(t) in events/second."""
    cfg = (config or TemporalConfig()).validate()
    mult = diurnal_curve_factor(timestamp_utc, profile=profile, config=cfg)
    return (cfg.base_rate_per_minute / 60.0) * mult


def temporal_feature_modifiers(
    timestamp_utc: datetime,
    profile: Optional[BehaviourProfile] = None,
    config: Optional[TemporalConfig] = None,
) -> dict[str, float]:
    """Return feature multipliers driven by diurnal cycle and maintenance windows."""
    cfg = (config or TemporalConfig()).validate()
    ts = ensure_utc(timestamp_utc)
    diurnal = diurnal_curve_factor(ts, profile=profile, config=cfg)
    win = active_maintenance_window(ts, cfg)

    traffic_mult = 0.75 + 0.45 * diurnal
    conn_mult = 0.75 + 0.40 * diurnal
    cpu_mult = 0.85 + 0.25 * diurnal
    mem_mult = 0.92 + 0.12 * diurnal

    if win is not None:
        traffic_mult *= win.traffic_multiplier
        cpu_mult *= win.cpu_multiplier

    return {
        "traffic_bytes": round(traffic_mult, 4),
        "connection_frequency": round(conn_mult, 4),
        "cpu_utilization": round(cpu_mult, 4),
        "memory_utilization": round(mem_mult, 4),
    }


def sample_nhpp_timestamps(
    rng: np.random.Generator,
    start_utc: datetime,
    end_utc: datetime,
    *,
    max_events: int = 500,
    profile: Optional[BehaviourProfile] = None,
    config: Optional[TemporalConfig] = None,
) -> list[datetime]:
    """Generate monotonic UTC timestamps via Lewis-Shedler NHPP thinning."""
    cfg = (config or TemporalConfig()).validate()
    start = ensure_utc(start_utc)
    end = ensure_utc(end_utc)
    if end <= start:
        raise TemporalConfigError("end_utc must be strictly greater than start_utc")
    if max_events < 1:
        raise TemporalConfigError("max_events must be >= 1")

    # Compute safe upper bound lambda_max across hourly grid points in [start, end]
    total_hours = max(1, int(math.ceil((end - start).total_seconds() / 3600.0)))
    sample_points = [start + timedelta(hours=h) for h in range(min(total_hours + 1, 168))]
    lambda_max = max(nhpp_rate_per_second(pt, profile=profile, config=cfg) for pt in sample_points) * 1.15
    lambda_max = max(lambda_max, 1e-4)

    timestamps: list[datetime] = []
    t = start
    while len(timestamps) < max_events:
        dt_sec = sample_exponential_interarrival(rng, lambda_max)
        t = t + timedelta(seconds=dt_sec)
        if t >= end:
            break
        rate_t = nhpp_rate_per_second(t, profile=profile, config=cfg)
        if float(rng.uniform(0.0, 1.0)) <= min(1.0, rate_t / lambda_max):
            timestamps.append(t)
    return timestamps
