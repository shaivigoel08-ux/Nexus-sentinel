"""Aggregated v1 API router."""

from fastapi import APIRouter

from app.api.v1 import (
    analytics,
    auth,
    dashboard,
    detection,
    incidents,
    intelligence,
    network,
    phase8,
    platform,
    response,
    simulation,
    soar,
    telemetry,
    threat_intel,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(auth.router)
api_router.include_router(dashboard.router)
api_router.include_router(network.router)
api_router.include_router(telemetry.router)
api_router.include_router(detection.router)
api_router.include_router(incidents.router)
api_router.include_router(intelligence.router)
api_router.include_router(response.router)
api_router.include_router(soar.router)
api_router.include_router(platform.router)
api_router.include_router(simulation.router)
api_router.include_router(analytics.router)
api_router.include_router(threat_intel.router)
api_router.include_router(phase8.router)
