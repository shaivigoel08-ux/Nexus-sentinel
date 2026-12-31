"""IOC normalization, validation, and deduplication utilities (Stage 5.1)."""

from __future__ import annotations

import hashlib
import ipaddress
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit, urlunsplit

SUPPORTED_IOC_TYPES: tuple[str, ...] = (
    "ipv4",
    "ipv6",
    "domain",
    "url",
    "md5",
    "sha1",
    "sha256",
)

SUPPORTED_IOC_STATUSES: tuple[str, ...] = (
    "active",
    "inactive",
    "expired",
    "revoked",
)

SUPPORTED_SEVERITIES: tuple[str, ...] = ("LOW", "MEDIUM", "HIGH", "CRITICAL")

_DOMAIN_RE = re.compile(
    r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$"
)
_MD5_RE = re.compile(r"^[0-9a-f]{32}$")
_SHA1_RE = re.compile(r"^[0-9a-f]{40}$")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class IOCValidationError(ValueError):
    """Raised when an IOC indicator cannot be validated or normalized."""


def normalize_ioc(ioc_type: str, raw_value: str) -> tuple[str, str]:
    """Validate and normalize an IOC, returning (normalized_type, normalized_value)."""
    if not isinstance(ioc_type, str) or not isinstance(raw_value, str):
        raise IOCValidationError("ioc_type and raw_value must be strings.")

    kind = ioc_type.strip().lower()
    val = raw_value.strip()
    if not val:
        raise IOCValidationError("IOC value cannot be empty.")

    if kind == "ipv4":
        try:
            addr = ipaddress.IPv4Address(val)
        except ValueError as exc:
            raise IOCValidationError(f"Invalid IPv4 address: {val}") from exc
        return "ipv4", str(addr)

    if kind == "ipv6":
        try:
            addr = ipaddress.IPv6Address(val)
        except ValueError as exc:
            raise IOCValidationError(f"Invalid IPv6 address: {val}") from exc
        return "ipv6", addr.compressed

    if kind == "domain":
        cleaned = val.rstrip(".").lower()
        if not _DOMAIN_RE.match(cleaned):
            raise IOCValidationError(f"Invalid domain name: {val}")
        return "domain", cleaned

    if kind == "url":
        parts = urlsplit(val)
        scheme = parts.scheme.lower()
        if scheme not in ("http", "https") or not parts.netloc:
            raise IOCValidationError(f"Invalid HTTP/HTTPS URL: {val}")
        host = (parts.hostname or "").rstrip(".").lower()
        if not host:
            raise IOCValidationError(f"URL missing hostname: {val}")
        port_part = f":{parts.port}" if parts.port else ""
        netloc = f"{host}{port_part}"
        path = parts.path or "/"
        normalized = urlunsplit((scheme, netloc, path, parts.query, ""))
        return "url", normalized

    if kind == "md5":
        cleaned = val.lower()
        if not _MD5_RE.match(cleaned):
            raise IOCValidationError(f"Invalid MD5 hash: {val}")
        return "md5", cleaned

    if kind == "sha1":
        cleaned = val.lower()
        if not _SHA1_RE.match(cleaned):
            raise IOCValidationError(f"Invalid SHA-1 hash: {val}")
        return "sha1", cleaned

    if kind == "sha256":
        cleaned = val.lower()
        if not _SHA256_RE.match(cleaned):
            raise IOCValidationError(f"Invalid SHA-256 hash: {val}")
        return "sha256", cleaned

    raise IOCValidationError(f"Unsupported IOC type: {ioc_type}")


def build_ioc_dedupe_key(ioc_type: str, normalized_value: str) -> str:
    return f"{ioc_type}:{normalized_value}"


def bound_dedupe_key(raw_key: str, max_len: int = 256) -> str:
    """Keep short keys verbatim and deterministically SHA-256 hash oversized keys."""
    if max_len < 66:
        raise ValueError("max_len must be >= 66 to fit a deterministic SHA-256 suffix.")
    if len(raw_key) <= max_len:
        return raw_key
    digest = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
    prefix_len = max_len - len(digest) - 1
    return f"{raw_key[:prefix_len]}:{digest}"


def normalize_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def effective_ioc_status(status: str, expires_at: datetime | None, now: datetime | None = None) -> str:
    """Resolve effective status accounting for expiration."""
    base = status.lower()
    if base in ("revoked", "inactive", "expired"):
        return base
    exp = normalize_utc(expires_at)
    ref = normalize_utc(now) or datetime.now(timezone.utc)
    if exp is not None and exp <= ref:
        return "expired"
    return "active"
