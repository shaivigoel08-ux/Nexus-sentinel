"""NEXUS SENTINEL FastAPI application entrypoint."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.v1.router import api_router
from app.core.config import settings
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging, log_event
from app.core.security import enforce_rate_limit
from app.database.session import check_db_connection, get_db, init_db
from app.ml.detector import get_detector
from app.services.seed import ensure_seeded
from app.simulation.engine import engine
from app.websocket.manager import manager, websocket_endpoint

configure_logging(settings.debug)
logger = logging.getLogger("nexus.main")


async def _initialize_database_with_retry() -> None:
    attempts = max(1, settings.db_startup_max_retries)
    for attempt in range(1, attempts + 1):
        try:
            init_db()
            with next(get_db()) as db:
                ensure_seeded(db)
            return
        except OperationalError as exc:
            if attempt >= attempts:
                raise
            logger.warning(
                "Database startup attempt %d/%d failed (%s); retrying in %.1fs",
                attempt,
                attempts,
                type(exc).__name__,
                settings.db_startup_retry_delay_seconds,
            )
            await asyncio.sleep(settings.db_startup_retry_delay_seconds)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    manager.bind_loop()
    await _initialize_database_with_retry()
    detector_meta = get_detector().metadata()
    log_event(
        logger,
        "application_started",
        app=settings.app_name,
        version=settings.app_version,
        database=check_db_connection(),
        model_version=detector_meta["model_version"],
        synthetic_environment=True,
    )
    try:
        yield
    finally:
        await engine.shutdown()
        await manager.close_all()
        log_event(logger, "application_stopped")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "AI-powered defensive cybersecurity intelligence and synthetic incident simulation platform. "
        "All telemetry and network assets are synthetic; no real infrastructure is accessed."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Analyst-Token"],
)

register_error_handlers(app, settings.debug)


@app.middleware("http")
async def request_guard(request: Request, call_next):
    if request.method in ("POST", "PATCH", "PUT"):
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > settings.max_request_bytes:
            return JSONResponse(status_code=413, content={"detail": "Request body too large"})
    if request.url.path.startswith("/api/v1"):
        enforce_rate_limit(request)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.get("/health")
def health(db: Session = Depends(get_db)):
    return {
        "status": "ok",
        "app_name": settings.app_name,
        "version": settings.app_version,
        "environment": settings.environment,
        "database": check_db_connection(),
        "ml_model": {
            "name": get_detector().metadata()["model_name"],
            "version": get_detector().metadata()["model_version"],
            "loaded": True,
        },
        "simulation_status": engine.status(db)["status"],
        "active_websockets": manager.connection_count,
        "synthetic_environment": True,
    }


@app.get("/api/v1/status")
def api_status():
    return {
        "status": "ok",
        "synthetic_environment": True,
        "analyst_auth_required": bool(settings.analyst_api_key),
        "cors_allowed_origins": settings.allowed_origins,
        "api_version": "v1",
    }


app.include_router(api_router)
app.add_api_websocket_route("/ws", websocket_endpoint)
