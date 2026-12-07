"""FastAPI routes for trip exports and artifact downloads."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import tempfile
import uuid
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from config.db import get_session_factory
from contracts.artifacts import Artifact, ArtifactStatus
from contracts.jobs import Job, JobStatus
from functions.api.repository import SqlAlchemyUnitOfWork, UnitOfWorkPort
from functions.api.service import PdfExportService
from functions.orchestrator.execution.models import ExecutionModel
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter

logger = logging.getLogger(__name__)


def _artifact_storage_dir() -> Path:
    raw = os.getenv("ARTIFACT_STORAGE_DIR") or str(Path(tempfile.gettempdir()) / "swena_artifacts")
    return Path(raw).resolve()


async def _load_latest_travel_plan(trip_id: uuid.UUID) -> dict[str, Any] | None:
    try:
        session_factory = get_session_factory()
        async with session_factory() as session:
            stmt = (
                select(ExecutionModel)
                .where(
                    ExecutionModel.trip_id == trip_id,
                    ExecutionModel.status == "COMPLETED",
                )
                .order_by(ExecutionModel.updated_at.desc())
                .limit(1)
            )
            execution = (await session.execute(stmt)).scalar_one_or_none()
            if execution is None:
                return None
        from functions.api.routes.jobs import _load_trip_plan

        plan_payload = await _load_trip_plan(execution.id, execution.workflow)
        if isinstance(plan_payload, dict) and isinstance(plan_payload.get("travel_plan"), dict):
            return dict(plan_payload["travel_plan"])
    except Exception:
        logger.debug("Unable to load travel plan for trip %s export", trip_id, exc_info=True)
    return None

router = APIRouter(
    prefix="/api/v1",
    tags=["exports"],
    dependencies=[Depends(public_request_rate_limiter)],
)


def get_uow() -> UnitOfWorkPort:
    return SqlAlchemyUnitOfWork(get_session_factory())


UowDep = Annotated[UnitOfWorkPort, Depends(get_uow)]


class ExportTripRequest(BaseModel):
    trip_version: int = Field(default=1, ge=1)
    format: str = Field(default="pdf", pattern="^(pdf|json)$")


class ExportJobResponse(BaseModel):
    artifact_id: uuid.UUID
    job_id: uuid.UUID
    status: str
    trip_id: uuid.UUID
    trip_version: int


class ArtifactResponse(BaseModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    trip_version: int
    object_key: str
    status: str
    content_type: str
    size_bytes: int | None = None
    download_url: str | None = None


class CancelJobResponse(BaseModel):
    job_id: uuid.UUID
    status: str
    cancelled: bool


@router.post(
    "/trips/{trip_id}/exports",
    response_model=ExportJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def request_trip_export(
    trip_id: uuid.UUID,
    request: ExportTripRequest,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> ExportJobResponse:
    """Enqueues an asynchronous export job and returns pending artifact tracking tokens."""
    async with uow:
        trip = await uow.trips.get_by_id(trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Trip {trip_id} not found",
            )

        snapshot = await uow.trips.get_version(trip_id, request.trip_version)
        if not snapshot:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Trip {trip_id} version {request.trip_version} does not exist",
            )

        artifact_id = uuid.uuid4()
        object_key = (
            f"trips/{trip_id}/v{request.trip_version}/itinerary_{artifact_id}.{request.format}"
        )

        travel_plan = await _load_latest_travel_plan(trip_id)
        if request.format == "pdf":
            file_bytes = await asyncio.to_thread(
                PdfExportService.generate_pdf,
                trip_id=trip_id,
                version=request.trip_version,
                brief=snapshot.brief,
                travel_plan=travel_plan,
            )
            content_type = "application/pdf"
        else:
            export_doc = {
                "trip_id": str(trip_id),
                "version": request.trip_version,
                "brief": snapshot.brief.model_dump(mode="json"),
                "travel_plan": travel_plan,
            }
            file_bytes = json.dumps(export_doc, indent=2, default=str).encode("utf-8")
            content_type = "application/json"

        storage_dir = _artifact_storage_dir()
        storage_dir.mkdir(parents=True, exist_ok=True)
        artifact_path = (storage_dir / f"{artifact_id}.{request.format}").resolve()
        if not artifact_path.is_relative_to(storage_dir):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid artifact path",
            )
        artifact_path.write_bytes(file_bytes)

        download_url = f"/api/v1/artifacts/{artifact_id}/download"
        artifact = Artifact(
            id=artifact_id,
            trip_id=trip_id,
            trip_version=request.trip_version,
            object_key=object_key,
            status=ArtifactStatus.COMPLETED,
            content_type=content_type,
            size_bytes=len(file_bytes),
            download_url=download_url,
        )
        await uow.artifacts.save(artifact)

        job = Job(
            type="export_itinerary",
            payload={
                "trip_id": str(trip_id),
                "version": request.trip_version,
                "artifact_id": str(artifact_id),
                "format": request.format,
            },
            status=JobStatus.COMPLETED,
            idempotency_key=f"export_{trip_id}_v{request.trip_version}_{artifact_id}",
        )
        enqueued_job = await uow.jobs.enqueue(job)
        await uow.commit()

    return ExportJobResponse(
        artifact_id=artifact_id,
        job_id=enqueued_job.id,
        status="completed",
        trip_id=trip_id,
        trip_version=request.trip_version,
    )


@router.get("/artifacts/{artifact_id}", response_model=ArtifactResponse)
async def get_artifact(
    artifact_id: uuid.UUID,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> ArtifactResponse:
    """Fetches status and metadata of an exported artifact."""
    async with uow:
        artifact = await uow.artifacts.get_by_id(artifact_id)
        if not artifact:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Artifact {artifact_id} not found",
            )
        trip = await uow.trips.get_by_id(artifact.trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Artifact {artifact_id} not found",
            )

    return ArtifactResponse(
        id=artifact.id,
        trip_id=artifact.trip_id,
        trip_version=artifact.trip_version,
        object_key=artifact.object_key,
        status=artifact.status.value,
        content_type=artifact.content_type,
        size_bytes=artifact.size_bytes,
        download_url=artifact.download_url,
    )


@router.get("/artifacts/{artifact_id}/download")
async def download_artifact(
    artifact_id: uuid.UUID,
    uow: UowDep,
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
) -> FileResponse:
    """Downloads the generated artifact file."""
    async with uow:
        artifact = await uow.artifacts.get_by_id(artifact_id)
        if not artifact:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Artifact {artifact_id} not found",
            )
        trip = await uow.trips.get_by_id(artifact.trip_id)
        if not trip or trip.owner_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Artifact {artifact_id} not found",
            )
        if artifact.status != ArtifactStatus.COMPLETED:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Artifact {artifact_id} is not yet ready (current status: {artifact.status.value})",
            )

    ext = "json" if artifact.content_type == "application/json" else "pdf"
    storage_dir = _artifact_storage_dir()
    file_path = (storage_dir / f"{artifact_id}.{ext}").resolve()
    if not file_path.is_relative_to(storage_dir):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid artifact path",
        )
    if not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Artifact file payload not found in storage",
        )

    return FileResponse(
        path=file_path,
        media_type=artifact.content_type,
        filename=f"SWENA_Itinerary_Trip_{artifact.trip_id}_v{artifact.trip_version}.{ext}",
    )
