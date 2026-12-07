"""LangGraph Workflow for End-to-End Trip Planning & Proposal Generation.

Orchestrates:
1. Brief validation and day allocation.
2. Candidate discovery (POIs, corridors).
3. OR-Tools constraint-based routing & scheduling.
4. Fuel math and road budget compilation (preserving unknown tolls).
5. Proposal synthesis ready for human approval.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import os
import re
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from enum import StrEnum
from typing import Any, TypedDict, cast

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from sqlalchemy import select

from config.config import get_settings
from config.db import get_session_factory
from contracts.browser import BrowserTaskPayload, BrowserWaitUntil
from contracts.decision import (
    DecisionAction,
    DecisionEnvelope,
    DecisionPhase,
    DecisionStatus,
    DecisionType,
    LayaDecisionPort,
    LayaDecisionRequest,
)
from contracts.money import BudgetCategory, BudgetLine, BudgetSummary, Currency
from contracts.routing import RoadBudgetCalculator, RoadSegment, VehicleFuelProfile
from contracts.travel_offers import ProviderAvailabilityStatus, ProviderDiagnostic
from contracts.trips import (
    TransportMode,
    TripBrief,
    UnresolvedLocationError,
    is_placeholder_coordinates,
)
from functions.decision_router.client import RemoteLayaDecisionAdapter
from functions.decision_router.fixtures import FixtureLayaDecisionAdapter
from functions.evidence_collector.models import SourceObservationModel
from functions.optimizer.routing import (
    get_route_geometry,
    get_transit_matrix,
    validate_route_geometry,
)
from functions.optimizer.solver import ItineraryScheduler
from functions.orchestrator.decision.policy import LayaPolicyValidator
from functions.orchestrator.decision.repository import (
    LayaDecisionRepository,
    compute_canonical_replay_digest,
)
from functions.orchestrator.graphs.trip_planner.providers import (
    GeminiItinerarySynthesizer,
    IrctcDevTrainAdapter,
    OpenFuelPriceAdapter,
    SerpApiFlightAdapter,
    SerpApiHotelAdapter,
)

logger = logging.getLogger(__name__)

_DEFAULT_RUNNABLE_CONFIG: RunnableConfig = cast(RunnableConfig, {})


class TripPlanningState(TypedDict, total=False):
    trip_id: str
    version: int
    end_node_index: int
    brief: dict[str, Any]
    media_context: dict[str, Any] | None
    discovered_places: list[dict[str, Any]]
    optimized_schedule: dict[str, Any]
    budget_lines: list[dict[str, Any]]
    budget_summary: dict[str, Any]
    proposal: dict[str, Any]
    current_step: str
    status: str
    errors: list[str]
    execution_id: str
    task_outputs: dict[str, Any]
    browser_requests: list[dict[str, Any]]
    pending_tasks: list[dict[str, Any]]
    dispatched_browser_urls: list[str]
    laya_decisions: list[dict[str, Any]]
    evidence_routing_action: str
    static_search_completed: bool
    required_evidence_satisfied: bool
    remaining_search_budget: int
    flight_options: list[dict[str, Any]]
    train_options: list[dict[str, Any]]
    hotel_options: list[dict[str, Any]]
    fuel_price_quote: dict[str, Any] | None
    provider_diagnostics: list[dict[str, Any]]
    agentic_itinerary: dict[str, Any] | None
    _laya_adapter: LayaDecisionPort
    _db_session: Any
    _session_factory: Any
    _offline_fixture_mode: bool
    _flight_adapter: Any
    _train_adapter: Any
    _hotel_adapter: Any
    _fuel_adapter: Any
    _itinerary_synthesizer: Any
    _routing_transport: Any


class TripPlanningNode(StrEnum):
    """Canonical node identifiers for the trip planning workflow graph."""

    PARSE_BRIEF = "parse_brief"
    DISCOVER_CANDIDATES = "discover_candidates"
    ROUTE_EVIDENCE_DECISION = "route_evidence_decision"
    AWAIT_EVIDENCE_RESULTS = "await_evidence_results"
    ESCALATE_DYNAMIC_EVIDENCE = "escalate_dynamic_evidence"
    SOLVE_SCHEDULE = "solve_schedule"
    FETCH_TRAVEL_OFFERS = "fetch_travel_offers"
    COMPUTE_BUDGET = "compute_budget"
    SYNTHESIZE_AGENTIC_ITINERARY = "synthesize_agentic_itinerary"
    SYNTHESIZE_PROPOSAL = "synthesize_proposal"


# --- Workflow Nodes ---


def parse_and_validate_brief_node(state: TripPlanningState) -> dict[str, Any]:
    """Validates the input brief against the canonical TripBrief domain contract."""
    brief_data = state["brief"]
    if isinstance(brief_data, dict) and is_placeholder_coordinates(
        brief_data.get("origin_lat"),
        brief_data.get("origin_lng"),
        brief_data.get("origin_confidence"),
    ):
        origin_label = str(brief_data.get("origin_name") or "Origin").strip()
        raise UnresolvedLocationError(
            f"Unresolved location coordinates: origin '{origin_label}' could not be resolved."
        )
    try:
        brief = TripBrief.model_validate(brief_data)
        return {
            "current_step": "brief_validated",
            "status": "in_progress",
            "brief": brief.model_dump(mode="json"),
        }
    except UnresolvedLocationError:
        raise
    except Exception as e:
        return {
            "status": "failed",
            "errors": [f"Brief validation failed: {str(e)}"],
        }


def discover_candidates_node(state: TripPlanningState) -> dict[str, Any]:
    """Discovers transit corridors and destination points."""
    brief = TripBrief.model_validate(state["brief"])
    discovered: list[dict[str, Any]] = []

    for d in brief.destinations:
        discovered.append(
            {
                "name": d.name,
                "lat": d.latitude,
                "lng": d.longitude,
                "confidence": d.confidence,
                "stay_minutes": d.stay_days * 180,  # 3 hours per stay day
            }
        )

    return {
        "current_step": "candidates_discovered",
        "discovered_places": discovered,
    }


async def solve_schedule_node(state: TripPlanningState) -> dict[str, Any]:
    """Applies OR-Tools scheduling solver with live OSRMRoute matrices & geometry for car/bike trips."""
    brief = TripBrief.model_validate(state["brief"])
    places = state.get("discovered_places", [])

    unresolved: list[str] = []
    if is_placeholder_coordinates(brief.origin_lat, brief.origin_lng):
        origin_label = brief.origin_name.strip() or "Origin"
        unresolved.append(f"origin '{origin_label}'")
    stops_to_check = (
        places
        if places
        else [
            {
                "name": dest.name,
                "lat": dest.latitude,
                "lng": dest.longitude,
                "confidence": dest.confidence,
            }
            for dest in brief.destinations
        ]
    )
    for idx, stop in enumerate(stops_to_check):
        if isinstance(stop, dict) and is_placeholder_coordinates(
            stop.get("lat"),
            stop.get("lng"),
            stop.get("confidence"),
        ):
            stop_name = str(stop.get("name") or f"Destination #{idx + 1}").strip()
            unresolved.append(f"destination '{stop_name}'")
    if unresolved:
        raise UnresolvedLocationError(
            f"Unresolved location coordinates: could not resolve {', '.join(unresolved)}."
        )

    start_dt = datetime.combine(brief.start_date, time(hour=9, minute=0), tzinfo=UTC)
    end_node_index = state.get("end_node_index")
    primary_mode = brief.preferred_modes[0] if brief.preferred_modes else TransportMode.CAR_PETROL
    uses_road_routing = primary_mode in (
        TransportMode.CAR_PETROL,
        TransportMode.MOTORCYCLE_PETROL,
    )
    routing_transport = state.get("_routing_transport")
    diagnostics = list(state.get("provider_diagnostics", []))
    schedule = None

    if uses_road_routing and places and (
        routing_transport is not None or not state.get("_offline_fixture_mode")
    ):
        coords = [(brief.origin_lat, brief.origin_lng)] + [
            (float(p["lat"]), float(p["lng"])) for p in places
        ]
        try:
            transit_matrix, distance_matrix = await get_transit_matrix(
                coords,
                route_options={"mode": "driving"},
                transport=routing_transport,
            )
            schedule = ItineraryScheduler.solve_schedule(
                origin_name=brief.origin_name,
                origin_lat=brief.origin_lat,
                origin_lng=brief.origin_lng,
                stops=places,
                start_datetime=start_dt,
                transit_matrix=transit_matrix,
                distance_matrix=distance_matrix,
                end_node_index=end_node_index,
            )
            stop_coords = [(stop.latitude, stop.longitude) for stop in schedule.stops]
            geometry = await get_route_geometry(
                stop_coords,
                route_options={"mode": "driving"},
                transport=routing_transport,
            )
            is_valid_geom, geom_reason = validate_route_geometry(geometry, stop_coords)
            props = geometry.get("properties")
            routing_basis = (
                str(props.get("routing_basis") or "osrm")
                if isinstance(props, dict)
                else "osrm"
            )
            updated_legs = (
                [leg.model_copy(update={"mode": "motorcycle"}) for leg in schedule.legs]
                if primary_mode == TransportMode.MOTORCYCLE_PETROL
                else schedule.legs
            )
            schedule = schedule.model_copy(
                update={
                    "legs": updated_legs,
                    "geometry_geojson": geometry if is_valid_geom else None,
                    "routing_provider": routing_basis,
                }
            )
            total_km = sum(leg.distance_km for leg in schedule.legs)
            diagnostics.append(
                ProviderDiagnostic(
                    provider="osrmroute",
                    status=(
                        ProviderAvailabilityStatus.AVAILABLE
                        if is_valid_geom
                        else ProviderAvailabilityStatus.ERROR
                    ),
                    message=(
                        f"Computed {len(schedule.legs)} road leg(s) via OSRMRoute "
                        f"({total_km:.1f} km, {schedule.total_travel_minutes} min)."
                        if is_valid_geom
                        else f"OSRMRoute geometry rejected: {geom_reason}"
                    ),
                ).model_dump(mode="json")
            )
        except Exception as exc:
            logger.warning("OSRMRoute failed, falling back to haversine matrix: %s", exc)
            diagnostics.append(
                ProviderDiagnostic(
                    provider="osrmroute",
                    status=ProviderAvailabilityStatus.ERROR,
                    message=f"OSRMRoute unavailable; fell back to estimated road distances ({exc}).",
                ).model_dump(mode="json")
            )
            schedule = None

    if schedule is None:
        schedule = ItineraryScheduler.solve_schedule(
            origin_name=brief.origin_name,
            origin_lat=brief.origin_lat,
            origin_lng=brief.origin_lng,
            stops=places,
            start_datetime=start_dt,
            end_node_index=end_node_index,
        )
        if primary_mode == TransportMode.MOTORCYCLE_PETROL:
            schedule = schedule.model_copy(
                update={
                    "legs": [
                        leg.model_copy(update={"mode": "motorcycle"}) for leg in schedule.legs
                    ]
                }
            )

    return {
        "current_step": "schedule_optimized",
        "optimized_schedule": schedule.model_dump(mode="json"),
        "provider_diagnostics": diagnostics,
    }


def _destination_stay_windows(brief: TripBrief) -> list[tuple[str, str, str]]:
    """Compute sequential (destination_name, check_in_iso, check_out_iso) windows."""
    windows: list[tuple[str, str, str]] = []
    cursor = brief.start_date
    for dest in brief.destinations:
        nights = max(1, int(dest.stay_days))
        check_in = cursor
        check_out = cursor + timedelta(days=nights)
        if check_out > brief.end_date and brief.end_date > check_in:
            check_out = brief.end_date
        if check_out <= check_in:
            check_out = check_in + timedelta(days=1)
        windows.append((dest.name, check_in.isoformat(), check_out.isoformat()))
        cursor = check_out
    return windows


async def _no_offer_batches() -> list[tuple[list[Any], Any]]:
    return []


async def _no_fuel_quote() -> tuple[None, None]:
    return None, None


async def fetch_travel_offers_node(state: TripPlanningState) -> dict[str, Any]:
    """Fetch live hotel offers plus mode-gated flights, trains, or live fuel prices."""
    brief = TripBrief.model_validate(state["brief"])
    primary_mode = brief.preferred_modes[0] if brief.preferred_modes else TransportMode.CAR_PETROL
    wants_flights = TransportMode.FLIGHT in brief.preferred_modes
    wants_trains = TransportMode.TRAIN in brief.preferred_modes
    wants_fuel = primary_mode in (TransportMode.CAR_PETROL, TransportMode.MOTORCYCLE_PETROL)

    hotel_adapter = state.get("_hotel_adapter") or SerpApiHotelAdapter()
    windows = _destination_stay_windows(brief)
    hotel_coros = [
        hotel_adapter.search_hotels(
            dest_name,
            check_in_date=check_in,
            check_out_date=check_out,
            adults=brief.adults,
            limit=8,
        )
        for dest_name, check_in, check_out in windows
    ]

    if wants_flights:
        flight_adapter = state.get("_flight_adapter") or SerpApiFlightAdapter()
        flight_coros = [
            flight_adapter.search_flights(
                brief.origin_name,
                dest_name,
                outbound_date=check_in,
                adults=brief.adults,
                limit=8,
            )
            for dest_name, check_in, _ in windows
        ]
        flight_task: Any = asyncio.gather(*flight_coros)
    else:
        flight_task = _no_offer_batches()

    if wants_trains:
        train_adapter = state.get("_train_adapter") or IrctcDevTrainAdapter()
        train_coros = [
            train_adapter.search_trains(
                brief.origin_name,
                dest_name,
                outbound_date=check_in,
                limit=8,
            )
            for dest_name, check_in, _ in windows
        ]
        train_task: Any = asyncio.gather(*train_coros)
    else:
        train_task = _no_offer_batches()

    if wants_fuel:
        fuel_adapter = state.get("_fuel_adapter") or OpenFuelPriceAdapter()
        fuel_task: Any = fuel_adapter.get_live_fuel_price(brief.origin_name)
    else:
        fuel_task = _no_fuel_quote()

    flight_results, train_results, hotel_results, fuel_outcome = await asyncio.gather(
        flight_task,
        train_task,
        asyncio.gather(*hotel_coros),
        fuel_task,
    )

    flights: list[dict[str, Any]] = []
    trains: list[dict[str, Any]] = []
    hotels: list[dict[str, Any]] = []
    diagnostics: list[dict[str, Any]] = list(state.get("provider_diagnostics", []))
    fuel_price_quote: dict[str, Any] | None = None

    for dest_flights, diag in flight_results:
        flights.extend(f.model_dump(mode="json") for f in dest_flights)
        diagnostics.append(diag.model_dump(mode="json"))

    for dest_trains, diag in train_results:
        trains.extend(t.model_dump(mode="json") for t in dest_trains)
        diagnostics.append(diag.model_dump(mode="json"))

    for dest_hotels, diag in hotel_results:
        hotels.extend(h.model_dump(mode="json") for h in dest_hotels)
        diagnostics.append(diag.model_dump(mode="json"))

    fuel_quote, fuel_diag = fuel_outcome
    if fuel_quote is not None:
        fuel_price_quote = fuel_quote.model_dump(mode="json")
    if fuel_diag is not None:
        diagnostics.append(fuel_diag.model_dump(mode="json"))

    return {
        "current_step": "travel_offers_fetched",
        "flight_options": flights,
        "train_options": trains,
        "hotel_options": hotels,
        "fuel_price_quote": fuel_price_quote,
        "provider_diagnostics": diagnostics,
    }


def _extract_positive_decimal(money_obj: Any) -> Decimal | None:
    if not isinstance(money_obj, dict) or money_obj.get("amount") is None:
        return None
    try:
        amount = Decimal(str(money_obj["amount"]))
    except Exception:
        return None
    if not amount.is_finite() or amount <= Decimal("0"):
        return None
    return amount


def _lowest_verified_hotel(
    hotel_options: list[dict[str, Any]],
    destination_name: str,
) -> tuple[str, Decimal] | None:
    best: tuple[str, Decimal] | None = None
    target = destination_name.strip().lower()
    for hotel in hotel_options:
        if not isinstance(hotel, dict):
            continue
        if str(hotel.get("destination", "")).strip().lower() != target:
            continue
        amount = _extract_positive_decimal(hotel.get("rate_per_night"))
        if amount is None:
            continue
        if best is None or amount < best[1]:
            best = (str(hotel.get("name") or destination_name), amount)
    return best


def _lowest_verified_fare(
    options: list[dict[str, Any]],
    *,
    money_field: str,
    label_builder: Callable[[dict[str, Any]], str],
) -> tuple[str, Decimal] | None:
    best: tuple[str, Decimal] | None = None
    for item in options:
        if not isinstance(item, dict):
            continue
        amount = _extract_positive_decimal(item.get(money_field))
        if amount is None:
            continue
        label = label_builder(item)
        if best is None or amount < best[1]:
            best = (label, amount)
    return best


def compute_budget_node(state: TripPlanningState) -> dict[str, Any]:
    """Calculates fuel, verified hotel rates (or explicit estimates), and flight/train/toll lines."""
    brief = TripBrief.model_validate(state["brief"])
    schedule_data = state.get("optimized_schedule", {})
    legs_data = schedule_data.get("legs", [])
    hotel_options = state.get("hotel_options", [])
    flight_options = state.get("flight_options", [])
    train_options = state.get("train_options", [])
    fuel_price_quote = state.get("fuel_price_quote")

    mode = brief.preferred_modes[0] if brief.preferred_modes else TransportMode.CAR_PETROL

    all_budget_lines: list[BudgetLine] = []

    # 1. Road fuel & tolls only when primary mode is petrol road vehicle
    if mode in (TransportMode.CAR_PETROL, TransportMode.MOTORCYCLE_PETROL):
        live_petrol = (
            _extract_positive_decimal(fuel_price_quote.get("petrol_price_per_liter"))
            if isinstance(fuel_price_quote, dict)
            else None
        )
        if live_petrol is not None:
            profile = VehicleFuelProfile.default_for_mode(
                mode, fuel_price_per_liter=live_petrol
            ).model_copy(update={"source": "openfuel_live_fuel_price"})
        else:
            profile = VehicleFuelProfile.default_for_mode(mode)
        for leg in legs_data:
            segment = RoadSegment(
                origin_name=leg["from_stop"],
                destination_name=leg["to_stop"],
                distance_km=Decimal(str(leg["distance_km"])),
                duration_minutes=leg["duration_minutes"],
                toll_charges=None,  # Unverified toll -> explicit unknown BudgetLine
                toll_unknown_reason=f"Toll rates unverified between {leg['from_stop']} and {leg['to_stop']}",
            )
            lines = RoadBudgetCalculator.calculate_segment_budget(segment, profile)
            all_budget_lines.extend(lines)
    elif mode == TransportMode.TRAIN:
        verified_train = _lowest_verified_fare(
            train_options,
            money_field="fare",
            label_builder=lambda t: (
                f"{t.get('train_name') or 'Train'} ({t.get('train_number') or ''})"
            ).strip(),
        )
        if verified_train is not None:
            train_label, fare_amount = verified_train
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.TRANSPORT,
                    amount=fare_amount,
                    currency=Currency.INR,
                    basis=f"train_from_{brief.origin_name}: {train_label} ({brief.adults} adults)",
                    quantity=Decimal(str(brief.adults)),
                    source_ref="irctc_dev",
                    estimated=False,
                )
            )
        else:
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.TRANSPORT,
                    amount=None,
                    currency=Currency.INR,
                    basis=f"train_fares_from_{brief.origin_name}",
                    quantity=Decimal(str(brief.adults)),
                    source_ref="irctc_dev" if train_options else "train_unquoted",
                    estimated=False,
                    unknown_reason=(
                        "IRCTC Dev API returned train schedules without ticket fares"
                        if train_options
                        else "Live train ticket fares unavailable"
                    ),
                )
            )
    elif mode == TransportMode.BUS:
        all_budget_lines.append(
            BudgetLine(
                category=BudgetCategory.TRANSPORT,
                amount=None,
                currency=Currency.INR,
                basis=f"{mode.value}_fares_from_{brief.origin_name}",
                quantity=Decimal(str(brief.adults)),
                source_ref=f"{mode.value}_unquoted",
                estimated=False,
                unknown_reason=f"Live {mode.value} ticket fares are not yet integrated",
            )
        )

    # 2. Accommodation: prefer live SerpAPI Google Hotels rate when available
    for d in brief.destinations:
        verified_hotel = _lowest_verified_hotel(hotel_options, d.name)
        if verified_hotel is not None:
            hotel_name, nightly_rate = verified_hotel
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.ACCOMMODATION,
                    amount=nightly_rate,
                    currency=Currency.INR,
                    basis=f"hotel_stay_{d.name}: {hotel_name} ({brief.rooms} rooms, {d.stay_days} nights)",
                    quantity=Decimal(str(brief.rooms * d.stay_days)),
                    source_ref="serpapi_google_hotels",
                    estimated=False,
                )
            )
        else:
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.ACCOMMODATION,
                    amount=Decimal("3500.00"),
                    currency=Currency.INR,
                    basis=f"hotel_stay_{d.name} ({brief.rooms} rooms, {d.stay_days} nights)",
                    quantity=Decimal(str(brief.rooms * d.stay_days)),
                    source_ref="benchmark_hotel_estimate",
                    estimated=True,
                )
            )

    # 3. Flight fare line: only when flight mode is requested
    if TransportMode.FLIGHT in brief.preferred_modes:
        verified_flight = _lowest_verified_fare(
            flight_options,
            money_field="price",
            label_builder=lambda f: (
                f"{f.get('airline_name') or 'Flight'} "
                f"{f.get('flight_iata') or f.get('flight_number') or ''}"
            ).strip(),
        )
        if verified_flight is not None:
            flight_label, fare_amount = verified_flight
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.TRANSPORT,
                    amount=fare_amount,
                    currency=Currency.INR,
                    basis=f"flight_from_{brief.origin_name}: {flight_label} ({brief.adults} adults)",
                    quantity=Decimal(str(brief.adults)),
                    source_ref="serpapi_google_flights",
                    estimated=False,
                )
            )
        else:
            all_budget_lines.append(
                BudgetLine(
                    category=BudgetCategory.TRANSPORT,
                    amount=None,
                    currency=Currency.INR,
                    basis=f"flight_fares_from_{brief.origin_name}",
                    quantity=Decimal(str(brief.adults)),
                    source_ref="serpapi_google_flights",
                    estimated=False,
                    unknown_reason="Live flight ticket fare unavailable",
                )
            )

    summary = BudgetSummary.from_lines(all_budget_lines, currency=Currency.INR)

    return {
        "current_step": "budget_computed",
        "budget_lines": [line.model_dump(mode="json") for line in all_budget_lines],
        "budget_summary": summary.model_dump(mode="json"),
    }


async def synthesize_agentic_itinerary_node(state: TripPlanningState) -> dict[str, Any]:
    """Synthesizes a grounded day-by-day itinerary with Gemini."""
    synthesizer = state.get("_itinerary_synthesizer") or GeminiItinerarySynthesizer()
    diagnostics = list(state.get("provider_diagnostics", []))

    itinerary, diag = await synthesizer.synthesize(
        brief=state["brief"],
        schedule=state.get("optimized_schedule", {}),
        flights=state.get("flight_options", []),
        hotels=state.get("hotel_options", []),
        budget_summary=state.get("budget_summary", {}),
        provider_diagnostics=diagnostics,
        trains=state.get("train_options", []),
        fuel_price=state.get("fuel_price_quote"),
        media_context=state.get("media_context"),
    )
    diagnostics.append(diag.model_dump(mode="json"))

    return {
        "current_step": "agentic_itinerary_synthesized",
        "agentic_itinerary": itinerary.model_dump(mode="json") if itinerary else None,
        "provider_diagnostics": diagnostics,
    }


def synthesize_proposal_node(state: TripPlanningState) -> dict[str, Any]:
    """Assembles the final validated travel proposal."""
    proposal = {
        "trip_id": state.get("trip_id"),
        "version": state.get("version", 1),
        "schedule": state.get("optimized_schedule"),
        "budget_summary": state.get("budget_summary"),
        "budget_lines": state.get("budget_lines"),
        "flights": state.get("flight_options", []),
        "trains": state.get("train_options", []),
        "hotels": state.get("hotel_options", []),
        "fuel_price": state.get("fuel_price_quote"),
        "agentic_itinerary": state.get("agentic_itinerary"),
        "provider_diagnostics": state.get("provider_diagnostics", []),
        "generated_at": datetime.now(UTC).isoformat(),
        "status": "ready_for_approval",
    }

    return {
        "current_step": "proposal_synthesized",
        "status": "completed",
        "proposal": proposal,
    }


def escalate_dynamic_evidence_node(state: TripPlanningState) -> dict[str, Any]:
    """Inspects completed evidence outputs, enforces replay-safe budget limits, and enqueues browser tasks.

    Conforms to spec 0003 AC-1:
    - Inspects state['task_outputs'] for emitted browser_requests records.
    - Enforces a maximum 3-task escalation ceiling per execution.
    - Deduplicates URLs already present in state['dispatched_browser_urls'].
    - Takes unhandled requests in emission order up to available slots.
    - Enqueues pending_tasks specifications with deterministic idempotency keys:
      {execution_id}:render:{canonical_url_hash[:16]}.
    """
    task_outputs = state.get("task_outputs", {})
    already_dispatched = set(state.get("dispatched_browser_urls", []))

    # Resolve max escalation budget from environment or settings
    max_slots = 3
    env_max = os.environ.get("BROWSER_MAX_ESCALATION_TASKS")
    if env_max and env_max.isdigit():
        max_slots = int(env_max)
    else:
        try:
            from config.config import get_settings

            max_slots = int(get_settings().BROWSER_MAX_ESCALATION_TASKS)
        except Exception:
            max_slots = 3

    available_slots = max(0, max_slots - len(already_dispatched))

    if available_slots <= 0:
        return {
            "pending_tasks": [],
            "dispatched_browser_urls": list(already_dispatched),
        }

    # Extract browser_requests in emission order
    extracted_requests: list[dict[str, Any]] = []
    for output in task_outputs.values():
        if isinstance(output, dict):
            reqs = output.get("browser_requests", [])
            if isinstance(reqs, list):
                extracted_requests.extend(reqs)

    # Check top-level state if present
    if "browser_requests" in state and isinstance(state["browser_requests"], list):
        extracted_requests.extend(state["browser_requests"])

    raw_exec_id = state.get("execution_id") or state.get("trip_id")
    if raw_exec_id:
        execution_id = str(raw_exec_id)
    else:
        logger.warning(
            "Neither execution_id nor trip_id found in LangGraph state; using static fallback key prefix"
        )
        execution_id = "default-execution"
    pending_tasks: list[dict[str, Any]] = list(state.get("pending_tasks", []))
    newly_dispatched: list[str] = []

    for req in extracted_requests:
        if len(newly_dispatched) >= available_slots:
            break

        url = req.get("url")
        canonical_url = req.get("canonical_url", url)
        if not canonical_url or not url:
            continue

        if canonical_url in already_dispatched or canonical_url in newly_dispatched:
            continue
        if url in already_dispatched or url in newly_dispatched:
            continue

        canonical_url_hash = hashlib.sha256(canonical_url.encode("utf-8")).hexdigest()
        idempotency_key = f"{execution_id}:render:{canonical_url_hash[:16]}"

        raw_wait_until = req.get("wait_until", BrowserWaitUntil.NETWORKIDLE)
        try:
            wait_until = (
                raw_wait_until
                if isinstance(raw_wait_until, BrowserWaitUntil)
                else BrowserWaitUntil(str(raw_wait_until).lower())
            )
        except ValueError:
            wait_until = BrowserWaitUntil.NETWORKIDLE

        placeholder_id = req.get("placeholder_observation_id")
        if placeholder_id is not None and not isinstance(placeholder_id, uuid.UUID):
            try:
                placeholder_id = uuid.UUID(str(placeholder_id))
            except ValueError:
                placeholder_id = None

        payload = BrowserTaskPayload(
            url=url,
            canonical_url=canonical_url,
            category=req.get("category", "lodging"),
            reason=req.get("reason", "DYNAMIC_JAVASCRIPT_REQUIRED"),
            wait_until=wait_until,
            timeout_seconds=int(req.get("timeout_seconds", 20)),
            selector_target=req.get("selector_target"),
            placeholder_observation_id=placeholder_id,
        )

        task_spec = {
            "worker": "BROWSER",
            "action": "render",
            "payload": payload.model_dump(mode="json"),
            "idempotency_key": idempotency_key,
            "deadline_seconds": int(req.get("deadline_seconds", 60)),
            "max_attempts": int(req.get("max_attempts", 3)),
        }

        pending_tasks.append(task_spec)
        newly_dispatched.append(canonical_url)

    updated_dispatched = list(already_dispatched | set(newly_dispatched))
    result: dict[str, Any] = {
        "pending_tasks": pending_tasks,
        "dispatched_browser_urls": updated_dispatched,
    }
    if newly_dispatched:
        result["current_step"] = "dynamic_evidence_escalated"

    return result


_UNAVAILABLE_EXCERPT_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\b(?:destination\s+)?information\s+(?:is\s+)?unavailable\b", re.IGNORECASE),
    re.compile(r"\b(?:content|details?|data|service|source)\s+(?:is\s+)?unavailable\b", re.IGNORECASE),
    re.compile(r"\b(?:temporarily|currently)\s+unavailable\b", re.IGNORECASE),
    re.compile(r"\bno\s+(?:results?|information|details?|data|records?)\s+(?:found|available)\b", re.IGNORECASE),
    re.compile(r"\b(?:page\s+not\s+found|404\s+not\s+found|not\s+found)\b", re.IGNORECASE),
    re.compile(r"\b(?:access\s+denied|403\s+forbidden|unauthorized)\b", re.IGNORECASE),
    re.compile(r"\b(?:failed|unable)\s+to\s+(?:retrieve|load|fetch|find|locate)\b", re.IGNORECASE),
]


def _destination_name_variants(dest_name: str) -> list[str]:
    """Return canonical destination name and parenthesized/comma-separated aliases."""
    clean = dest_name.strip()
    if not clean:
        return []
    candidates: list[str] = [clean]
    for inner in re.findall(r"\(([^)]+)\)", clean):
        inner_clean = inner.strip()
        if len(inner_clean) >= 3:
            candidates.append(inner_clean)
    base = re.sub(r"\s*\([^)]*\)", "", clean).strip()
    if len(base) >= 3:
        candidates.append(base)
    if "," in base:
        primary = base.split(",", 1)[0].strip()
        if len(primary) >= 3:
            candidates.append(primary)
    seen: set[str] = set()
    unique: list[str] = []
    for item in candidates:
        key = item.lower()
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique


def _matches_destination_text(text: str, dest_name: str) -> bool:
    """Return True if any destination variant appears as a standalone token in text."""
    for variant in _destination_name_variants(dest_name):
        if re.search(rf"(?<!\w){re.escape(variant)}(?!\w)", text, re.IGNORECASE):
            return True
    return False


def _is_placeholder_destination_coords(lat: Any, lng: Any, confidence: Any) -> bool:
    """Return True when destination coordinates are an unverified frontend fallback placeholder."""
    return is_placeholder_coordinates(lat, lng, confidence)


def _extract_coordinates_from_obs(obs: Any, artifact_ref: Any) -> tuple[float | None, float | None]:
    """Extracts raw coordinates from observation artifact_ref or fields and validates them as floats."""
    obs_lat_raw: Any = None
    obs_lng_raw: Any = None

    if isinstance(artifact_ref, dict):
        gps = artifact_ref.get("gps")
        if isinstance(gps, dict):
            obs_lat_raw = gps.get("lat") if gps.get("lat") is not None else gps.get("latitude")
            obs_lng_raw = gps.get("lng") if gps.get("lng") is not None else gps.get("longitude")
        elif isinstance(gps, (list, tuple)) and len(gps) >= 2:
            obs_lat_raw, obs_lng_raw = gps[0], gps[1]

        if obs_lat_raw is None and "latitude" in artifact_ref:
            obs_lat_raw = artifact_ref.get("latitude")
        if obs_lng_raw is None and "longitude" in artifact_ref:
            obs_lng_raw = artifact_ref.get("longitude")
        if obs_lat_raw is None and "lat" in artifact_ref:
            obs_lat_raw = artifact_ref.get("lat")
        if obs_lng_raw is None and "lng" in artifact_ref:
            obs_lng_raw = artifact_ref.get("lng")

        if (obs_lat_raw is None or obs_lng_raw is None) and "parsed_observations" in artifact_ref:
            parsed = artifact_ref.get("parsed_observations")
            if isinstance(parsed, list):
                for p in parsed:
                    if isinstance(p, dict):
                        p_lat, p_lng = _extract_coordinates_from_obs(p, p.get("artifact_ref") or p)
                        if p_lat is not None and p_lng is not None:
                            return p_lat, p_lng

    if obs_lat_raw is None and isinstance(obs, dict):
        obs_lat_raw = obs.get("latitude") if obs.get("latitude") is not None else obs.get("lat")
    if obs_lng_raw is None and isinstance(obs, dict):
        obs_lng_raw = obs.get("longitude") if obs.get("longitude") is not None else obs.get("lng")

    if obs_lat_raw is None:
        obs_lat_raw = getattr(obs, "latitude", None)
    if obs_lat_raw is None:
        obs_lat_raw = getattr(obs, "lat", None)
    if obs_lng_raw is None:
        obs_lng_raw = getattr(obs, "longitude", None)
    if obs_lng_raw is None:
        obs_lng_raw = getattr(obs, "lng", None)

    if obs_lat_raw is None or obs_lng_raw is None:
        return None, None

    try:
        lat_f = float(obs_lat_raw)
        lng_f = float(obs_lng_raw)
    except (ValueError, TypeError, OverflowError):
        return None, None

    if math.isnan(lat_f) or math.isnan(lng_f) or math.isinf(lat_f) or math.isinf(lng_f):
        return None, None

    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None, None
    if is_placeholder_coordinates(lat_f, lng_f):
        return None, None

    return lat_f, lng_f


def _is_valid_source_evidence_for_destination(
    obs: Any,
    dest_name: str,
    dest_lat: float | None = None,
    dest_lng: float | None = None,
) -> bool:
    """Validates that a source observation satisfies canonical requirements for a destination.

    Rejects:
    - NEEDS_BROWSER dynamic rendering placeholders.
    - Missing or non-http/https canonical URLs.
    - Missing content hash.
    - Destination-name-only URLs (where destination name is in URL but nowhere in substantive content).
    - Destination-name-only text (where excerpt text is just the destination name without substance).
    - Sparse excerpt text (<15 characters) unless structured observations are present in artifact_ref.
    - Negative or unavailable destination content (e.g. 'information is unavailable', 404, blocked).
    - Missing source coordinates (must extract valid latitude and longitude).
    - Malformed source coordinates (conversion errors, NaN, inf, or out-of-bounds geographic ranges).
    - Conflicting coordinates (if both destination and observation coordinates exist and haversine distance > 100 km).
    """
    url = getattr(obs, "canonical_url", None) or (obs.get("canonical_url") if isinstance(obs, dict) else "")
    method = getattr(obs, "extraction_method", None) or (obs.get("extraction_method") if isinstance(obs, dict) else "")
    content_hash = getattr(obs, "content_hash", None) or (obs.get("content_hash") if isinstance(obs, dict) else "")
    excerpt = getattr(obs, "excerpt_text", None) or (obs.get("excerpt_text") if isinstance(obs, dict) else "")
    artifact_ref = getattr(obs, "artifact_ref", None) or (obs.get("artifact_ref") if isinstance(obs, dict) else {})

    # 1. Reject NEEDS_BROWSER dynamic rendering placeholders and error/unavailable metadata
    if method == "NEEDS_BROWSER":
        return False
    if isinstance(artifact_ref, dict):
        if artifact_ref.get("browser_reason"):
            return False
        status_val = str(artifact_ref.get("status") or "").upper().strip()
        if status_val in ("UNAVAILABLE", "BLOCKED", "TIMED_OUT", "FAILED", "ERROR", "NOT_FOUND"):
            return False
        if artifact_ref.get("unavailable_reason") or artifact_ref.get("unavailable_sources") or artifact_ref.get("error"):
            return False

    if "[DYNAMIC_PAGE: JAVASCRIPT_REQUIRED]" in (excerpt or ""):
        return False

    # 2. Reject missing or non-http/https canonical URLs and missing content hash
    url_str = str(url or "").strip()
    if not (url_str.startswith("http://") or url_str.startswith("https://")):
        return False
    if not content_hash or not str(content_hash).strip():
        return False

    clean_excerpt = str(excerpt or "").strip()
    clean_dest = dest_name.strip()
    if not clean_dest:
        return False

    # 3. Reject destination-name-only text
    variants = _destination_name_variants(clean_dest)
    if clean_excerpt.lower() in {v.lower() for v in variants}:
        return False

    # 4. Reject negative or unavailable content
    for pattern in _UNAVAILABLE_EXCERPT_PATTERNS:
        if pattern.search(clean_excerpt):
            logger.debug(
                "Source observation rejected: excerpt matches unavailability pattern '%s'",
                pattern.pattern,
            )
            return False

    # 5. Destination name must appear as a word token in excerpt or structured metadata
    has_dest_in_excerpt = _matches_destination_text(clean_excerpt, clean_dest)

    has_dest_in_meta = False
    if isinstance(artifact_ref, dict):
        meta_str = " ".join(
            str(v)
            for k, v in artifact_ref.items()
            if k not in ("browser_reason", "html_snippet", "raw_html")
        )
        if _matches_destination_text(meta_str, clean_dest):
            has_dest_in_meta = True

    if not has_dest_in_excerpt and not has_dest_in_meta:
        # Destination-name substring matching in URL alone is rejected
        return False

    # 6. Substantive content check: excerpt must have substance (>= 15 chars) or structured items in artifact_ref
    has_structured = isinstance(artifact_ref, dict) and bool(
        artifact_ref.get("parsed_observations")
        or artifact_ref.get("hotels")
        or artifact_ref.get("fares")
    )
    if len(clean_excerpt) < 15 and not has_structured:
        return False

    # 7. Coordinate extraction and validation (fail-closed on missing or malformed coordinates)
    obs_lat, obs_lng = _extract_coordinates_from_obs(obs, artifact_ref)
    if obs_lat is None or obs_lng is None:
        logger.debug(
            "Observation rejected for destination %s: missing or malformed source coordinates",
            clean_dest,
        )
        return False

    # 8. Coordinate distance check: reject irrelevant observations exceeding 100 km from destination
    if dest_lat is not None and dest_lng is not None:
        try:
            d_lat = float(dest_lat)
            d_lng = float(dest_lng)
        except (ValueError, TypeError, OverflowError):
            logger.debug("Destination coordinates malformed: (%s, %s)", dest_lat, dest_lng)
            return False

        if math.isnan(d_lat) or math.isnan(d_lng) or math.isinf(d_lat) or math.isinf(d_lng):
            return False

        dist = ItineraryScheduler._haversine_distance_km(d_lat, d_lng, obs_lat, obs_lng)
        if dist > 100.0:
            logger.debug(
                "Observation coordinates (%s, %s) exceed 100km distance (%s km) from destination %s (%s, %s)",
                obs_lat,
                obs_lng,
                dist,
                clean_dest,
                d_lat,
                d_lng,
            )
            return False

    return True


async def route_evidence_decision_node(
    state: TripPlanningState,
    config: RunnableConfig = _DEFAULT_RUNNABLE_CONFIG,
) -> dict[str, Any]:
    """Evaluates evidence collection strategy via remote LAYA router and deterministic policy gating.

    Conforms to spec 0004 Slice 5:
    - Placed between discover_candidates and escalate_dynamic_evidence.
    - If DISPATCH_EVIDENCE_SEARCH is approved, enqueues static evidence search task in pending_tasks.
    - If DISPATCH_BROWSER_ESCALATION is approved, passes to escalate_dynamic_evidence.
    - If PROCEED_DETERMINISTIC_EVALUATION is approved, advances directly to schedule solving without task generation.
    - Updates TripPlanningState with laya_decisions list.
    """
    raw_exec_id = state.get("execution_id") or state.get("trip_id") or "default-execution"
    try:
        exec_uuid = uuid.UUID(str(raw_exec_id))
    except ValueError:
        exec_uuid = uuid.uuid4()

    trip_uuid: uuid.UUID | None = None
    if state.get("trip_id"):
        try:
            trip_uuid = uuid.UUID(str(state["trip_id"]))
        except ValueError:
            trip_uuid = None

    context_version = int(str(state.get("version") or state.get("context_version") or 1))
    configurable = (config or {}).get("configurable", {}) if isinstance(config, dict) else {}
    session_factory = cast(
        Any,
        state.get("_session_factory") or configurable.get("session_factory"),
    )
    brief = state.get("brief", {})
    if isinstance(brief, dict):
        destinations = brief.get("destinations", [])
        primary_destination = (
            brief.get("destination_name")
            or (destinations[0].get("name") if destinations and isinstance(destinations[0], dict) else None)
            or (destinations[0].name if destinations and hasattr(destinations[0], "name") else None)
            or ""
        )
    else:
        destinations = getattr(brief, "destinations", [])
        primary_destination = getattr(brief, "destination_name", "") or ""
    dest_name = primary_destination or (destinations[0].get("name") if destinations and isinstance(destinations[0], dict) else "Unknown")

    discovered_places = state.get("discovered_places", [])
    task_outputs = state.get("task_outputs", {})
    already_dispatched = set(state.get("dispatched_browser_urls", []))
    laya_decisions = list(state.get("laya_decisions", []))
    adapter = state.get("_laya_adapter")

    # 1. Inspect unhandled browser requests
    extracted_requests: list[dict[str, Any]] = []
    for output in task_outputs.values():
        if isinstance(output, dict):
            reqs = output.get("browser_requests", [])
            if isinstance(reqs, list):
                extracted_requests.extend(reqs)
    if "browser_requests" in state and isinstance(state["browser_requests"], list):
        extracted_requests.extend(state["browser_requests"])

    unhandled_browser_requests = len(
        [r for r in extracted_requests if r.get("canonical_url", r.get("url")) not in already_dispatched]
    )

    max_slots = 3
    try:
        max_slots = int(get_settings().BROWSER_MAX_ESCALATION_TASKS)
    except Exception:
        max_slots = 3
    remaining_browser_slots = max(0, max_slots - len(already_dispatched))

    # 2. Extract canonical destination requirements: identity and coordinates
    destinations_info: list[dict[str, Any]] = []
    for d in destinations:
        if isinstance(d, dict):
            name = d.get("name")
            if name and str(name).strip():
                raw_lat = d.get("latitude")
                raw_lng = d.get("longitude")
                is_placeholder = _is_placeholder_destination_coords(
                    raw_lat, raw_lng, d.get("confidence")
                )
                destinations_info.append({
                    "name": str(name).strip(),
                    "lat": None if is_placeholder else raw_lat,
                    "lng": None if is_placeholder else raw_lng,
                    "needs_coords": is_placeholder,
                })
        elif hasattr(d, "name") and d.name:
            raw_lat = getattr(d, "latitude", None)
            raw_lng = getattr(d, "longitude", None)
            is_placeholder = _is_placeholder_destination_coords(
                raw_lat, raw_lng, getattr(d, "confidence", None)
            )
            destinations_info.append({
                "name": str(d.name).strip(),
                "lat": None if is_placeholder else raw_lat,
                "lng": None if is_placeholder else raw_lng,
                "needs_coords": is_placeholder,
            })

    if not destinations_info and primary_destination:
        destinations_info.append(
            {"name": primary_destination.strip(), "lat": None, "lng": None, "needs_coords": True}
        )

    if not destinations_info:
        for p in discovered_places:
            if isinstance(p, dict) and p.get("name"):
                raw_lat = p.get("lat") or p.get("latitude")
                raw_lng = p.get("lng") or p.get("longitude")
                is_placeholder = _is_placeholder_destination_coords(
                    raw_lat, raw_lng, p.get("confidence")
                )
                destinations_info.append({
                    "name": str(p["name"]).strip(),
                    "lat": None if is_placeholder else raw_lat,
                    "lng": None if is_placeholder else raw_lng,
                    "needs_coords": is_placeholder,
                })
            elif hasattr(p, "name") and p.name:
                raw_lat = getattr(p, "lat", None) or getattr(p, "latitude", None)
                raw_lng = getattr(p, "lng", None) or getattr(p, "longitude", None)
                is_placeholder = _is_placeholder_destination_coords(
                    raw_lat, raw_lng, getattr(p, "confidence", None)
                )
                destinations_info.append({
                    "name": str(p.name).strip(),
                    "lat": None if is_placeholder else raw_lat,
                    "lng": None if is_placeholder else raw_lng,
                    "needs_coords": is_placeholder,
                })

    # 3. Check evidence prerequisites via fail-closed authoritative validation
    db_session = state.get("_db_session")
    is_offline_fixture = bool(
        state.get("_offline_fixture_mode")
        or configurable.get("offline_fixture_mode")
        or isinstance(adapter, FixtureLayaDecisionAdapter)
        or getattr(adapter, "is_fixture", False)
    )
    db_queried = False
    db_lookup_failed = False
    persisted_rows: list[Any] = []

    if db_session is not None:
        try:
            stmt = select(
                SourceObservationModel.id,
                SourceObservationModel.canonical_url,
                SourceObservationModel.excerpt_text,
                SourceObservationModel.extraction_method,
                SourceObservationModel.content_hash,
                SourceObservationModel.artifact_ref,
            ).where(
                SourceObservationModel.execution_id == exec_uuid,
                SourceObservationModel.extraction_method != "NEEDS_BROWSER",
            )
            res = await db_session.execute(stmt)
            persisted_rows = list(res.all())
            db_queried = True
        except Exception as obs_exc:
            logger.error("Failed querying source observations from db_session: %s", obs_exc)
            db_lookup_failed = True
    elif not is_offline_fixture:
        try:
            factory = session_factory if session_factory is not None else get_session_factory()
            async with factory() as session:
                stmt = select(
                    SourceObservationModel.id,
                    SourceObservationModel.canonical_url,
                    SourceObservationModel.excerpt_text,
                    SourceObservationModel.extraction_method,
                    SourceObservationModel.content_hash,
                    SourceObservationModel.artifact_ref,
                ).where(
                    SourceObservationModel.execution_id == exec_uuid,
                    SourceObservationModel.extraction_method != "NEEDS_BROWSER",
                )
                res = await session.execute(stmt)
                persisted_rows = list(res.all())
                db_queried = True
        except Exception as obs_exc:
            logger.error("Failed querying source observations from database factory: %s", obs_exc)
            db_lookup_failed = True

    if db_lookup_failed:
        # Handle unavailable persistence through execution failure / retry semantics without scheduling
        raise RuntimeError("Persistence unavailable during authoritative evidence validation")

    valid_persisted_count = 0
    validated_evidence_satisfied = False
    resolved_dest_coords: dict[str, tuple[float, float]] = {}

    if db_queried:
        matched_destinations: set[str] = set()
        for row in persisted_rows:
            for dest in destinations_info:
                if _is_valid_source_evidence_for_destination(
                    row, dest["name"], dest.get("lat"), dest.get("lng")
                ):
                    matched_destinations.add(dest["name"])
                    valid_persisted_count += 1
                    if dest["name"] not in resolved_dest_coords:
                        art = getattr(row, "artifact_ref", None) or (
                            row.get("artifact_ref") if isinstance(row, dict) else {}
                        )
                        obs_lat, obs_lng = _extract_coordinates_from_obs(row, art)
                        if obs_lat is not None and obs_lng is not None:
                            resolved_dest_coords[dest["name"]] = (obs_lat, obs_lng)

        if destinations_info:
            validated_evidence_satisfied = len(matched_destinations) == len(destinations_info)
        else:
            validated_evidence_satisfied = valid_persisted_count > 0

    elif is_offline_fixture:
        # Offline or fixture mode: inspect task_outputs in memory strictly when explicitly isolated
        offline_matched: set[str] = set()
        for output in task_outputs.values():
            if isinstance(output, dict):
                obs_list = output.get("observations") or output.get("source_observations") or []
                if isinstance(obs_list, list):
                    for obs in obs_list:
                        for dest in destinations_info:
                            if _is_valid_source_evidence_for_destination(
                                obs, dest["name"], dest.get("lat"), dest.get("lng")
                            ):
                                offline_matched.add(dest["name"])
                                valid_persisted_count += 1
                                if dest["name"] not in resolved_dest_coords:
                                    art = (
                                        obs.get("artifact_ref")
                                        if isinstance(obs, dict)
                                        else getattr(obs, "artifact_ref", {})
                                    )
                                    obs_lat, obs_lng = _extract_coordinates_from_obs(obs, art)
                                    if obs_lat is not None and obs_lng is not None:
                                        resolved_dest_coords[dest["name"]] = (obs_lat, obs_lng)

        if destinations_info:
            validated_evidence_satisfied = len(offline_matched) == len(destinations_info) and valid_persisted_count > 0
        else:
            validated_evidence_satisfied = valid_persisted_count > 0

    has_evidence_task_output = any(
        isinstance(output, dict) and (output.get("search_completed") or "observations" in output)
        for output in task_outputs.values()
    )
    static_search_completed = bool(
        state.get("static_search_completed")
        or has_evidence_task_output
        or valid_persisted_count > 0
    )

    # Current authoritative validation sets required_evidence_satisfied;
    # a stale state flag must not override current authoritative validation.
    required_evidence_satisfied = validated_evidence_satisfied

    remaining_search_budget = int(state.get("remaining_search_budget", 1 if not static_search_completed else 0))

    # 4. Determine explicit workflow phase
    if not static_search_completed:
        phase = DecisionPhase.SEARCH_COMPLETION
    elif unhandled_browser_requests > 0 and remaining_browser_slots > 0:
        phase = DecisionPhase.BROWSER_ELIGIBILITY
    else:
        phase = DecisionPhase.EVALUATION

    # 4. Calculate eligible choices via LayaPolicyValidator
    eligible_choices = LayaPolicyValidator.compute_eligible_choices(
        phase=phase,
        parent_status=state.get("status", "RUNNING").upper(),
        static_search_completed=static_search_completed,
        required_evidence_satisfied=required_evidence_satisfied,
        unhandled_browser_requests=unhandled_browser_requests,
        remaining_browser_slots=remaining_browser_slots,
        remaining_search_budget=remaining_search_budget,
    )

    destinations = brief.get("destinations", [])
    dest_name = (
        brief.get("destination_name")
        or (destinations[0].get("name") if destinations else "Unknown")
    )
    sanitized_context = {
        "execution_id": str(exec_uuid),
        "phase": phase.value,
        "category": "lodging",
        "destination": dest_name,
        "static_search_completed": static_search_completed,
        "candidate_places_count": len(discovered_places),
        "unhandled_browser_requests": unhandled_browser_requests,
        "browser_escalation_slots_remaining": remaining_browser_slots,
        "sanitized_summary": f"Discovered {len(discovered_places)} places. Unhandled dynamic requests: {unhandled_browser_requests}.",
    }

    request_digest, idempotency_key = compute_canonical_replay_digest(
        execution_id=exec_uuid,
        phase=phase,
        context_version=context_version,
        policy_version=LayaPolicyValidator.POLICY_VERSION,
        question_version="evidence_routing:v1",
        eligible_actions=eligible_choices if eligible_choices else [DecisionAction.PROCEED_DETERMINISTIC_EVALUATION],
        sanitized_context=sanitized_context,
    )

    # 5. Resolve decision
    envelope: DecisionEnvelope

    decision_req = LayaDecisionRequest(
        decision_id=uuid.uuid4(),
        decision_type=DecisionType.EVIDENCE_ROUTING,
        phase=phase,
        execution_id=exec_uuid,
        trip_id=trip_uuid,
        context_version=context_version,
        policy_version=LayaPolicyValidator.POLICY_VERSION,
        question_version="evidence_routing:v1",
        policy_derived_eligible_choices=eligible_choices if eligible_choices else [DecisionAction.PROCEED_DETERMINISTIC_EVALUATION],
        budget_remaining=remaining_browser_slots,
        context=sanitized_context,
        idempotency_key=idempotency_key,
    )

    if len(eligible_choices) == 0:
        if static_search_completed:
            unresolved_dests = [
                d["name"]
                for d in destinations_info
                if d.get("needs_coords") and d["name"] not in resolved_dest_coords
            ]
            if unresolved_dests:
                raise UnresolvedLocationError(
                    "Unresolved location coordinates: could not resolve verified coordinates for "
                    f"destination(s): {', '.join(unresolved_dests)}."
                )
        envelope = LayaPolicyValidator.handle_zero_choices(
            decision_req,
            required_evidence_satisfied=required_evidence_satisfied,
        )

    elif len(eligible_choices) == 1:
        # Deterministic singleton bypass
        envelope = LayaPolicyValidator.create_singleton_decision(
            decision_req,
            eligible_choices[0],
        )

    else:
        # Multi-choice evaluation (Phase 2)
        # Check result reuse in state or database
        reused: DecisionEnvelope | None = None
        for recorded in laya_decisions:
            if (
                recorded.get("idempotency_key") == idempotency_key
                and recorded.get("phase") == phase.value
                and recorded.get("action") in [c.value for c in eligible_choices]
            ):
                reused = DecisionEnvelope(
                    decision_id=uuid.UUID(str(recorded["decision_id"])),
                    decision_type=DecisionType.EVIDENCE_ROUTING,
                    phase=phase,
                    execution_id=exec_uuid,
                    trip_id=trip_uuid,
                    idempotency_key=idempotency_key,
                    allowed_choice=DecisionAction(recorded["action"]),
                    status=DecisionStatus(recorded["status"]),
                    confidence=recorded.get("confidence"),
                    answer_confidence=recorded.get("answer_confidence"),
                    model_version=recorded.get("model_version"),
                    policy_version=recorded.get("policy_version", LayaPolicyValidator.POLICY_VERSION),
                    rationale=recorded.get("rationale"),
                    latency_ms=recorded.get("latency_ms", 0),
                    request_digest=request_digest,
                    created_at=recorded.get("created_at") or datetime.now(UTC).isoformat(),
                )
                break

        if reused is None:
            if db_session is not None:
                try:
                    repo = LayaDecisionRepository(session=db_session)
                    reused = await repo.find_reusable_decision(decision_req, active_phase=phase)
                except Exception as repo_exc:
                    logger.debug("Database reusable decision lookup missed: %s", repo_exc)
            elif not is_offline_fixture:
                try:
                    factory = session_factory if session_factory is not None else get_session_factory()
                    async with factory() as session:
                        repo = LayaDecisionRepository(session=session)
                        reused = await repo.find_reusable_decision(decision_req, active_phase=phase)
                except Exception as repo_exc:
                    logger.debug("Database reusable decision lookup missed: %s", repo_exc)

        if reused is not None:
            envelope = reused
        else:
            adapter = state.get("_laya_adapter")
            owns_adapter = False
            if adapter is None:
                settings = get_settings()
                adapter = RemoteLayaDecisionAdapter(settings=settings)
                owns_adapter = True

            try:
                envelope = await adapter.query_decision(decision_req)
            except Exception as exc:
                envelope = LayaPolicyValidator.resolve_fallback(
                    decision_req,
                    DecisionStatus.FALLBACK_ERROR,
                    rationale=f"Fallback: {str(exc)}",
                    latency_ms=0,
                    required_evidence_satisfied=required_evidence_satisfied,
                    unhandled_browser_requests=unhandled_browser_requests,
                    remaining_browser_slots=remaining_browser_slots,
                    remaining_search_budget=remaining_search_budget,
                )
            finally:
                if owns_adapter and hasattr(adapter, "aclose"):
                    await adapter.aclose()

    # 6. Database persistence when session provided
    if state.get("_db_session"):
        repo = LayaDecisionRepository(session=state["_db_session"])
        await repo.persist_decision(
            envelope=envelope,
            context_version=context_version,
            allowed_choices=eligible_choices,
        )

    # 7. Record decision telemetry in state
    record = {
        "decision_id": str(envelope.decision_id),
        "phase": envelope.phase.value,
        "action": envelope.allowed_choice.value,
        "status": envelope.status.value,
        "confidence": envelope.confidence,
        "answer_confidence": envelope.answer_confidence,
        "model_version": envelope.model_version,
        "policy_version": envelope.policy_version,
        "rationale": envelope.rationale,
        "latency_ms": envelope.latency_ms,
        "idempotency_key": envelope.idempotency_key,
        "request_digest": envelope.request_digest,
        "created_at": envelope.created_at,
        "context_version": context_version,
        "allowed_choices": [a.value for a in eligible_choices],
    }
    updated_decisions = list(laya_decisions)
    updated_decisions.append(record)

    # 8. Action enactment
    if envelope.allowed_choice == DecisionAction.DISPATCH_EVIDENCE_SEARCH:
        dest_hash = hashlib.sha256(dest_name.encode("utf-8")).hexdigest()
        dest_names = [d["name"] for d in destinations_info if d.get("name")] or [dest_name]
        queries = [
            f"{dest_name} attractions activities",
            f"{dest_name} lodging hotels",
        ]
        for extra_dest in dest_names[1:]:
            queries.append(f"{extra_dest} attractions activities")
        tool_call_budget = max(5, len(dest_names) * 3)
        cost_budget_minor = max(500, len(dest_names) * 150)
        search_task = {
            "worker": "EVIDENCE",
            "action": "collect",
            "payload": {
                "queries": queries,
                "budget": {
                    "cost_per_call_minor": 50,
                    "currency": "INR",
                    "remaining_tool_calls": tool_call_budget,
                    "remaining_cost_minor": cost_budget_minor,
                },
                "destination": dest_name,
                "destinations": dest_names,
                "origin": brief.get("origin_name", ""),
                "categories": ["attractions", "lodging", "transit"],
            },
            "idempotency_key": f"{exec_uuid}:collect:{dest_hash[:16]}",
            "deadline_seconds": 60,
            "max_attempts": 3,
        }
        return {
            "pending_tasks": [search_task],
            "current_step": "evidence_search_routed",
            "evidence_routing_action": DecisionAction.DISPATCH_EVIDENCE_SEARCH.value,
            "laya_decisions": updated_decisions,
        }

    elif envelope.allowed_choice == DecisionAction.DISPATCH_BROWSER_ESCALATION:
        return {
            "pending_tasks": [],
            "current_step": "browser_escalation_routed",
            "evidence_routing_action": DecisionAction.DISPATCH_BROWSER_ESCALATION.value,
            "laya_decisions": updated_decisions,
        }

    else:
        unresolved_after_hydration = [
            d["name"]
            for d in destinations_info
            if d.get("needs_coords") and d["name"] not in resolved_dest_coords
        ]
        if unresolved_after_hydration:
            raise UnresolvedLocationError(
                "Unresolved location coordinates: could not resolve verified coordinates for "
                f"destination(s): {', '.join(unresolved_after_hydration)}."
            )
        eval_update: dict[str, Any] = {
            "pending_tasks": [],
            "current_step": "deterministic_evaluation_routed",
            "evidence_routing_action": DecisionAction.PROCEED_DETERMINISTIC_EVALUATION.value,
            "laya_decisions": updated_decisions,
        }
        needs_hydration = {
            d["name"]: resolved_dest_coords[d["name"]]
            for d in destinations_info
            if d.get("needs_coords") and d["name"] in resolved_dest_coords
        }
        if needs_hydration:
            updated_places = []
            for place in discovered_places:
                if isinstance(place, dict) and place.get("name") in needs_hydration:
                    new_lat, new_lng = needs_hydration[place["name"]]
                    updated_places.append(
                        {**place, "lat": new_lat, "lng": new_lng, "confidence": 0.9}
                    )
                else:
                    updated_places.append(place)
            eval_update["discovered_places"] = updated_places

            if isinstance(brief, dict) and isinstance(brief.get("destinations"), list):
                updated_brief_dests = []
                for bd in brief["destinations"]:
                    if isinstance(bd, dict) and str(bd.get("name", "")).strip() in needs_hydration:
                        new_lat, new_lng = needs_hydration[str(bd["name"]).strip()]
                        updated_brief_dests.append(
                            {**bd, "latitude": new_lat, "longitude": new_lng, "confidence": 0.9}
                        )
                    else:
                        updated_brief_dests.append(bd)
                eval_update["brief"] = {**brief, "destinations": updated_brief_dests}
        return eval_update


def await_evidence_results_node(state: TripPlanningState) -> dict[str, Any]:
    """Clears dispatched pending tasks and yields control back to route_evidence_decision on resume."""
    return {
        "pending_tasks": [],
        "current_step": "awaiting_evidence_results",
    }


def route_evidence_decision_edge(state: TripPlanningState) -> str:
    """Routes based on evidence decision action."""
    action = state.get("evidence_routing_action")
    if action == DecisionAction.DISPATCH_BROWSER_ESCALATION.value:
        return TripPlanningNode.ESCALATE_DYNAMIC_EVIDENCE
    elif action == DecisionAction.DISPATCH_EVIDENCE_SEARCH.value:
        return TripPlanningNode.AWAIT_EVIDENCE_RESULTS
    return TripPlanningNode.SOLVE_SCHEDULE


def escalate_dynamic_evidence_edge(state: TripPlanningState) -> str:
    """Routes to await_evidence_results if browser tasks are pending, else to solve_schedule."""
    if state.get("pending_tasks"):
        return TripPlanningNode.AWAIT_EVIDENCE_RESULTS
    return TripPlanningNode.SOLVE_SCHEDULE


# --- Graph Construction ---


def build_trip_planning_graph() -> StateGraph[TripPlanningState, Any, Any, Any]:
    graph: StateGraph[TripPlanningState, Any, Any, Any] = StateGraph(TripPlanningState)

    graph.add_node(TripPlanningNode.PARSE_BRIEF, parse_and_validate_brief_node)
    graph.add_node(TripPlanningNode.DISCOVER_CANDIDATES, discover_candidates_node)
    graph.add_node(TripPlanningNode.ROUTE_EVIDENCE_DECISION, route_evidence_decision_node)
    graph.add_node(TripPlanningNode.AWAIT_EVIDENCE_RESULTS, await_evidence_results_node)
    graph.add_node(TripPlanningNode.ESCALATE_DYNAMIC_EVIDENCE, escalate_dynamic_evidence_node)
    graph.add_node(TripPlanningNode.SOLVE_SCHEDULE, solve_schedule_node)
    graph.add_node(TripPlanningNode.FETCH_TRAVEL_OFFERS, fetch_travel_offers_node)
    graph.add_node(TripPlanningNode.COMPUTE_BUDGET, compute_budget_node)
    graph.add_node(TripPlanningNode.SYNTHESIZE_AGENTIC_ITINERARY, synthesize_agentic_itinerary_node)
    graph.add_node(TripPlanningNode.SYNTHESIZE_PROPOSAL, synthesize_proposal_node)

    graph.add_edge(START, TripPlanningNode.PARSE_BRIEF)
    graph.add_edge(TripPlanningNode.PARSE_BRIEF, TripPlanningNode.DISCOVER_CANDIDATES)
    graph.add_edge(TripPlanningNode.DISCOVER_CANDIDATES, TripPlanningNode.ROUTE_EVIDENCE_DECISION)
    graph.add_conditional_edges(
        TripPlanningNode.ROUTE_EVIDENCE_DECISION,
        route_evidence_decision_edge,
        {
            TripPlanningNode.AWAIT_EVIDENCE_RESULTS: TripPlanningNode.AWAIT_EVIDENCE_RESULTS,
            TripPlanningNode.ESCALATE_DYNAMIC_EVIDENCE: TripPlanningNode.ESCALATE_DYNAMIC_EVIDENCE,
            TripPlanningNode.SOLVE_SCHEDULE: TripPlanningNode.SOLVE_SCHEDULE,
        },
    )
    graph.add_conditional_edges(
        TripPlanningNode.ESCALATE_DYNAMIC_EVIDENCE,
        escalate_dynamic_evidence_edge,
        {
            TripPlanningNode.AWAIT_EVIDENCE_RESULTS: TripPlanningNode.AWAIT_EVIDENCE_RESULTS,
            TripPlanningNode.SOLVE_SCHEDULE: TripPlanningNode.SOLVE_SCHEDULE,
        },
    )
    graph.add_edge(TripPlanningNode.AWAIT_EVIDENCE_RESULTS, TripPlanningNode.ROUTE_EVIDENCE_DECISION)
    graph.add_edge(TripPlanningNode.SOLVE_SCHEDULE, TripPlanningNode.FETCH_TRAVEL_OFFERS)
    graph.add_edge(TripPlanningNode.FETCH_TRAVEL_OFFERS, TripPlanningNode.COMPUTE_BUDGET)
    graph.add_edge(TripPlanningNode.COMPUTE_BUDGET, TripPlanningNode.SYNTHESIZE_AGENTIC_ITINERARY)
    graph.add_edge(TripPlanningNode.SYNTHESIZE_AGENTIC_ITINERARY, TripPlanningNode.SYNTHESIZE_PROPOSAL)
    graph.add_edge(TripPlanningNode.SYNTHESIZE_PROPOSAL, END)

    return graph


def compile_trip_planning_workflow(checkpointer: Any | None = None) -> Any:
    """Compiles the trip planning StateGraph with the required yield/interrupt boundaries."""
    return build_trip_planning_graph().compile(
        checkpointer=checkpointer,
        interrupt_before=[TripPlanningNode.AWAIT_EVIDENCE_RESULTS],
    )


trip_planning_workflow = compile_trip_planning_workflow()
