"""Support and contact inquiries route."""

from __future__ import annotations

import logging
import re
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field

from middleware.rate_limit import public_request_rate_limiter

logger = logging.getLogger(__name__)

_CONTROL_CHARS_RE = re.compile(r"[\r\n\x00-\x1f\x7f]")


def _sanitize_log(value: str) -> str:
    return _CONTROL_CHARS_RE.sub(" ", value).strip()


router = APIRouter(
    prefix="/api/v1/support",
    tags=["support"],
    dependencies=[Depends(public_request_rate_limiter)],
)


class ContactInquiryRequest(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    inquiry_type: str = Field(default="Bespoke Corridor Curation", max_length=80)
    corridor: str | None = Field(default=None, max_length=100)
    message: str = Field(..., min_length=10, max_length=5000)


class ContactInquiryResponse(BaseModel):
    inquiry_id: uuid.UUID
    status: str = "received"
    received_at: datetime
    message: str


@router.post(
    "/inquiries",
    status_code=status.HTTP_201_CREATED,
    response_model=ContactInquiryResponse,
)
async def submit_contact_inquiry(
    request: ContactInquiryRequest,
) -> ContactInquiryResponse:
    """Ingests a verified traveler or supplier contact inquiry."""
    inquiry_id = uuid.uuid4()
    received_at = datetime.now(UTC)

    logger.info(
        "Contact inquiry received: id=%s type='%s'",
        inquiry_id,
        _sanitize_log(request.inquiry_type),
    )

    return ContactInquiryResponse(
        inquiry_id=inquiry_id,
        status="received",
        received_at=received_at,
        message="Your inquiry has been logged. Our concierge desk will respond within 24–48 business hours.",
    )
