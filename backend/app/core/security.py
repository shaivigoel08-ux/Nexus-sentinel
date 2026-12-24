"""Input sanitization, analyst authorization, and lightweight rate limiting."""

from __future__ import annotations

import hashlib
import hmac
import re
import threading
import time
from collections import defaultdict, deque
from typing import Optional

from fastapi import HTTPException, Request, status

from app.core.config import settings

_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_SAFE_TEXT = re.compile(r"^[A-Za-z0-9 _.:/@#+()-]*$")


def sanitize_text(value: str, max_length: int = 200, field_name: str = "input") -> str:
    cleaned = _CONTROL_CHARS.sub("", value).strip()
    if len(cleaned) > max_length:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field_name} exceeds maximum length of {max_length}",
        )
    if not _SAFE_TEXT.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field_name} contains unsupported characters",
        )
    return cleaned


def verify_analyst_token(provided_token: Optional[str]) -> str:
    """Require an explicit analyst approval token when configured."""
    expected = settings.analyst_api_key
    if not expected:
        return "analyst"
    if not provided_token or not hmac.compare_digest(provided_token, expected):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Analyst approval token is invalid or missing",
        )
    return "analyst"


class SlidingWindowLimiter:
    """In-memory per-client request limiter suitable for a single-process demo."""

    def __init__(self, limit: int, window_seconds: float = 60.0) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] >= self.window_seconds:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True


request_limiter = SlidingWindowLimiter(settings.rate_limit_per_minute)


def enforce_rate_limit(request: Request) -> None:
    client = request.client.host if request.client else "unknown"
    if not request_limiter.allow(client):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Request rate limit exceeded",
        )


def token_fingerprint(token: str) -> str:
    """Non-reversible identifier for audit logs when a token is presented."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()[:12]
