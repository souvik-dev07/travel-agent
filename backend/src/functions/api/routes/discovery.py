"""Public media discovery API."""

from __future__ import annotations

import json
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile, status
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from config.db import get_session
from functions.api.schemas import (
    AcceptedJobResponse,
    MediaDiscoveryRequest,
    MediaTripSeed,
    Product,
    RouteRequest,
)
from functions.api.service import accept_composition_job, load_owned_trip_context
from functions.media_extractor.upload import (
    MAX_UPLOAD_BYTES,
    UploadTooLargeError,
    delete_staged_upload,
    stage_uploaded_media,
)
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter

router = APIRouter(prefix="/api/v1/discovery", tags=["discovery"])

_UPLOAD_CHUNK_BYTES = 1024 * 1024  # 1 MiB


async def _attach_downstream_product_context(
    *,
    session: AsyncSession,
    owner_id: UUID,
    products: list[Product],
    payload: dict[str, Any],
    trip_id: UUID | None,
    trip_seed: MediaTripSeed | None,
    route_request: RouteRequest | None,
) -> None:
    if Product.TRAVEL in products:
        if trip_id is not None:
            version, brief = await load_owned_trip_context(session, trip_id, owner_id)
            payload.update({"trip_id": str(trip_id), "version": version, "brief": brief})
        elif trip_seed is not None:
            payload["trip_seed"] = trip_seed.model_dump(mode="json")
        else:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="trip_id or trip_seed is required when travel is selected.",
            )
    elif Product.ROUTE in products and route_request is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="route_request is required when route is selected without travel.",
        )


def _require_idempotency_key(idempotency_key: str | None) -> str:
    if not idempotency_key or not idempotency_key.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Idempotency-Key header is required for job acceptance.",
        )
    return idempotency_key.strip()


@router.post(
    "/media",
    response_model=AcceptedJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def discover_media(
    request: MediaDiscoveryRequest,
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    _: Annotated[None, Depends(public_request_rate_limiter)] = None,
) -> AcceptedJobResponse:
    """Queue media discovery and only the additional products explicitly selected."""
    key = _require_idempotency_key(idempotency_key)
    payload = request.model_dump(mode="json", exclude_none=True)
    payload["media_url"] = str(request.media_url)
    await _attach_downstream_product_context(
        session=session,
        owner_id=current_user.id,
        products=request.products,
        payload=payload,
        trip_id=request.trip_id,
        trip_seed=request.trip_seed,
        route_request=request.route_request,
    )

    response = await accept_composition_job(
        session=session,
        owner_id=current_user.id,
        operation="discover_media",
        idempotency_key=key,
        payload=payload,
        trip_id=request.trip_id if Product.TRAVEL in request.products else None,
    )
    return AcceptedJobResponse(**response)


@router.post(
    "/media/upload",
    response_model=AcceptedJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def discover_media_upload(
    session: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[AuthenticatedUser, Depends(get_current_user)],
    file: Annotated[UploadFile, File(...)],
    products: Annotated[str, Form()] = '["media"]',
    trip_id: Annotated[str | None, Form()] = None,
    trip_seed: Annotated[str | None, Form()] = None,
    route_request: Annotated[str | None, Form()] = None,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    _: Annotated[None, Depends(public_request_rate_limiter)] = None,
) -> AcceptedJobResponse:
    """Queue media discovery from an uploaded video/image clip and selected downstream products."""
    key = _require_idempotency_key(idempotency_key)

    try:
        raw_products = json.loads(products)
        if not isinstance(raw_products, list) or not raw_products:
            raise ValueError("products must be a non-empty list")
        parsed_products = [Product(item) for item in raw_products]
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid products form field: {exc}",
        ) from exc

    parsed_trip_id: UUID | None = None
    if trip_id is not None and trip_id.strip():
        try:
            parsed_trip_id = UUID(trip_id.strip())
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="trip_id must be a valid UUID.",
            ) from exc

    parsed_trip_seed: MediaTripSeed | None = None
    if trip_seed is not None and trip_seed.strip():
        try:
            parsed_trip_seed = MediaTripSeed.model_validate_json(trip_seed)
        except ValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=exc.errors(),
            ) from exc

    parsed_route_request: RouteRequest | None = None
    if route_request is not None and route_request.strip():
        try:
            parsed_route_request = RouteRequest.model_validate_json(route_request)
        except ValidationError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=exc.errors(),
            ) from exc

    chunks: list[bytes] = []
    total_read = 0
    while True:
        chunk = await file.read(_UPLOAD_CHUNK_BYTES)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Uploaded media file exceeds the 50 MiB size limit.",
            )
        chunks.append(chunk)
    raw_bytes = b"".join(chunks)

    try:
        upload_id, safe_filename = stage_uploaded_media(
            raw_bytes,
            filename=file.filename,
            content_type=file.content_type,
        )
    except UploadTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    payload: dict[str, Any] = {
        "products": [p.value for p in parsed_products],
        "uploaded_media_id": upload_id,
        "uploaded_filename": safe_filename,
        "media_url": f"upload://{safe_filename}",
    }
    if parsed_route_request is not None:
        payload["route_request"] = parsed_route_request.model_dump(mode="json")

    try:
        await _attach_downstream_product_context(
            session=session,
            owner_id=current_user.id,
            products=parsed_products,
            payload=payload,
            trip_id=parsed_trip_id,
            trip_seed=parsed_trip_seed,
            route_request=parsed_route_request,
        )
        response = await accept_composition_job(
            session=session,
            owner_id=current_user.id,
            operation="discover_media",
            idempotency_key=key,
            payload=payload,
            trip_id=parsed_trip_id if Product.TRAVEL in parsed_products else None,
        )
    except Exception:
        delete_staged_upload(upload_id)
        raise

    return AcceptedJobResponse(**response)
