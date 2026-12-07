"""FastAPI routes for orchestrator job status, timeline polling, and cancellation."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any

import sqlalchemy as sa
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from config.db import get_session
from functions.orchestrator.execution.cancellation import cancel_execution
from functions.orchestrator.execution.job_events import get_job_events
from functions.orchestrator.execution.models import ExecutionModel, TaskModel
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter

router = APIRouter(
    prefix="/api/v1/jobs",
    tags=["jobs"],
    dependencies=[Depends(public_request_rate_limiter)],
)


class JobEventDTO(BaseModel):
    """Client-safe timeline event DTO."""

    id: uuid.UUID
    sequence: int
    event_type: str
    safe_payload: dict[str, Any]
    timestamp: datetime


class JobStatusResponse(BaseModel):
    """Job status, progress, and timeline polling response conforming to API.md."""

    job_id: uuid.UUID
    status: str
    context_version: int
    progress: dict[str, Any] = Field(default_factory=dict)
    missing_inputs: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    error: dict[str, Any] | None = None
    result_available: bool = False
    result: dict[str, Any] | None = None
    retry_after_seconds: int = 0
    timeline: list[JobEventDTO] = Field(default_factory=list)
    next_cursor: str | None = None


class JobEventsPageResponse(BaseModel):
    """Paginated timeline events response conforming to API.md."""

    events: list[JobEventDTO]
    next_cursor: str | None = None


class CancelJobRequest(BaseModel):
    """Optional payload for job cancellation."""

    reason: str | None = Field(default="User cancellation request", max_length=255)


class CancelJobResponse(BaseModel):
    """Cancellation confirmation response."""

    job_id: uuid.UUID
    status: str
    cancelled: bool


def _as_mapping(value: Any) -> dict[str, Any]:
    """Convert a Pydantic model or mapping into a shallow dict, or return empty dict."""
    if hasattr(value, "model_dump"):
        dumped = value.model_dump(mode="json")
        return dumped if isinstance(dumped, dict) else {}
    if isinstance(value, dict):
        return dict(value)
    return {}


def _sanitize_media_candidate(raw: Any) -> dict[str, Any] | None:
    """Extract client-safe fields from a LocationCandidate dict or model."""
    data = _as_mapping(raw)
    name = data.get("name")
    if not isinstance(name, str) or not name.strip():
        return None
    matched_clues = [
        str(clue) for clue in data.get("matched_clues", []) if isinstance(clue, str) and clue.strip()
    ]
    return {
        "candidate_id": str(data["candidate_id"]) if data.get("candidate_id") else None,
        "name": name,
        "locality": data.get("locality"),
        "state": data.get("state"),
        "country": data.get("country") or "India",
        "latitude": data.get("latitude"),
        "longitude": data.get("longitude"),
        "confidence": float(data.get("confidence", 0.0) or 0.0),
        "match_type": data.get("match_type") or "fused",
        "matched_clues": matched_clues,
        "explanation": str(data.get("explanation") or ""),
    }


def _sanitize_verified_place(raw: Any) -> dict[str, Any] | None:
    """Extract client-safe fields from a VerifiedPlace dict or model."""
    data = _as_mapping(raw)
    primary_name = data.get("primary_name")
    if not isinstance(primary_name, str) or not primary_name.strip():
        return None
    corroborating = [
        str(clue)
        for clue in data.get("corroborating_evidence", [])
        if isinstance(clue, str) and clue.strip()
    ]
    return {
        "primary_name": primary_name,
        "locality": data.get("locality") or "India",
        "latitude": data.get("latitude"),
        "longitude": data.get("longitude"),
        "confidence": float(data.get("confidence", 0.0) or 0.0),
        "verification_status": str(data.get("verification_status") or "verified"),
        "corroborating_evidence": corroborating,
    }


def _extract_media_result(media_output: Any) -> dict[str, Any] | None:
    """Build client-safe media discovery payload without exposing raw private transcripts."""
    if not isinstance(media_output, dict) or not media_output:
        return None

    verified_places = [
        item
        for raw in media_output.get("verified_places", [])
        if (item := _sanitize_verified_place(raw)) is not None
    ]

    location_graph = _as_mapping(media_output.get("location_graph"))
    candidates = [
        item
        for raw in location_graph.get("candidates", [])
        if (item := _sanitize_media_candidate(raw)) is not None
    ]
    ambiguous_locations = [
        item
        for raw in location_graph.get("ambiguous_locations", [])
        if (item := _sanitize_media_candidate(raw)) is not None
    ]
    inaccessible_locations = [
        item
        for raw in location_graph.get("inaccessible_locations", [])
        if (item := _sanitize_media_candidate(raw)) is not None
    ]

    analyzed = _as_mapping(media_output.get("analyzed"))
    raw_uncertainty = _as_mapping(analyzed.get("uncertainty"))
    uncertainty_flags = {
        "asr_low_confidence": bool(raw_uncertainty.get("asr_low_confidence", False)),
        "ocr_sparse": bool(raw_uncertainty.get("ocr_sparse", False)),
        "visual_ambiguous": bool(raw_uncertainty.get("visual_ambiguous", False)),
        "duration_mismatch": bool(raw_uncertainty.get("duration_mismatch", False)),
    }

    planning_state = media_output.get("planning_state")
    planning_reason = media_output.get("planning_reason")
    planning_message = media_output.get("planning_message")
    resolved_destination_source = media_output.get("resolved_destination_source")

    if planning_state == "needs_destination_selection" and isinstance(planning_message, str) and planning_message.strip():
        discovery_status = "ambiguous" if (ambiguous_locations or candidates) else "insufficient_evidence"
        summary = planning_message.strip()
    elif verified_places:
        discovery_status = "verified"
        summary = (
            f"{len(verified_places)} verified "
            f"location{'s' if len(verified_places) != 1 else ''} found."
        )
    elif ambiguous_locations:
        discovery_status = "ambiguous"
        summary = (
            f"{len(ambiguous_locations)} ambiguous location "
            f"candidate{'s' if len(ambiguous_locations) != 1 else ''} found; "
            "more evidence is needed to verify."
        )
    elif candidates:
        discovery_status = "insufficient_evidence"
        summary = (
            f"Captions produced {len(candidates)} candidate "
            f"location{'s' if len(candidates) != 1 else ''}, "
            "but evidence was insufficient to independently verify them."
        )
    elif inaccessible_locations:
        discovery_status = "inaccessible"
        summary = "Detected locations appear inaccessible or outside supported verification bounds."
    else:
        discovery_status = "insufficient_evidence"
        summary = "No verifiable location clues were extracted from the linked media."

    extracted_media: dict[str, Any] = {
        "status": discovery_status,
        "summary": summary,
        "source_url": media_output.get("url") if isinstance(media_output.get("url"), str) else None,
        "verified_places": verified_places,
        "candidates": candidates,
        "ambiguous_locations": ambiguous_locations,
        "inaccessible_locations": inaccessible_locations,
        "uncertainty_flags": uncertainty_flags,
    }
    if isinstance(planning_state, str) and planning_state:
        extracted_media["planning_state"] = planning_state
    if isinstance(planning_reason, str) and planning_reason:
        extracted_media["planning_reason"] = planning_reason
    if isinstance(planning_message, str) and planning_message:
        extracted_media["planning_message"] = planning_message
    if isinstance(resolved_destination_source, str) and resolved_destination_source:
        extracted_media["resolved_destination_source"] = resolved_destination_source
    return extracted_media


def _extract_trip_plan(state: Any) -> dict[str, Any] | None:
    values = getattr(state, "values", {})
    direct_proposal = values.get("proposal") if isinstance(values, dict) else None
    if isinstance(direct_proposal, dict):
        return {"travel_plan": direct_proposal, "destination_source": "trip_brief"}
    outputs = values.get("product_outputs", {}) if isinstance(values, dict) else {}
    travel = outputs.get("travel", {}) if isinstance(outputs, dict) else {}
    proposal = travel.get("proposal") if isinstance(travel, dict) else None
    result: dict[str, Any] = {}
    if isinstance(proposal, dict):
        result.update(
            {
                "travel_plan": proposal,
                "destination_source": travel.get("destination_source", "trip_brief"),
            }
        )
    route = outputs.get("route", {}) if isinstance(outputs, dict) else {}
    optimized_route = route.get("optimized_route") if isinstance(route, dict) else None
    if optimized_route is not None:
        if hasattr(optimized_route, "model_dump"):
            result["route"] = optimized_route.model_dump(mode="json")
        elif isinstance(optimized_route, dict):
            result["route"] = optimized_route
    media = outputs.get("media") if isinstance(outputs, dict) else None
    media_result = _extract_media_result(media)
    if media_result is not None:
        result["media"] = media_result
    return result or None


async def _load_active_stage(job_id: uuid.UUID, workflow: str) -> str:
    default_stage = "analyzing_media" if workflow == "API_COMPOSITION" else "building_itinerary"
    if workflow != "API_COMPOSITION":
        return default_stage
    try:
        from config.db import get_session_factory
        from functions.api.service import build_api_composition_workflow
        from functions.orchestrator.execution.checkpointer import TransactionBoundCheckpointer

        checkpointer = TransactionBoundCheckpointer(session_factory=get_session_factory())
        graph = build_api_composition_workflow(checkpointer=checkpointer)
        state = await graph.aget_state({"configurable": {"thread_id": str(job_id)}})
        values = getattr(state, "values", None)
        if isinstance(values, dict):
            stage_val = values.get("current_stage")
            if isinstance(stage_val, str):
                return stage_val
    except Exception:
        pass
    return default_stage


async def _load_trip_plan(job_id: uuid.UUID, workflow: str) -> dict[str, Any] | None:
    from config.db import get_session_factory
    from functions.orchestrator.execution.checkpointer import TransactionBoundCheckpointer

    checkpointer = TransactionBoundCheckpointer(session_factory=get_session_factory())
    if workflow == "API_COMPOSITION":
        from functions.api.service import build_api_composition_workflow

        graph = build_api_composition_workflow(checkpointer=checkpointer)
    else:
        from functions.orchestrator.graphs.trip_planner.graph import (
            compile_trip_planning_workflow,
        )

        graph = compile_trip_planning_workflow(checkpointer=checkpointer)
    state = await graph.aget_state({"configurable": {"thread_id": str(job_id)}})
    return _extract_trip_plan(state)


def _safe_failure_message(events: list[Any]) -> str | None:
    safe_prefixes = (
        "This YouTube video has no publicly accessible captions.",
        "This YouTube video has no readable public captions.",
        "This YouTube video is age-restricted",
        "This YouTube live stream has not started yet.",
        "This YouTube video is unavailable.",
        "YouTube captions could not be accessed from this server.",
        "YouTube oEmbed",
        "TranscriptAPI authentication failed",
        "TranscriptAPI credits are exhausted",
        "TranscriptAPI returned a malformed",
        "TranscriptAPI request failed",
        "TranscriptAPI request timed out",
        "Media URL hostname is not on the configured allowlist.",
        "MEDIA_ALLOWED_HOSTS must be configured before media downloads.",
        "Unresolved location coordinates:",
        "Nominatim geocoding",
        "Route optimizer did not produce",
        "Trip planning workflow did not complete.",
        "Media discovery could not resolve",
        "Itinerary synthesis failed",
        "AWS media analysis ",
        "AWS_MEDIA_BUCKET is required",
        "Local free OCR requires ",
        "Local free ASR requires ",
        "FFmpeg binary not detected",
        "FFprobe binary not detected",
        "FFmpeg extraction failed:",
        "FFmpeg frame extraction failed:",
        "Media extraction failed:",
        "Media duration ",
        "Media size ",
        "Staged uploaded media ",
    )
    for event in reversed(events):
        if event.event_type != "EXECUTION_FAILED":
            continue
        reason = event.safe_payload.get("reason")
        if isinstance(reason, str) and reason.startswith(safe_prefixes):
            return reason[:300]
    return None


@router.get("/{job_id}", response_model=JobStatusResponse)
async def get_job_status(
    job_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    cursor: Annotated[
        int | None, Query(description="Sequence cursor for timeline pagination")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100, description="Max timeline events to return")] = 50,
) -> JobStatusResponse:
    """Retrieves owner-scoped job status, progress, and initial timeline events."""
    exec_stmt = select(ExecutionModel).where(ExecutionModel.id == job_id)
    execution = (await session.execute(exec_stmt)).scalar_one_or_none()

    if execution is None or execution.owner_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {job_id} not found",
        )

    # Compute task progress counts
    task_counts_stmt = select(
        sa.func.count(TaskModel.id).label("total"),
        sa.func.count(TaskModel.id).filter(TaskModel.status == "COMPLETED").label("completed"),
        sa.func.count(TaskModel.id).filter(TaskModel.status == "FAILED").label("failed"),
    ).where(TaskModel.execution_id == job_id)
    counts = (await session.execute(task_counts_stmt)).first()
    total_tasks = counts.total if counts else 0
    completed_tasks = counts.completed if counts else 0
    failed_tasks = counts.failed if counts else 0

    progress: dict[str, Any] = {
        "tasks_total": total_tasks,
        "tasks_completed": completed_tasks,
        "tasks_failed": failed_tasks,
        "workflow": execution.workflow,
    }

    # Fetch timeline events
    events, next_seq = await get_job_events(
        session, execution_id=job_id, cursor=cursor, limit=limit
    )
    event_dtos = [
        JobEventDTO(
            id=e.id,
            sequence=e.sequence,
            event_type=e.event_type,
            safe_payload=e.safe_payload,
            timestamp=e.timestamp,
        )
        for e in events
    ]

    is_active = execution.status in ("CREATED", "RUNNING", "WAITING_TASKS", "WAITING_USER")
    retry_after = 5 if is_active else 0
    result_available = execution.status == "SUCCEEDED"
    result: dict[str, Any] | None = None
    if execution.workflow in ("API_COMPOSITION", "TRAVEL") and execution.status in (
        "SUCCEEDED",
        "PARTIAL",
        "FAILED",
    ):
        try:
            result = await _load_trip_plan(job_id, execution.workflow)
        except Exception:
            if execution.status != "FAILED":
                raise
            result = None

    if execution.status == "FAILED":
        progress["stage"] = "failed"
        if isinstance(result, dict):
            if "travel_plan" in result:
                progress["failed_stage"] = "optimizing_route"
            elif "media" in result:
                progress["failed_stage"] = "building_itinerary"
            else:
                progress["failed_stage"] = "analyzing_media"
        else:
            progress["failed_stage"] = (
                "analyzing_media"
                if execution.workflow == "API_COMPOSITION"
                else "building_itinerary"
            )
    elif execution.status == "CANCELLED":
        progress["stage"] = "cancelled"
    elif execution.status == "SUCCEEDED":
        progress["stage"] = "ready"
    elif execution.status == "PARTIAL":
        media_state = (
            result.get("media", {}).get("planning_state")
            if isinstance(result, dict) and isinstance(result.get("media"), dict)
            else None
        )
        progress["stage"] = (
            "needs_destination_selection"
            if media_state == "needs_destination_selection"
            else "partial"
        )
    elif execution.workflow == "API_COMPOSITION":
        progress["stage"] = await _load_active_stage(job_id, execution.workflow)
    else:
        progress["stage"] = "building_itinerary"

    error_info = None
    if execution.status == "FAILED":
        error_info = {
            "code": "EXECUTION_FAILED",
            "message": _safe_failure_message(events)
            or "Workflow execution failed or deadline exceeded",
        }

    return JobStatusResponse(
        job_id=execution.id,
        status=execution.status,
        context_version=execution.context_version,
        progress=progress,
        missing_inputs=[],
        warnings=[],
        error=error_info,
        result_available=result_available or result is not None,
        result=result,
        retry_after_seconds=retry_after,
        timeline=event_dtos,
        next_cursor=str(next_seq) if next_seq is not None else None,
    )


@router.get("/{job_id}/events", response_model=JobEventsPageResponse)
async def get_job_timeline_events(
    job_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    cursor: Annotated[
        int | None, Query(description="Sequence cursor for timeline pagination")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100, description="Max timeline events to return")] = 50,
) -> JobEventsPageResponse:
    """Retrieves paginated timeline events for an execution."""
    exec_stmt = select(ExecutionModel).where(ExecutionModel.id == job_id)
    execution = (await session.execute(exec_stmt)).scalar_one_or_none()

    if execution is None or execution.owner_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {job_id} not found",
        )

    events, next_seq = await get_job_events(
        session, execution_id=job_id, cursor=cursor, limit=limit
    )
    event_dtos = [
        JobEventDTO(
            id=e.id,
            sequence=e.sequence,
            event_type=e.event_type,
            safe_payload=e.safe_payload,
            timestamp=e.timestamp,
        )
        for e in events
    ]

    return JobEventsPageResponse(
        events=event_dtos,
        next_cursor=str(next_seq) if next_seq is not None else None,
    )


@router.post("/{job_id}/cancel", response_model=CancelJobResponse)
async def cancel_job(
    job_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    request: CancelJobRequest | None = None,
) -> CancelJobResponse:
    """Cancels a pending or running job with owner verification and Transaction 8 fencing."""
    reason = request.reason if request and request.reason else "User cancellation request"

    execution, was_cancelled = await cancel_execution(
        session,
        execution_id=job_id,
        owner_id=current_user.id,
        reason=reason,
    )

    if execution is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job {job_id} not found",
        )

    await session.commit()

    return CancelJobResponse(
        job_id=execution.id,
        status=execution.status,
        cancelled=was_cancelled,
    )
