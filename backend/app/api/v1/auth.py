"""Operator authorization compatibility API for original frontend."""

from __future__ import annotations

import hmac
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import get_client_ip, sanitize_text
from app.database.session import get_db
from app.models.sentinel import AuditLog

router = APIRouter(prefix="/auth", tags=["auth"])

AUTH_RATE_LIMIT_MAX = 10
AUTH_RATE_LIMIT_WINDOW_SECONDS = 60.0

_auth_buckets: dict[str, deque[float]] = defaultdict(deque)
_auth_lock = threading.Lock()


def _check_auth_rate_limit(client_ip: str) -> bool:
    now = time.monotonic()
    with _auth_lock:
        hits = _auth_buckets[client_ip]
        while hits and now - hits[0] >= AUTH_RATE_LIMIT_WINDOW_SECONDS:
            hits.popleft()
        if len(hits) >= AUTH_RATE_LIMIT_MAX:
            return False
        hits.append(now)
        return True


def _audit_auth(db: Session, actor: str, action: str, outcome: str, target_id: str | None = None, details: dict | None = None) -> None:
    try:
        db.add(
            AuditLog(
                actor=actor,
                action=action,
                target_type="auth_session",
                target_id=target_id,
                outcome=outcome,
                details=details or {},
            )
        )
        db.commit()
    except Exception:
        db.rollback()


class AuthVerifyRequest(BaseModel):
    operator_name: str = Field(min_length=1, max_length=80)
    access_code: str = Field(default="", max_length=256)


@router.get("/status")
def auth_status():
    """Public auth capability probe; never leaks ANALYST_API_KEY or credentials."""
    return {
        "auth_required": bool(settings.analyst_api_key),
        "mode": "token_required" if settings.analyst_api_key else "local_sandbox",
        "rate_limit_per_minute": AUTH_RATE_LIMIT_MAX,
    }


@router.post("/verify")
def auth_verify(payload: AuthVerifyRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = get_client_ip(request)
    if not _check_auth_rate_limit(client_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authorization attempts. Please wait one minute.",
        )

    operator_name = sanitize_text(payload.operator_name, 80, "operator_name")
    if not operator_name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Operator name is required.")

    raw_code = payload.access_code.strip()
    configured_key = settings.analyst_api_key
    configured_operator = settings.operator_id.strip()

    if configured_operator:
        if not hmac.compare_digest(operator_name.lower(), configured_operator.lower()):
            _audit_auth(
                db,
                actor="unknown-operator",
                action="operator_auth_denied",
                outcome="denied",
                details={"reason": "invalid_operator_id", "mode": "token_required"},
            )
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid authorization credentials.")

    if configured_key:
        if not raw_code:
            _audit_auth(
                db,
                actor=operator_name,
                action="operator_auth_denied",
                outcome="denied",
                details={"reason": "missing_access_code", "mode": "token_required"},
            )
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Authorization code is required.")
        if not hmac.compare_digest(raw_code, configured_key):
            _audit_auth(
                db,
                actor=operator_name,
                action="operator_auth_denied",
                outcome="denied",
                details={"reason": "invalid_access_code", "mode": "token_required"},
            )
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid authorization credentials.")

        session_id = f"SES-{uuid.uuid4().hex[:10].upper()}"
        _audit_auth(
            db,
            actor=operator_name,
            action="operator_auth_verified",
            outcome="success",
            target_id=session_id,
            details={"mode": "token_required", "clearance": "AUTHORIZED_ANALYST"},
        )
        return {
            "verified": True,
            "operator": operator_name,
            "role": "soc-analyst",
            "mode": "token_required",
            "clearance": "AUTHORIZED_ANALYST",
            "session_id": session_id,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    # Open local sandbox mode (when ANALYST_API_KEY is NOT configured)
    if settings.environment.lower() == "production":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Analyst authorization is not configured",
        )

    session_id = f"SES-{uuid.uuid4().hex[:10].upper()}"
    _audit_auth(
        db,
        actor=operator_name,
        action="operator_auth_verified",
        outcome="success",
        target_id=session_id,
        details={"mode": "local_sandbox", "clearance": "SANDBOX_ANALYST"},
    )
    return {
        "verified": True,
        "operator": operator_name,
        "role": "local-sandbox-analyst",
        "mode": "local_sandbox",
        "clearance": "SANDBOX_ANALYST",
        "session_id": session_id,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }
