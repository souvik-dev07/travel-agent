"""Typed domain contracts for flight offers, hotel offers, and agentic itineraries."""

from __future__ import annotations

from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field

from contracts.money import Money


class ProviderAvailabilityStatus(StrEnum):
    AVAILABLE = "available"
    UNCONFIGURED = "unconfigured"
    UNAVAILABLE = "unavailable"
    ERROR = "error"


class ProviderDiagnostic(BaseModel):
    """Status note explaining live provider availability or failure."""

    model_config = ConfigDict(frozen=True)

    provider: str
    status: ProviderAvailabilityStatus
    message: str
    destination: str | None = None


class FlightOption(BaseModel):
    """Flight option retrieved from SerpAPI Google Flights or Aviationstack."""

    model_config = ConfigDict(frozen=True)

    airline_name: str
    airline_iata: str | None = None
    flight_iata: str | None = None
    flight_number: str | None = None
    flight_status: str | None = None
    departure_airport: str
    departure_iata: str | None = None
    departure_terminal: str | None = None
    departure_scheduled: str | None = None
    arrival_airport: str
    arrival_iata: str | None = None
    arrival_terminal: str | None = None
    arrival_scheduled: str | None = None
    duration_minutes: int | None = None
    stops: int = 0
    travel_class: str | None = None
    airplane: str | None = None
    airline_logo: str | None = None
    booking_url: str | None = None
    price: Money | None = None
    price_unknown_reason: str | None = None
    source: str = "serpapi_google_flights"


class HotelOption(BaseModel):
    """Hotel offer retrieved from SerpAPI Google Hotels."""

    model_config = ConfigDict(frozen=True)

    destination: str
    name: str
    hotel_class: str | None = None
    overall_rating: float | None = None
    reviews: int | None = None
    latitude: float | None = None
    longitude: float | None = None
    check_in_time: str | None = None
    check_out_time: str | None = None
    rate_per_night: Money | None = None
    total_rate: Money | None = None
    rate_unknown_reason: str | None = None
    amenities: list[str] = Field(default_factory=list)
    booking_url: str | None = None
    thumbnail_url: str | None = None
    source: str = "serpapi_google_hotels"


class TrainOption(BaseModel):
    """Train option retrieved from IRCTC Dev Indian Railways API."""

    model_config = ConfigDict(frozen=True)

    train_number: str
    train_name: str
    from_station_code: str
    from_station_name: str | None = None
    to_station_code: str
    to_station_name: str | None = None
    departure_time: str | None = None
    arrival_time: str | None = None
    travel_time: str | None = None
    distance_km: int | None = None
    running_days: str | None = None
    travel_class: str | None = None
    fare: Money | None = None
    fare_unknown_reason: str | None = None
    source: str = "irctc_dev"


class FuelPriceQuote(BaseModel):
    """Daily petrol/diesel quote retrieved from OpenFuel prices feed."""

    model_config = ConfigDict(frozen=True)

    city: str
    state: str | None = None
    petrol_price_per_liter: Money | None = None
    diesel_price_per_liter: Money | None = None
    updated_at: str | None = None
    source: str = "openfuel"


class DayActivity(BaseModel):
    """Single scheduled activity within an itinerary day."""

    model_config = ConfigDict(frozen=True)

    time_slot: str
    title: str
    location: str
    notes: str


class ItineraryDayPlan(BaseModel):
    """Synthesized day-by-day plan referencing fetched flights, trains, and hotels."""

    model_config = ConfigDict(frozen=True)

    day_number: int = Field(..., ge=1)
    date: str
    title: str
    recommended_hotel: str | None = None
    recommended_flight: str | None = None
    recommended_train: str | None = None
    activities: list[DayActivity] = Field(default_factory=list)
    logistics_notes: str | None = None


class AgenticItinerary(BaseModel):
    """Grounded itinerary synthesized by Gemini from verified schedule and live offers."""

    model_config = ConfigDict(frozen=True)

    summary: str
    selected_flights: list[str] = Field(default_factory=list)
    selected_trains: list[str] = Field(default_factory=list)
    selected_hotels: list[str] = Field(default_factory=list)
    days: list[ItineraryDayPlan] = Field(default_factory=list)
    travel_tips: list[str] = Field(default_factory=list)
    caveats: list[str] = Field(default_factory=list)
    model_used: str = "gemini-3.8-flash"
    grounded_in_live_offers: bool = False
