"""Domain models for Trips, TripBrief, Versioning, and Concurrency.

Enforces:
- Version tracking with optimistic concurrency checks.
- TripBrief validation (date ranges, positive passenger counts, derived total_days).
- Deduplication of commands by command_id.
"""

from __future__ import annotations

import math
import uuid
from datetime import UTC, date, datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from contracts.money import Money

PLACEHOLDER_INDIA_LAT = 20.5937
PLACEHOLDER_INDIA_LNG = 78.9629
PLACEHOLDER_COORD_EPSILON = 0.001


class UnresolvedLocationError(ValueError):
    """Raised when origin or destination coordinates are missing or placeholder fallbacks."""


def is_placeholder_coordinates(lat: Any, lng: Any, confidence: Any = None) -> bool:
    """Return True when coordinates are missing, unverified (confidence=0), or placeholder centroid."""
    if confidence is not None:
        try:
            if float(confidence) == 0.0:
                return True
        except (TypeError, ValueError):
            pass
    if lat is None or lng is None:
        return True
    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except (TypeError, ValueError, OverflowError):
        return True
    if math.isnan(lat_f) or math.isnan(lng_f) or math.isinf(lat_f) or math.isinf(lng_f):
        return True
    return (
        abs(lat_f - PLACEHOLDER_INDIA_LAT) < PLACEHOLDER_COORD_EPSILON
        and abs(lng_f - PLACEHOLDER_INDIA_LNG) < PLACEHOLDER_COORD_EPSILON
    )


class TripState(StrEnum):
    DRAFT = "draft"
    PLANNING = "planning"
    PROPOSED = "proposed"
    APPROVED = "approved"
    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class TransportMode(StrEnum):
    FLIGHT = "flight"
    TRAIN = "train"
    BUS = "bus"
    CAR_PETROL = "car_petrol"
    MOTORCYCLE_PETROL = "motorcycle_petrol"
    WALKING = "walking"
    BICYCLE = "bicycle"


class DestinationPoint(BaseModel):
    """Destination stop requested in brief."""

    model_config = ConfigDict(frozen=True)

    name: str
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    provider_place_id: str | None = None
    stay_days: int = Field(default=1, ge=1)


class TripBrief(BaseModel):
    """Canonical versioned travel brief contract."""

    model_config = ConfigDict(frozen=True)

    origin_name: str
    origin_lat: float = Field(..., ge=-90.0, le=90.0)
    origin_lng: float = Field(..., ge=-180.0, le=180.0)
    destinations: list[DestinationPoint] = Field(..., min_length=1)
    start_date: date
    end_date: date
    adults: int = Field(default=1, ge=1)
    child_ages: list[int] = Field(default_factory=list)
    rooms: int = Field(default=1, ge=1)
    target_budget: Money | None = None
    preferred_modes: list[TransportMode] = Field(default_factory=lambda: [TransportMode.CAR_PETROL])
    dietary_preferences: list[str] = Field(default_factory=list)
    accessibility_requirements: list[str] = Field(default_factory=list)
    hard_constraints: list[str] = Field(default_factory=list)

    @field_validator("end_date")
    @classmethod
    def validate_date_range(cls, v: date, info: object) -> date:
        data = getattr(info, "data", {})
        start = data.get("start_date")
        if start and v < start:
            raise ValueError(f"end_date ({v}) cannot precede start_date ({start})")
        return v

    @model_validator(mode="after")
    def validate_origin_coordinates(self) -> TripBrief:
        if is_placeholder_coordinates(self.origin_lat, self.origin_lng):
            origin_label = self.origin_name.strip() or "Origin"
            raise ValueError(
                f"Unresolved location coordinates: origin '{origin_label}' could not be resolved."
            )
        return self

    @property
    def total_days(self) -> int:
        """Derived calendar days inclusive."""
        return (self.end_date - self.start_date).days + 1


class TripVersion(BaseModel):
    """Immutable snapshot of a Trip at a specific version."""

    model_config = ConfigDict(frozen=True)

    trip_id: uuid.UUID
    version: int = Field(..., ge=1)
    brief: TripBrief
    command_id: uuid.UUID
    schema_version: int = 1
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class Trip(BaseModel):
    """Trip aggregate root."""

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    owner_id: uuid.UUID
    current_version: int = Field(default=0, ge=0)
    state: TripState = Field(default=TripState.DRAFT)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    def advance_version(self, expected_base_version: int) -> int:
        """Validates optimistic locking constraint and increments version."""
        if self.current_version != expected_base_version:
            raise ValueError(
                f"Version conflict: current version is {self.current_version}, expected {expected_base_version}"
            )
        self.current_version += 1
        self.updated_at = datetime.now(UTC)
        return self.current_version


class TripDelta(BaseModel):
    """Immutable proposal delta applying changes on top of a base version."""

    model_config = ConfigDict(frozen=True)

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    trip_id: uuid.UUID
    base_version: int = Field(..., ge=1)
    actor_id: uuid.UUID
    proposal: dict[str, Any]
    evidence_refs: list[str] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
