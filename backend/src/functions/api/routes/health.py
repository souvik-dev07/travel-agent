"""Health and readiness probe routes."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from functions.orchestrator.graphs.trip_planner.providers import get_itinerary_model_status

router = APIRouter(tags=["health"])


class ItineraryModelStatusResponse(BaseModel):
    """Strictly allow-listed, credential-free status of itinerary model selection."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["checking", "selected", "degraded", "unavailable"]
    provider: Literal["gemini", "openrouter", "nvidia_nim"] | None = None
    model: str | None = None
    is_dynamic_alias: bool = False
    scope: Literal["api_and_local_worker", "api_process_only"]
    credentials_configured: bool
    last_checked_at: str | None = None


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    itinerary_model: ItineraryModelStatusResponse | None = None


@router.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    model_status: ItineraryModelStatusResponse | None = None
    try:
        model_status = ItineraryModelStatusResponse.model_validate(get_itinerary_model_status())
    except Exception:
        model_status = None
    return HealthResponse(
        status="ok",
        service="travel-backend",
        version="0.1.0",
        itinerary_model=model_status,
    )
