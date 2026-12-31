"""Statistically grounded samplers for Phase 3 synthetic telemetry."""

from __future__ import annotations

import math
import numpy as np


class DistributionParameterError(ValueError):
    """Raised when distribution parameters or bounds are invalid."""


def _validate_bounds(lo: float, hi: float) -> None:
    if not (math.isfinite(lo) and math.isfinite(hi)) or lo > hi:
        raise DistributionParameterError(f"Invalid bounds: [{lo}, {hi}]")


def sample_lognormal_from_mean_std(
    rng: np.random.Generator,
    mean: float,
    std: float,
    lo: float = 0.0,
    hi: float = 500_000_000.0,
) -> float:
    """Sample positive right-skewed values (e.g., traffic_bytes, duration_ms) via Log-normal."""
    _validate_bounds(lo, hi)
    if mean < 0.0 or std < 0.0 or not (math.isfinite(mean) and math.isfinite(std)):
        raise DistributionParameterError(f"mean and std must be finite and >= 0, got ({mean}, {std})")
    if mean == 0.0 or std == 0.0:
        return float(np.clip(mean, lo, hi))

    variance = std * std
    sigma_sq = math.log(1.0 + variance / (mean * mean))
    sigma = math.sqrt(sigma_sq)
    mu = math.log(mean) - 0.5 * sigma_sq
    sample = float(rng.lognormal(mean=mu, sigma=sigma))
    return float(np.clip(sample, lo, hi))


def sample_clipped_pareto(
    rng: np.random.Generator,
    scale: float,
    alpha: float,
    lo: float = 0.0,
    hi: float = 500_000_000.0,
) -> float:
    """Sample heavy-tailed values (e.g., burst transfers) via clipped Pareto Type I."""
    _validate_bounds(lo, hi)
    if scale <= 0.0 or alpha <= 0.0:
        raise DistributionParameterError(f"scale and alpha must be > 0, got ({scale}, {alpha})")
    raw = scale * (1.0 + float(rng.pareto(alpha)))
    return float(np.clip(raw, lo, hi))


def sample_poisson(
    rng: np.random.Generator,
    lam: float,
    lo: float = 0.0,
    hi: float = 2_000.0,
) -> float:
    """Sample discrete event counts (e.g., steady connection_frequency) via Poisson."""
    _validate_bounds(lo, hi)
    if lam < 0.0 or not math.isfinite(lam):
        raise DistributionParameterError(f"Poisson lambda must be finite and >= 0, got {lam}")
    if lam == 0.0:
        return float(np.clip(0.0, lo, hi))
    sample = float(rng.poisson(lam=lam))
    return float(np.clip(sample, lo, hi))


def sample_negative_binomial(
    rng: np.random.Generator,
    mean: float,
    dispersion: float = 2.0,
    lo: float = 0.0,
    hi: float = 500.0,
) -> float:
    """Sample overdispersed counts (e.g., failed_connections, auth_failures) via Negative Binomial."""
    _validate_bounds(lo, hi)
    if mean < 0.0 or dispersion <= 0.0 or not (math.isfinite(mean) and math.isfinite(dispersion)):
        raise DistributionParameterError(
            f"mean must be >= 0 and dispersion > 0, got ({mean}, {dispersion})"
        )
    if mean == 0.0:
        return float(np.clip(0.0, lo, hi))
    p = dispersion / (dispersion + mean)
    sample = float(rng.negative_binomial(n=dispersion, p=p))
    return float(np.clip(sample, lo, hi))


def sample_beta_bounded(
    rng: np.random.Generator,
    mean: float,
    std: float,
    lo: float = 0.0,
    hi: float = 100.0,
) -> float:
    """Sample naturally bounded ratios/percentages (CPU, memory, packet loss, bytes_out_ratio) via Beta."""
    _validate_bounds(lo, hi)
    if std < 0.0 or not (math.isfinite(mean) and math.isfinite(std)):
        raise DistributionParameterError(f"mean and std must be finite, got ({mean}, {std})")
    span = hi - lo
    if span == 0.0 or std == 0.0:
        return float(np.clip(mean, lo, hi))

    mu = float(np.clip((mean - lo) / span, 1e-4, 1.0 - 1e-4))
    var = (std / span) ** 2
    max_var = mu * (1.0 - mu) * 0.95
    var = min(max(var, 1e-6), max_var)

    common = (mu * (1.0 - mu) / var) - 1.0
    alpha = max(0.05, mu * common)
    beta = max(0.05, (1.0 - mu) * common)
    u = float(rng.beta(alpha, beta))
    return float(np.clip(lo + u * span, lo, hi))


def sample_exponential_interarrival(
    rng: np.random.Generator,
    rate_per_second: float,
    max_step_seconds: float = 3600.0,
) -> float:
    """Sample inter-arrival time in seconds from Exp(rate_per_second)."""
    if rate_per_second <= 0.0 or not math.isfinite(rate_per_second):
        raise DistributionParameterError(f"rate_per_second must be > 0, got {rate_per_second}")
    if max_step_seconds <= 0.0:
        raise DistributionParameterError(f"max_step_seconds must be > 0, got {max_step_seconds}")
    dt = float(rng.exponential(1.0 / rate_per_second))
    return min(dt, max_step_seconds)
