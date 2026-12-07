"""FastAPI Trip management routes."""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from config.db import get_session, get_session_factory
from contracts.jobs import Job, JobStatus
from contracts.trips import Trip, TripBrief, TripState
from functions.api.models import TripModel, TripVersionModel
from functions.api.repository import SqlAlchemyUnitOfWork, TripVersionConflictError
from functions.api.routes.jobs import _load_trip_plan
from functions.api.schemas import (
    AcceptedJobResponse,
    CreateTripRequest,
    PlanRequest,
)
from functions.api.service import accept_composition_job
from functions.orchestrator.execution.models import ExecutionModel
from functions.orchestrator.graphs.trip_planner.graph import trip_planning_workflow
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter

router = APIRouter(
    prefix="/api/v1/trips",
    tags=["trips"],
    dependencies=[Depends(public_request_rate_limiter)],
)


def get_uow() -> SqlAlchemyUnitOfWork:
    return SqlAlchemyUnitOfWork(get_session_factory())


UowDep = Annotated[SqlAlchemyUnitOfWork, Depends(get_uow)]


# --- Request & Response DTOs ---


class UpdateBriefRequest(BaseModel):
    expected_base_version: int
    brief: TripBrief
    command_id: uuid.UUID = Field(default_factory=uuid.uuid4)


class TripResponse(BaseModel):
    id: uuid.UUID
    owner_id: uuid.UUID
    current_version: int
    state: TripState
    brief: TripBrief | None = None


class PlanJobResponse(BaseModel):
    job_id: uuid.UUID
    trip_id: uuid.UUID
    version: int
    status: str
    result: dict[str, Any] | None = None


class ScheduleStopResponse(BaseModel):
    position: int
    name: str
    latitude: float
    longitude: float
    arrival_time: str
    departure_time: str
    stay_duration_minutes: int
    window_start: str | None = None
    window_end: str | None = None
    is_hours_assumed: bool = False
    hours_status: str = "UNVERIFIED"


class ScheduleLegResponse(BaseModel):
    from_stop: str
    to_stop: str
    duration_minutes: int
    distance_km: float


class ScheduleDataResponse(BaseModel):
    stops: list[ScheduleStopResponse]
    legs: list[ScheduleLegResponse]
    total_travel_minutes: int
    is_optimal: bool


class KnownTotalResponse(BaseModel):
    amount: str | float | int
    currency: str = "INR"


class BudgetSummaryResponse(BaseModel):
    known_total: KnownTotalResponse
    is_complete: bool
    unknown_count: int = 0
    unknown_categories: list[str] = Field(default_factory=list)


class BudgetLineResponse(BaseModel):
    category: str
    amount: str | float | int | None = None
    currency: str = "INR"
    basis: str
    quantity: str | float | int = "1"
    source_ref: str | None = None
    estimated: bool = False
    unknown_reason: str | None = None


class EditorialRecommendationResponse(BaseModel):
    name: str | None = None
    primary_name: str | None = None
    category: str | None = None
    fit_score: float | None = None
    description: str | None = None
    uncertainty: str = "EDITORIAL_DISCOVERY"
    source: str | None = None
    detour_km: float | None = None
    extra_duration_minutes: int | None = None
    latitude: float | None = None
    longitude: float | None = None
    rejection_reason: str | None = None


class WeatherAdvisoryStopResponse(BaseModel):
    stop_name: str
    latitude: float | None = None
    longitude: float | None = None
    temperature_celsius: float | None = None
    condition: str = "unknown"
    humidity_percent: float | None = None
    monsoon_risk: str | None = None
    ghat_caution: str | None = None


class TripItineraryResponse(BaseModel):
    trip_id: str
    version: int
    state: str
    status: str
    schedule: ScheduleDataResponse | None = None
    budget_summary: BudgetSummaryResponse | None = None
    budget_lines: list[BudgetLineResponse] = Field(default_factory=list)
    editorial_recommendations: list[EditorialRecommendationResponse] = Field(default_factory=list)
    excluded_candidates: list[dict[str, Any]] = Field(default_factory=list)
    weather_advisories: list[WeatherAdvisoryStopResponse] = Field(default_factory=list)
    weather_status: str = "UNAVAILABLE"
    validated_candidates: list[dict[str, Any]] = Field(default_factory=list)
    discovered_places: list[dict[str, Any]] = Field(default_factory=list)
    route_id: str | None = None
    route_status: str | None = None
    routing_status: str | None = None
    route_diagnostics: list[str] = Field(default_factory=list)
    provider_diagnostics: dict[str, Any] = Field(default_factory=dict)
    map_geojson: dict[str, Any] | None = None
    timezone: str = "Asia/Kolkata"
    generated_at: str | None = None


_ITINERARY_WORKFLOWS = ("TRAVEL", "API_COMPOSITION")
_COMPLETED_ITINERARY_STATUSES = ("SUCCEEDED", "PARTIAL")
_ACTIVE_EXECUTION_STATUSES = ("CREATED", "RUNNING", "WAITING_TASKS", "WAITING_USER")
_MAX_COMPLETED_EXECUTIONS_TO_INSPECT = 5
_SENSITIVE_KEY_TOKENS = ("key", "secret", "token", "password", "transcript")
_SAFE_PLACE_FIELDS = (
    "name",
    "primary_name",
    "category",
    "fit_score",
    "description",
    "uncertainty",
    "source",
    "detour_km",
    "extra_duration_minutes",
    "latitude",
    "longitude",
    "rejection_reason",
    "locality",
    "state",
    "country",
    "confidence",
)


def _redact_sensitive_dict(raw: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    for key, value in raw.items():
        key_str = str(key)
        lowered = key_str.lower()
        if any(tok in lowered for tok in _SENSITIVE_KEY_TOKENS):
            continue
        if isinstance(value, dict):
            cleaned[key_str] = _redact_sensitive_dict(value)
        elif isinstance(value, list):
            cleaned[key_str] = [
                _redact_sensitive_dict(item) if isinstance(item, dict) else item for item in value
            ]
        else:
            cleaned[key_str] = value
    return cleaned


def _sanitize_place_item(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    item: dict[str, Any] = {
        field: raw[field] for field in _SAFE_PLACE_FIELDS if field in raw and raw[field] is not None
    }
    if "latitude" not in item and raw.get("lat") is not None:
        item["latitude"] = raw["lat"]
    if "longitude" not in item and raw.get("lng") is not None:
        item["longitude"] = raw["lng"]
    return item or None


def _normalize_editorial_recommendations(raw_items: Any) -> list[EditorialRecommendationResponse]:
    if not isinstance(raw_items, list):
        return []
    items: list[EditorialRecommendationResponse] = []
    for raw in raw_items:
        sanitized = _sanitize_place_item(raw)
        if not sanitized:
            continue
        items.append(
            EditorialRecommendationResponse(
                name=str(sanitized["name"]) if sanitized.get("name") is not None else None,
                primary_name=(
                    str(sanitized["primary_name"])
                    if sanitized.get("primary_name") is not None
                    else None
                ),
                category=(
                    str(sanitized["category"]) if sanitized.get("category") is not None else None
                ),
                fit_score=(
                    float(sanitized["fit_score"])
                    if sanitized.get("fit_score") is not None
                    else None
                ),
                description=(
                    str(sanitized["description"])
                    if sanitized.get("description") is not None
                    else None
                ),
                uncertainty=str(sanitized.get("uncertainty") or "EDITORIAL_DISCOVERY"),
                source=str(sanitized["source"]) if sanitized.get("source") is not None else None,
                detour_km=(
                    float(sanitized["detour_km"])
                    if sanitized.get("detour_km") is not None
                    else None
                ),
                extra_duration_minutes=(
                    int(sanitized["extra_duration_minutes"])
                    if sanitized.get("extra_duration_minutes") is not None
                    else None
                ),
                latitude=(
                    float(sanitized["latitude"]) if sanitized.get("latitude") is not None else None
                ),
                longitude=(
                    float(sanitized["longitude"])
                    if sanitized.get("longitude") is not None
                    else None
                ),
                rejection_reason=(
                    str(sanitized["rejection_reason"])
                    if sanitized.get("rejection_reason") is not None
                    else None
                ),
            )
        )
    return items


def _normalize_weather_advisories(raw_items: Any) -> list[WeatherAdvisoryStopResponse]:
    if not isinstance(raw_items, list):
        return []
    advisories: list[WeatherAdvisoryStopResponse] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        stop_name = raw.get("stop_name") or raw.get("stopName")
        if not isinstance(stop_name, str) or not stop_name.strip():
            continue
        temp = (
            raw.get("temperature_celsius")
            if raw.get("temperature_celsius") is not None
            else raw.get("temperatureC")
        )
        humidity = (
            raw.get("humidity_percent")
            if raw.get("humidity_percent") is not None
            else raw.get("humidityPercent")
        )
        monsoon = (
            raw.get("monsoon_risk")
            if raw.get("monsoon_risk") is not None
            else raw.get("monsoonRisk")
        )
        ghat = (
            raw.get("ghat_caution")
            if raw.get("ghat_caution") is not None
            else raw.get("ghatCaution")
        )
        advisories.append(
            WeatherAdvisoryStopResponse(
                stop_name=stop_name,
                latitude=float(raw["latitude"]) if raw.get("latitude") is not None else None,
                longitude=float(raw["longitude"]) if raw.get("longitude") is not None else None,
                temperature_celsius=float(temp) if temp is not None else None,
                condition=str(raw.get("condition") or "unknown"),
                humidity_percent=float(humidity) if humidity is not None else None,
                monsoon_risk=str(monsoon) if monsoon is not None else None,
                ghat_caution=str(ghat) if ghat is not None else None,
            )
        )
    return advisories


def _normalize_provider_diagnostics(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return _redact_sensitive_dict(raw)
    if not isinstance(raw, list):
        return {}
    normalized: dict[str, Any] = {}
    for idx, entry in enumerate(raw):
        if not isinstance(entry, dict):
            continue
        cleaned = _redact_sensitive_dict(entry)
        provider = str(cleaned.get("provider") or f"provider_{idx}")
        dest = cleaned.get("destination")
        key = f"{provider}:{dest}" if isinstance(dest, str) and dest.strip() else provider
        if key in normalized:
            key = f"{key}_{idx}"
        normalized[key] = cleaned
    return normalized


def _normalize_schedule(raw_schedule: Any) -> ScheduleDataResponse | None:
    if not isinstance(raw_schedule, dict):
        return None
    stops: list[ScheduleStopResponse] = []
    for idx, raw_stop in enumerate(raw_schedule.get("stops", [])):
        if not isinstance(raw_stop, dict):
            continue
        is_assumed = bool(
            raw_stop.get("is_hours_assumed")
            or raw_stop.get("assumed_daylight_hours")
            or raw_stop.get("hours_assumed")
            or raw_stop.get("hours_status") == "HOURS_ASSUMED"
        )
        hours_status = str(
            raw_stop.get("hours_status") or ("HOURS_ASSUMED" if is_assumed else "UNVERIFIED")
        )
        stops.append(
            ScheduleStopResponse(
                position=int(raw_stop.get("position", idx)),
                name=str(raw_stop.get("name") or f"Stop {idx + 1}"),
                latitude=float(raw_stop["latitude"]),
                longitude=float(raw_stop["longitude"]),
                arrival_time=str(raw_stop.get("arrival_time") or ""),
                departure_time=str(raw_stop.get("departure_time") or ""),
                stay_duration_minutes=int(raw_stop.get("stay_duration_minutes", 0)),
                window_start=(
                    str(raw_stop["window_start"])
                    if raw_stop.get("window_start") is not None
                    else None
                ),
                window_end=(
                    str(raw_stop["window_end"])
                    if raw_stop.get("window_end") is not None
                    else None
                ),
                is_hours_assumed=is_assumed,
                hours_status=hours_status,
            )
        )
    legs: list[ScheduleLegResponse] = []
    for raw_leg in raw_schedule.get("legs", []):
        if not isinstance(raw_leg, dict):
            continue
        legs.append(
            ScheduleLegResponse(
                from_stop=str(raw_leg.get("from_stop") or ""),
                to_stop=str(raw_leg.get("to_stop") or ""),
                duration_minutes=int(raw_leg.get("duration_minutes", 0)),
                distance_km=float(raw_leg.get("distance_km", 0.0)),
            )
        )
    return ScheduleDataResponse(
        stops=stops,
        legs=legs,
        total_travel_minutes=int(raw_schedule.get("total_travel_minutes", 0)),
        is_optimal=bool(raw_schedule.get("is_optimal", True)),
    )


def _build_map_geojson(
    *,
    proposal: dict[str, Any],
    raw_schedule: dict[str, Any] | None,
    route_data: dict[str, Any] | None,
    schedule: ScheduleDataResponse | None,
    route_id: str | None,
    route_status: str | None,
    version: int,
    route_diagnostics: list[str],
) -> dict[str, Any] | None:
    existing_map = proposal.get("map_geojson")
    if isinstance(existing_map, dict) and existing_map.get("type") == "FeatureCollection":
        return existing_map

    raw_geometry = (
        (raw_schedule or {}).get("geometry_geojson")
        or (route_data or {}).get("geometry_geojson")
    )
    if not isinstance(raw_geometry, dict):
        return None
    geom_body = raw_geometry.get("geometry")
    if not isinstance(geom_body, dict) or geom_body.get("type") != "LineString":
        return None
    line_coords = geom_body.get("coordinates")
    if not isinstance(line_coords, list) or len(line_coords) < 2:
        return None

    features: list[dict[str, Any]] = []
    lons: list[float] = []
    lats: list[float] = []
    stops = schedule.stops if schedule else []
    for idx, stop in enumerate(stops):
        stop_type = "ORIGIN" if idx == 0 else "DESTINATION"
        lons.append(stop.longitude)
        lats.append(stop.latitude)
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [stop.longitude, stop.latitude]},
                "properties": {
                    "feature_type": "stop",
                    "id": f"stop-{stop.position}",
                    "stop_order": stop.position,
                    "name": stop.name,
                    "stop_type": stop_type,
                    "planned_arrival_at": stop.arrival_time or None,
                    "planned_departure_at": stop.departure_time or None,
                    "dwell_seconds": stop.stay_duration_minutes * 60,
                    "wait_seconds": 0,
                    "is_skipped": False,
                    "skip_reason": None,
                    "marker-color": "#10b981" if idx == 0 else "#3b82f6",
                    "marker-symbol": str(stop.position),
                },
            }
        )

    for pt in line_coords:
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            lons.append(float(pt[0]))
            lats.append(float(pt[1]))

    total_distance_km = sum(leg.distance_km for leg in (schedule.legs if schedule else []))
    total_travel_min = schedule.total_travel_minutes if schedule else 0
    first_stop_id = f"stop-{stops[0].position}" if stops else "stop-0"
    last_stop_id = f"stop-{stops[-1].position}" if stops else "stop-1"
    features.append(
        {
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": line_coords},
            "properties": {
                "feature_type": "leg",
                "leg_order": 0,
                "from_stop_id": first_stop_id,
                "to_stop_id": last_stop_id,
                "transport_mode": "DRIVE",
                "distance_m": round(total_distance_km * 1000.0, 1),
                "travel_seconds": total_travel_min * 60,
                "stroke": "#3b82f6",
                "stroke-width": 4,
                "stroke-dasharray": "none",
            },
        }
    )

    bbox = [min(lons), min(lats), max(lons), max(lats)] if lons and lats else None
    return {
        "type": "FeatureCollection",
        "bbox": bbox,
        "features": features,
        "properties": {
            "route_id": route_id or "",
            "route_version": version,
            "parent_route_id": None,
            "status": route_status or "FEASIBLE",
            "solver_status": (
                "OPTIMAL" if (schedule and schedule.is_optimal) else (route_status or "FEASIBLE")
            ),
            "total_distance_m": round(total_distance_km * 1000.0, 1),
            "total_travel_seconds": total_travel_min * 60,
            "fuel_cost": None,
            "warnings": [],
            "diagnostics": route_diagnostics,
        },
    }


def _build_itinerary_response(
    *,
    trip: TripModel,
    brief_json: dict[str, Any] | None,
    execution: ExecutionModel,
    plan_payload: dict[str, Any],
) -> TripItineraryResponse:
    proposal = plan_payload.get("travel_plan")
    if not isinstance(proposal, dict):
        raise ValueError("travel_plan must be a dict")

    raw_schedule = proposal.get("schedule") if isinstance(proposal.get("schedule"), dict) else None
    route_data = plan_payload.get("route") if isinstance(plan_payload.get("route"), dict) else None
    if raw_schedule is None and route_data is not None:
        raw_schedule = route_data

    schedule = _normalize_schedule(raw_schedule)

    budget_lines: list[BudgetLineResponse] = []
    raw_lines = proposal.get("budget_lines")
    if isinstance(raw_lines, list):
        for raw_line in raw_lines:
            if not isinstance(raw_line, dict):
                continue
            budget_lines.append(
                BudgetLineResponse(
                    category=str(raw_line.get("category") or "miscellaneous"),
                    amount=raw_line.get("amount"),
                    currency=str(raw_line.get("currency") or "INR"),
                    basis=str(raw_line.get("basis") or raw_line.get("category") or "item"),
                    quantity=raw_line.get("quantity") if raw_line.get("quantity") is not None else "1",
                    source_ref=(
                        str(raw_line["source_ref"])
                        if raw_line.get("source_ref") is not None
                        else None
                    ),
                    estimated=bool(raw_line.get("estimated", False)),
                    unknown_reason=(
                        str(raw_line["unknown_reason"])
                        if raw_line.get("unknown_reason") is not None
                        else None
                    ),
                )
            )

    budget_summary: BudgetSummaryResponse | None = None
    raw_summary = proposal.get("budget_summary")
    if isinstance(raw_summary, dict):
        raw_known = raw_summary.get("known_total")
        known_dict = raw_known if isinstance(raw_known, dict) else {}
        raw_unknown_cats = raw_summary.get("unknown_categories")
        if isinstance(raw_unknown_cats, list):
            unknown_categories = [str(cat) for cat in raw_unknown_cats]
        else:
            unknown_categories = list(dict.fromkeys(line.category for line in budget_lines if line.amount is None))
        budget_summary = BudgetSummaryResponse(
            known_total=KnownTotalResponse(
                amount=known_dict.get("amount") if known_dict.get("amount") is not None else "0.00",
                currency=str(known_dict.get("currency") or "INR"),
            ),
            is_complete=bool(raw_summary.get("is_complete", len(unknown_categories) == 0)),
            unknown_count=int(raw_summary.get("unknown_count", len(unknown_categories))),
            unknown_categories=unknown_categories,
        )

    editorial_recommendations = _normalize_editorial_recommendations(
        proposal.get("editorial_recommendations")
    )
    excluded_candidates = [
        item
        for raw in (proposal.get("excluded_candidates") or [])
        if (item := _sanitize_place_item(raw)) is not None
    ]
    validated_candidates = [
        item
        for raw in (proposal.get("validated_candidates") or [])
        if (item := _sanitize_place_item(raw)) is not None
    ]
    discovered_places = [
        item
        for raw in (proposal.get("discovered_places") or [])
        if (item := _sanitize_place_item(raw)) is not None
    ]
    weather_advisories = _normalize_weather_advisories(proposal.get("weather_advisories"))
    weather_status = str(
        proposal.get("weather_status") or ("AVAILABLE" if weather_advisories else "UNAVAILABLE")
    )

    version = int(proposal.get("version") or trip.current_version)
    raw_diagnostics = proposal.get("route_diagnostics")
    route_diagnostics = (
        [str(item) for item in raw_diagnostics if item is not None]
        if isinstance(raw_diagnostics, list)
        else []
    )
    if raw_schedule and isinstance(raw_schedule.get("validation_message"), str):
        val_msg = raw_schedule["validation_message"].strip()
        if val_msg and val_msg not in route_diagnostics:
            route_diagnostics.append(val_msg)

    raw_route_id = proposal.get("route_id") or (route_data.get("route_id") if route_data else None)
    route_id = str(raw_route_id) if raw_route_id else None

    if proposal.get("route_status"):
        route_status: str | None = str(proposal["route_status"])
    elif raw_schedule is not None:
        if raw_schedule.get("is_valid") is False:
            route_status = "INFEASIBLE"
        elif raw_schedule.get("is_optimal"):
            route_status = "OPTIMAL"
        elif schedule and schedule.stops:
            route_status = "FEASIBLE"
        else:
            route_status = None
    else:
        route_status = None

    map_geojson = _build_map_geojson(
        proposal=proposal,
        raw_schedule=raw_schedule,
        route_data=route_data,
        schedule=schedule,
        route_id=route_id,
        route_status=route_status,
        version=version,
        route_diagnostics=route_diagnostics,
    )
    routing_status = (
        str(proposal["routing_status"])
        if proposal.get("routing_status")
        else ("OPTIMAL" if map_geojson is not None else "ROUTING_UNAVAILABLE")
    )

    timezone = str(
        proposal.get("timezone")
        or (brief_json.get("timezone") if isinstance(brief_json, dict) else None)
        or "Asia/Kolkata"
    )
    generated_at = (
        str(proposal["generated_at"])
        if proposal.get("generated_at") is not None
        else execution.updated_at.isoformat()
    )

    return TripItineraryResponse(
        trip_id=str(trip.id),
        version=version,
        state=str(proposal.get("state") or trip.state),
        status=str(proposal.get("status") or "ready_for_approval"),
        schedule=schedule,
        budget_summary=budget_summary,
        budget_lines=budget_lines,
        editorial_recommendations=editorial_recommendations,
        excluded_candidates=excluded_candidates,
        weather_advisories=weather_advisories,
        weather_status=weather_status,
        validated_candidates=validated_candidates,
        discovered_places=discovered_places,
        route_id=route_id,
        route_status=route_status,
        routing_status=routing_status,
        route_diagnostics=route_diagnostics,
        provider_diagnostics=_normalize_provider_diagnostics(proposal.get("provider_diagnostics")),
        map_geojson=map_geojson,
        timezone=timezone,
        generated_at=generated_at,
    )


# --- Route Handlers ---


@router.post("", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
async def create_trip(
    request: CreateTripRequest,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> TripResponse:
    """Creates a new Trip aggregate and persists its initial version (v1)."""
    async with uow:
        trip = Trip(owner_id=current_user.id, current_version=0, state=TripState.DRAFT)
        await uow.trips.save(trip)

        command_id = uuid.uuid4()
        version = await uow.trips.commit_version(
            trip_id=trip.id,
            expected_base_version=0,
            brief=request.brief,
            command_id=command_id,
        )
        await uow.commit()

    return TripResponse(
        id=trip.id,
        owner_id=trip.owner_id,
        current_version=version.version,
        state=trip.state,
        brief=version.brief,
    )


@router.get("/{trip_id}", response_model=TripResponse)
async def get_trip(
    trip_id: uuid.UUID,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> TripResponse:
    """Retrieves a Trip aggregate and its latest active brief snapshot."""
    async with uow:
        trip = await uow.trips.get_by_id(trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Trip {trip_id} not found",
            )
        version_snapshot = await uow.trips.get_version(trip_id, trip.current_version)

    return TripResponse(
        id=trip.id,
        owner_id=trip.owner_id,
        current_version=trip.current_version,
        state=trip.state,
        brief=version_snapshot.brief if version_snapshot else None,
    )


@router.post("/{trip_id}/brief", response_model=TripResponse)
async def update_trip_brief(
    trip_id: uuid.UUID,
    request: UpdateBriefRequest,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> TripResponse:
    """Updates the trip brief with atomic optimistic locking.

    Returns 409 Conflict if expected_base_version does not match current_version.
    Deduplicates repeated command_id requests idempotently.
    """
    async with uow:
        trip = await uow.trips.get_by_id(trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Trip {trip_id} not found",
            )

        try:
            version = await uow.trips.commit_version(
                trip_id=trip_id,
                expected_base_version=request.expected_base_version,
                brief=request.brief,
                command_id=request.command_id,
            )
            await uow.commit()
        except TripVersionConflictError as e:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(e),
            ) from e

    return TripResponse(
        id=trip.id,
        owner_id=trip.owner_id,
        current_version=version.version,
        state=trip.state,
        brief=version.brief,
    )


@router.post("/{trip_id}/plan", response_model=PlanJobResponse)
async def plan_trip(
    trip_id: uuid.UUID,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> PlanJobResponse:
    """Triggers end-to-end trip planning workflow and enqueues a durable job."""
    async with uow:
        trip = await uow.trips.get_by_id(trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Trip {trip_id} not found",
            )
        snapshot = await uow.trips.get_version(trip_id, trip.current_version)
        if not snapshot:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Trip {trip_id} has no valid brief snapshot",
            )

        job = Job(
            type="trip_planning",
            payload={"trip_id": str(trip_id), "version": trip.current_version},
            status=JobStatus.PENDING,
            idempotency_key=f"plan_{trip_id}_v{trip.current_version}",
        )
        enqueued_job = await uow.jobs.enqueue(job)
        await uow.commit()

    # Execute workflow graph
    workflow_state = {
        "trip_id": str(trip_id),
        "version": trip.current_version,
        "brief": snapshot.brief.model_dump(mode="json"),
    }
    result = await trip_planning_workflow.ainvoke(workflow_state)

    return PlanJobResponse(
        job_id=enqueued_job.id,
        trip_id=trip_id,
        version=trip.current_version,
        status="completed" if result.get("status") == "completed" else "failed",
        result=result.get("proposal"),
    )


@router.post(
    "/{trip_id}/plans",
    response_model=AcceptedJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def start_trip_plan(
    trip_id: uuid.UUID,
    request: PlanRequest,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> AcceptedJobResponse:
    """Accepts a trip planning job with owner-scoped idempotency reservation."""
    if not idempotency_key or not idempotency_key.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Idempotency-Key header is required for job acceptance.",
        )

    trip_stmt = select(TripModel).where(TripModel.id == trip_id)
    trip_res = await session.execute(trip_stmt)
    trip = trip_res.scalar_one_or_none()
    if not trip or trip.owner_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Trip {trip_id} not found",
        )

    version_stmt = select(TripVersionModel).where(
        TripVersionModel.trip_id == trip_id,
        TripVersionModel.version == trip.current_version,
    )
    version = (await session.execute(version_stmt)).scalar_one_or_none()
    if version is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Trip {trip_id} has no valid brief snapshot",
        )

    payload_dict = request.model_dump(mode="json")
    payload_dict.update(
        {
            "trip_id": str(trip_id),
            "version": trip.current_version,
            "brief": version.brief_json,
        }
    )
    response_json = await accept_composition_job(
        session=session,
        owner_id=current_user.id,
        operation=f"start_trip_plan:{trip_id}",
        idempotency_key=idempotency_key.strip(),
        payload=payload_dict,
        trip_id=trip_id,
    )
    return AcceptedJobResponse(**response_json)


@router.get("/{trip_id}/itinerary", response_model=TripItineraryResponse)
async def get_trip_itinerary(
    trip_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> TripItineraryResponse:
    """Retrieve the latest completed itinerary proposal for an owner-scoped trip."""
    trip = (
        await session.execute(select(TripModel).where(TripModel.id == trip_id))
    ).scalar_one_or_none()
    if trip is None or trip.owner_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Trip {trip_id} not found",
        )

    exec_stmt = (
        select(ExecutionModel)
        .where(
            ExecutionModel.trip_id == trip_id,
            ExecutionModel.owner_id == current_user.id,
            ExecutionModel.workflow.in_(_ITINERARY_WORKFLOWS),
        )
        .order_by(ExecutionModel.updated_at.desc(), ExecutionModel.created_at.desc())
    )
    executions = list((await session.execute(exec_stmt)).scalars().all())

    if any(execution.status in _ACTIVE_EXECUTION_STATUSES for execution in executions):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Trip planning is in progress.",
        )

    completed_inspected = 0
    for execution in executions:
        if execution.status not in _COMPLETED_ITINERARY_STATUSES:
            continue
        completed_inspected += 1
        plan_payload = await _load_trip_plan(execution.id, execution.workflow)
        if isinstance(plan_payload, dict) and isinstance(plan_payload.get("travel_plan"), dict):
            version_row = (
                await session.execute(
                    select(TripVersionModel).where(
                        TripVersionModel.trip_id == trip_id,
                        TripVersionModel.version == trip.current_version,
                    )
                )
            ).scalar_one_or_none()
            brief_json = version_row.brief_json if version_row is not None else None
            return _build_itinerary_response(
                trip=trip,
                brief_json=brief_json,
                execution=execution,
                plan_payload=plan_payload,
            )
        if completed_inspected >= _MAX_COMPLETED_EXECUTIONS_TO_INSPECT:
            break

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"No completed itinerary found for trip {trip_id}",
    )
