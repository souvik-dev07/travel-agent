"""Unit tests for Aviationstack flights, SerpAPI hotels, and Gemini 2.5 Pro itinerary synthesis."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import date
from decimal import Decimal
from typing import Any

import httpx
import pytest

from contracts.decision import (
    DecisionAction,
    DecisionEnvelope,
    DecisionStatus,
    LayaDecisionPort,
    LayaDecisionRequest,
)
from contracts.money import BudgetCategory, Currency
from contracts.travel_offers import ProviderAvailabilityStatus
from contracts.trips import DestinationPoint, TransportMode, TripBrief
from functions.orchestrator.graphs.trip_planner.graph import compile_trip_planning_workflow
from functions.orchestrator.graphs.trip_planner.providers import (
    AviationstackFlightAdapter,
    GeminiItinerarySynthesizer,
    IrctcDevTrainAdapter,
    OpenFuelPriceAdapter,
    SerpApiFlightAdapter,
    SerpApiHotelAdapter,
    resolve_airport_iata,
    resolve_station_code,
)


def test_resolve_airport_iata() -> None:
    assert resolve_airport_iata("Kolkata") == "CCU"
    assert resolve_airport_iata("Bagdogra (IXB)") == "IXB"
    assert resolve_airport_iata("DEL") == "DEL"
    assert resolve_airport_iata("Darjeeling, West Bengal") == "IXB"
    assert resolve_airport_iata("Jorhat") == "JRH"
    assert resolve_airport_iata("Unknown Tiny Hamlet") is None


@pytest.mark.asyncio
async def test_aviationstack_flight_adapter_parses_schedules_without_fake_price() -> None:
    secret_key = "aviation-secret-xyz"

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["access_key"] == secret_key
        assert request.url.params["dep_iata"] == "CCU"
        assert request.url.params["arr_iata"] == "DEL"
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "flight_status": "scheduled",
                        "airline": {"name": "IndiGo", "iata": "6E"},
                        "flight": {"number": "204", "iata": "6E204"},
                        "departure": {
                            "airport": "Netaji Subhas Chandra Bose Intl",
                            "iata": "CCU",
                            "terminal": "2",
                            "scheduled": "2026-12-01T08:15:00+00:00",
                        },
                        "arrival": {
                            "airport": "Indira Gandhi Intl",
                            "iata": "DEL",
                            "terminal": "1",
                            "scheduled": "2026-12-01T10:40:00+00:00",
                        },
                    }
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = AviationstackFlightAdapter(
        api_key=secret_key,
        base_url="http://api.aviationstack.com/v1",
        client=client,
    )
    flights, diag = await adapter.search_flights("Kolkata", "Delhi")
    await client.aclose()

    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(flights) == 1
    assert flights[0].airline_name == "IndiGo"
    assert flights[0].flight_iata == "6E204"
    assert flights[0].price is None
    assert "without ticket fares" in (flights[0].price_unknown_reason or "")
    assert secret_key not in diag.message


@pytest.mark.asyncio
async def test_aviationstack_handles_https_restricted_and_unconfigured_without_key_leak() -> None:
    unconf = AviationstackFlightAdapter(api_key="")
    flights, diag = await unconf.search_flights("Kolkata", "Delhi")
    assert flights == []
    assert diag.status == ProviderAvailabilityStatus.UNCONFIGURED

    secret_key = "secret-av-key-999"

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            403,
            json={
                "error": {
                    "code": "https_access_restricted",
                    "message": "Access Restricted - Your current Subscription Plan does not support HTTPS Encryption.",
                }
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = AviationstackFlightAdapter(api_key=secret_key, client=client)
    flights, diag = await adapter.search_flights("Kolkata", "Delhi")
    await client.aclose()

    assert flights == []
    assert diag.status == ProviderAvailabilityStatus.ERROR
    assert "http://api.aviationstack.com/v1" in diag.message
    assert secret_key not in diag.message


@pytest.mark.asyncio
async def test_serpapi_hotel_adapter_parses_decimal_rates_and_preserves_unknowns() -> None:
    secret_key = "serp-secret-abc"

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["engine"] == "google_hotels"
        assert request.url.params["api_key"] == secret_key
        return httpx.Response(
            200,
            json={
                "properties": [
                    {
                        "name": "Mayfair Hill Resort",
                        "hotel_class": "4-star hotel",
                        "overall_rating": 4.6,
                        "reviews": 840,
                        "check_in_time": "2:00 PM",
                        "check_out_time": "11:00 AM",
                        "gps_coordinates": {"latitude": 27.041, "longitude": 88.266},
                        "rate_per_night": {"extracted_lowest": 6250},
                        "total_rate": {"extracted_lowest": 12500},
                        "amenities": ["Free Wi-Fi", "Breakfast included"],
                        "link": "https://example.com/mayfair",
                    },
                    {
                        "name": "Summit Pine Villa",
                        "overall_rating": 4.2,
                        # Missing rate_per_night -> must stay None with explicit reason, never 0
                    },
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = SerpApiHotelAdapter(api_key=secret_key, client=client)
    hotels, diag = await adapter.search_hotels(
        "Darjeeling", check_in_date="2026-12-01", check_out_date="2026-12-03", adults=2
    )
    await client.aclose()

    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(hotels) == 2
    assert hotels[0].rate_per_night is not None
    assert hotels[0].rate_per_night.amount == Decimal("6250.000000")
    assert hotels[0].rate_per_night.currency == Currency.INR
    assert hotels[1].rate_per_night is None
    assert hotels[1].rate_unknown_reason is not None
    assert secret_key not in diag.message


@pytest.mark.asyncio
async def test_serpapi_hotel_adapter_handles_rate_limit_and_unconfigured() -> None:
    unconf = SerpApiHotelAdapter(api_key="")
    hotels, diag = await unconf.search_hotels(
        "Darjeeling", check_in_date="2026-12-01", check_out_date="2026-12-03"
    )
    assert hotels == []
    assert diag.status == ProviderAvailabilityStatus.UNCONFIGURED

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": "Too many requests"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = SerpApiHotelAdapter(api_key="serp-key", client=client)
    hotels, diag = await adapter.search_hotels(
        "Darjeeling", check_in_date="2026-12-01", check_out_date="2026-12-03"
    )
    await client.aclose()

    assert hotels == []
    assert diag.status == ProviderAvailabilityStatus.ERROR
    assert "429" in diag.message


@pytest.mark.asyncio
async def test_gemini_itinerary_synthesizer_uses_default_gemini_schema() -> None:
    unconf = GeminiItinerarySynthesizer(api_key="", openrouter_api_key="", nim_api_key="")
    itinerary, diag = await unconf.synthesize(
        brief={}, schedule={}, flights=[], hotels=[], budget_summary={}, provider_diagnostics=[]
    )
    assert itinerary is None
    assert diag.status == ProviderAvailabilityStatus.UNCONFIGURED

    async def fake_generate(model_name: str, prompt: str) -> str:
        assert model_name == "gemini-flash-latest"
        assert "6E204" in prompt
        assert "Mayfair Hill Resort" in prompt
        return json.dumps(
            {
                "summary": "2-day Darjeeling trip flying 6E204 and staying at Mayfair Hill Resort.",
                "selected_flights": ["IndiGo 6E204 (CCU -> IXB)"],
                "selected_hotels": ["Mayfair Hill Resort"],
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": "Arrival & Mall Road",
                        "recommended_flight": "IndiGo 6E204",
                        "recommended_hotel": "Mayfair Hill Resort",
                        "activities": [
                            {
                                "time_slot": "Afternoon",
                                "title": "Hotel Check-in",
                                "location": "Mayfair Hill Resort",
                                "notes": "Check in at 2:00 PM.",
                            }
                        ],
                        "logistics_notes": "Ticket fare to be confirmed at booking.",
                    }
                ],
                "travel_tips": ["Carry warm layers."],
                "caveats": ["Aviationstack does not provide ticket fares."],
            }
        )

    synth = GeminiItinerarySynthesizer(api_key="test-key", generate_fn=fake_generate)
    itinerary, diag = await synth.synthesize(
        brief={"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
        schedule={"stops": [], "legs": []},
        flights=[{"flight_iata": "6E204", "airline_name": "IndiGo"}],
        hotels=[{"name": "Mayfair Hill Resort"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert itinerary is not None
    assert itinerary.model_used == "gemini-flash-latest"
    assert itinerary.grounded_in_live_offers is True
    assert itinerary.days[0].recommended_hotel == "Mayfair Hill Resort"


class _StubProceedLayaAdapter(LayaDecisionPort):
    is_fixture = True

    async def query_decision(self, request: LayaDecisionRequest) -> DecisionEnvelope:
        return DecisionEnvelope(
            decision_id=request.decision_id or uuid.uuid4(),
            decision_type=request.decision_type,
            phase=request.phase,
            execution_id=request.execution_id,
            trip_id=request.trip_id,
            idempotency_key=request.idempotency_key,
            allowed_choice=DecisionAction.PROCEED_DETERMINISTIC_EVALUATION,
            status=DecisionStatus.VALIDATED,
            confidence=0.95,
            answer_confidence=0.95,
            model_version="stub",
            policy_version="laya-policy-v1",
            rationale="Proceed with deterministic schedule",
            latency_ms=1,
            request_digest="stub-digest",
            created_at="2026-12-01T00:00:00Z",
        )

    async def check_health(self) -> bool:
        return True


@pytest.mark.asyncio
async def test_trip_planning_workflow_end_to_end_with_flights_hotels_and_gemini() -> None:
    def flight_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["engine"] == "google_flights"
        assert request.url.params["departure_id"] == "CCU"
        assert request.url.params["arrival_id"] == "IXB"
        return httpx.Response(
            200,
            json={
                "search_metadata": {"google_flights_url": "https://www.google.com/travel/flights?sample"},
                "best_flights": [
                    {
                        "flights": [
                            {
                                "departure_airport": {
                                    "name": "Netaji Subhas Chandra Bose Intl",
                                    "id": "CCU",
                                    "time": "2026-12-01 07:00",
                                },
                                "arrival_airport": {
                                    "name": "Bagdogra Airport",
                                    "id": "IXB",
                                    "time": "2026-12-01 08:15",
                                },
                                "duration": 75,
                                "airline": "Air India",
                                "flight_number": "AI 763",
                                "travel_class": "Economy",
                            }
                        ],
                        "total_duration": 75,
                        "price": 8995,
                    }
                ],
            },
        )

    def hotel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "properties": [
                    {
                        "name": "Elgin Darjeeling",
                        "hotel_class": "4-star hotel",
                        "overall_rating": 4.5,
                        "rate_per_night": {"extracted_lowest": 7200},
                        "total_rate": {"extracted_lowest": 14400},
                    }
                ]
            },
        )

    async def fake_gemini(model_name: str, _: str) -> str:
        return json.dumps(
            {
                "summary": f"Generated with {model_name}",
                "selected_flights": ["Air India AI 763"],
                "selected_hotels": ["Elgin Darjeeling"],
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": "Fly to Bagdogra & Darjeeling",
                        "recommended_flight": "Air India AI 763",
                        "recommended_hotel": "Elgin Darjeeling",
                        "activities": [],
                    }
                ],
                "travel_tips": [],
                "caveats": [],
            }
        )

    flight_client = httpx.AsyncClient(transport=httpx.MockTransport(flight_handler))
    hotel_client = httpx.AsyncClient(transport=httpx.MockTransport(hotel_handler))
    brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Darjeeling",
                latitude=27.041,
                longitude=88.2663,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        adults=2,
        rooms=1,
        preferred_modes=[TransportMode.FLIGHT],
    )

    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/darjeeling",
                            "content_hash": "hash-darjeeling-1",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Darjeeling tea estates and Himalayan viewpoints.",
                            "artifact_ref": {
                                "latitude": 27.041,
                                "longitude": 88.2663,
                            },
                        }
                    ]
                }
            },
            "_flight_adapter": SerpApiFlightAdapter(
                api_key="serp-flight-key",
                client=flight_client,
            ),
            "_hotel_adapter": SerpApiHotelAdapter(
                api_key="serp-key",
                client=hotel_client,
            ),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="gem-key",
                generate_fn=fake_gemini,
            ),
        }
    )
    await flight_client.aclose()
    await hotel_client.aclose()

    assert result["status"] == "completed"
    proposal = result["proposal"]
    assert len(proposal["flights"]) == 1
    assert proposal["flights"][0]["flight_iata"] == "AI 763"
    assert Decimal(str(proposal["flights"][0]["price"]["amount"])) == Decimal("8995.000000")
    assert proposal["flights"][0]["booking_url"] == "https://www.google.com/travel/flights?sample"
    assert len(proposal["hotels"]) == 1
    assert proposal["hotels"][0]["name"] == "Elgin Darjeeling"
    assert proposal["agentic_itinerary"]["model_used"] == "gemini-flash-latest"

    accomm_lines = [
        line
        for line in proposal["budget_lines"]
        if line["category"] == BudgetCategory.ACCOMMODATION.value
    ]
    assert len(accomm_lines) == 1
    assert Decimal(str(accomm_lines[0]["amount"])) == Decimal("7200.000000")
    assert accomm_lines[0]["estimated"] is False
    assert accomm_lines[0]["source_ref"] == "serpapi_google_hotels"

    flight_lines = [
        line
        for line in proposal["budget_lines"]
        if line["source_ref"] == "serpapi_google_flights"
    ]
    assert len(flight_lines) == 1
    assert Decimal(str(flight_lines[0]["amount"])) == Decimal("8995.000000")
    assert flight_lines[0]["estimated"] is False
    assert proposal["budget_summary"]["is_complete"] is True

    # Flight mode must not invent petrol fuel or road toll lines
    road_lines = [
        line
        for line in proposal["budget_lines"]
        if line["source_ref"] != "serpapi_google_flights"
        and line["category"] in (BudgetCategory.TRANSPORT.value, BudgetCategory.TOLLS_AND_FEES.value)
    ]
    assert road_lines == []


@pytest.mark.asyncio
async def test_gemini_error_diagnostic_includes_code_without_key_leak() -> None:
    secret_key = "AIzaTestSecretShouldNotLeak"

    class FakeClientError(Exception):
        def __init__(self, message: str, code: int) -> None:
            super().__init__(message)
            self.code = code

    async def failing_generate(_: str, __: str) -> str:
        raise FakeClientError(f"403 PERMISSION_DENIED for key {secret_key}", 403)

    synth = GeminiItinerarySynthesizer(api_key=secret_key, generate_fn=failing_generate)
    itinerary, diag = await synth.synthesize(
        brief={}, schedule={}, flights=[], hotels=[], budget_summary={}, provider_diagnostics=[]
    )
    assert itinerary is None
    assert diag.status == ProviderAvailabilityStatus.ERROR
    assert "403" in diag.message
    assert "FakeClientError" in diag.message
    assert secret_key not in diag.message


@pytest.mark.asyncio
async def test_placeholder_destination_coords_hydrate_from_verified_gps_evidence() -> None:
    """Placeholder fallback centroid (20.5937, 78.9629) or confidence=0 hydrates real GPS from evidence."""
    from functions.orchestrator.decision.policy import InsufficientRequiredEvidenceError

    brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Jorhat",
                latitude=20.5937,
                longitude=78.9629,
                confidence=0.0,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        preferred_modes=[TransportMode.FLIGHT],
    )
    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://www.google.com/maps/search?api=1&query=Jorhat+Science+Centre",
                            "content_hash": "hash-jorhat-1",
                            "extraction_method": "SERPAPI_SEARCH",
                            "excerpt_text": "Place: Jorhat Science Centre | Address: Jorhat, Assam 785001, India",
                            "artifact_ref": {
                                "gps": {"latitude": 26.7561, "longitude": 94.2104},
                            },
                        }
                    ]
                }
            },
            "_flight_adapter": AviationstackFlightAdapter(api_key=""),
            "_hotel_adapter": SerpApiHotelAdapter(api_key=""),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="", openrouter_api_key="", nim_api_key=""
            ),
        }
    )

    assert result["status"] == "completed"
    hydrated_stop = result["discovered_places"][0]
    assert hydrated_stop["lat"] == pytest.approx(26.7561)
    assert hydrated_stop["lng"] == pytest.approx(94.2104)

    # Real (non-placeholder) destination coordinates still reject observations > 100 km away
    strict_brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Jorhat",
                latitude=26.7509,
                longitude=94.2037,
                confidence=1.0,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
    )
    with pytest.raises(InsufficientRequiredEvidenceError):
        await graph.ainvoke(
            {
                "trip_id": str(uuid.uuid4()),
                "version": 1,
                "execution_id": str(uuid.uuid4()),
                "brief": strict_brief.model_dump(mode="json"),
                "static_search_completed": True,
                "_offline_fixture_mode": True,
                "_laya_adapter": _StubProceedLayaAdapter(),
                "task_outputs": {
                    "ev1": {
                        "observations": [
                            {
                                "canonical_url": "https://example.com/wrong-place",
                                "content_hash": "hash-far-1",
                                "extraction_method": "SERPAPI_SEARCH",
                                "excerpt_text": "Jorhat mentioned far away in Mumbai",
                                "artifact_ref": {"gps": {"latitude": 19.0760, "longitude": 72.8777}},
                            }
                        ]
                    }
                },
            }
        )


def test_parenthesized_destination_matches_alias_evidence_and_rejects_name_only() -> None:
    """Coorg (Madikeri) matches Madikeri Fort GPS evidence while still rejecting name-only/far obs."""
    from functions.orchestrator.graphs.trip_planner.graph import (
        _is_valid_source_evidence_for_destination,
    )

    valid_obs = {
        "canonical_url": "https://www.karnatakatourism.org/",
        "content_hash": "hash-madikeri-1",
        "extraction_method": "SERPAPI_SEARCH",
        "excerpt_text": "Place: Madikeri Fort | Address: Fort Rd, Stuart Hill, Madikeri, Karnataka 571201, India",
        "artifact_ref": {"gps": {"latitude": 12.4211, "longitude": 75.7387}},
    }
    assert _is_valid_source_evidence_for_destination(
        valid_obs, "Coorg (Madikeri)", 12.4244, 75.7382
    )

    name_only_obs = {
        **valid_obs,
        "excerpt_text": "Madikeri",
    }
    assert not _is_valid_source_evidence_for_destination(
        name_only_obs, "Coorg (Madikeri)", 12.4244, 75.7382
    )

    far_obs = {
        **valid_obs,
        "artifact_ref": {"gps": {"latitude": 28.6139, "longitude": 77.2090}},
    }
    assert not _is_valid_source_evidence_for_destination(
        far_obs, "Coorg (Madikeri)", 12.4244, 75.7382
    )


@pytest.mark.asyncio
async def test_serpapi_flight_adapter_parses_fares_and_preserves_unknowns() -> None:
    unconf = SerpApiFlightAdapter(api_key="")
    flights, diag = await unconf.search_flights("Kolkata", "Delhi", outbound_date="2026-12-05")
    assert flights == []
    assert diag.status == ProviderAvailabilityStatus.UNCONFIGURED

    secret_key = "serp-flight-secret-123"

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["engine"] == "google_flights"
        assert request.url.params["api_key"] == secret_key
        return httpx.Response(
            200,
            json={
                "search_metadata": {"google_flights_url": "https://www.google.com/travel/flights?q=ccu-del"},
                "best_flights": [
                    {
                        "flights": [
                            {
                                "departure_airport": {"name": "CCU", "id": "CCU", "time": "2026-12-05 05:55"},
                                "arrival_airport": {"name": "DEL", "id": "DEL", "time": "2026-12-05 08:25"},
                                "duration": 150,
                                "airline": "Air India Express",
                                "flight_number": "IX 1198",
                                "travel_class": "Economy",
                                "airplane": "Airbus A320neo",
                            }
                        ],
                        "total_duration": 150,
                        "price": 8995,
                    }
                ],
                "other_flights": [
                    {
                        "flights": [
                            {
                                "departure_airport": {"name": "CCU", "id": "CCU", "time": "2026-12-05 10:00"},
                                "arrival_airport": {"name": "BOM", "id": "BOM", "time": "2026-12-05 12:30"},
                                "airline": "IndiGo",
                                "flight_number": "6E 101",
                            },
                            {
                                "departure_airport": {"name": "BOM", "id": "BOM", "time": "2026-12-05 14:00"},
                                "arrival_airport": {"name": "DEL", "id": "DEL", "time": "2026-12-05 16:15"},
                                "airline": "IndiGo",
                                "flight_number": "6E 202",
                            },
                        ],
                        "total_duration": 375,
                    }
                ],
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = SerpApiFlightAdapter(api_key=secret_key, client=client)
    flights, diag = await adapter.search_flights("Kolkata", "Delhi", outbound_date="2026-12-05")
    await client.aclose()

    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(flights) == 2
    assert flights[0].price is not None
    assert flights[0].price.amount == Decimal("8995.000000")
    assert flights[0].stops == 0
    assert flights[0].booking_url == "https://www.google.com/travel/flights?q=ccu-del"
    assert flights[1].stops == 1
    assert flights[1].flight_number == "6E 101 / 6E 202"
    assert flights[1].price is None
    assert flights[1].price_unknown_reason is not None
    assert secret_key not in diag.message


@pytest.mark.asyncio
async def test_serpapi_flight_adapter_handles_rate_limit_without_key_leak() -> None:
    secret_key = "serp-secret-429"

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": "Rate limit exceeded"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = SerpApiFlightAdapter(api_key=secret_key, client=client)
    flights, diag = await adapter.search_flights("Kolkata", "Delhi", outbound_date="2026-12-05")
    await client.aclose()

    assert flights == []
    assert diag.status == ProviderAvailabilityStatus.ERROR
    assert "429" in diag.message
    assert secret_key not in diag.message


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "mode",
    [
        TransportMode.CAR_PETROL,
        TransportMode.MOTORCYCLE_PETROL,
        TransportMode.TRAIN,
        TransportMode.BUS,
    ],
)
async def test_non_flight_modes_skip_serpapi_flights_and_only_fetch_hotels(
    mode: TransportMode,
) -> None:
    def flight_handler(_: httpx.Request) -> httpx.Response:
        raise AssertionError("Flight API must not be called for non-flight modes")

    hotel_call_count = 0

    def hotel_handler(_: httpx.Request) -> httpx.Response:
        nonlocal hotel_call_count
        hotel_call_count += 1
        return httpx.Response(
            200,
            json={
                "properties": [
                    {
                        "name": "Elgin Darjeeling",
                        "hotel_class": "4-star hotel",
                        "overall_rating": 4.5,
                        "rate_per_night": {"extracted_lowest": 7200},
                        "total_rate": {"extracted_lowest": 14400},
                    }
                ]
            },
        )

    async def fake_gemini(model_name: str, _: str) -> str:
        return json.dumps(
            {
                "summary": f"Generated with {model_name} for {mode.value}",
                "selected_flights": [],
                "selected_hotels": ["Elgin Darjeeling"],
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": f"Travel via {mode.value} to Darjeeling",
                        "recommended_flight": None,
                        "recommended_hotel": "Elgin Darjeeling",
                        "activities": [],
                    }
                ],
                "travel_tips": [],
                "caveats": [],
            }
        )

    flight_client = httpx.AsyncClient(transport=httpx.MockTransport(flight_handler))
    hotel_client = httpx.AsyncClient(transport=httpx.MockTransport(hotel_handler))
    brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Darjeeling",
                latitude=27.041,
                longitude=88.2663,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        adults=2,
        rooms=1,
        preferred_modes=[mode],
    )

    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/darjeeling",
                            "content_hash": "hash-darjeeling-1",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Darjeeling tea estates and Himalayan viewpoints.",
                            "artifact_ref": {
                                "latitude": 27.041,
                                "longitude": 88.2663,
                            },
                        }
                    ]
                }
            },
            "_flight_adapter": SerpApiFlightAdapter(
                api_key="serp-flight-key",
                client=flight_client,
            ),
            "_train_adapter": IrctcDevTrainAdapter(api_key=""),
            "_hotel_adapter": SerpApiHotelAdapter(
                api_key="serp-hotel-key",
                client=hotel_client,
            ),
            "_fuel_adapter": OpenFuelPriceAdapter(),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="gem-key",
                generate_fn=fake_gemini,
            ),
        }
    )
    await flight_client.aclose()
    await hotel_client.aclose()

    assert result["status"] == "completed"
    assert hotel_call_count == 1
    proposal = result["proposal"]
    assert proposal["flights"] == []
    assert len(proposal["hotels"]) == 1

    diag_providers = {d["provider"] for d in proposal["provider_diagnostics"]}
    assert "serpapi_google_flights" not in diag_providers
    assert "aviationstack" not in diag_providers
    assert "serpapi_hotels" in diag_providers

    source_refs = {line.get("source_ref") for line in proposal["budget_lines"]}
    assert "serpapi_google_flights" not in source_refs
    if mode in (TransportMode.CAR_PETROL, TransportMode.MOTORCYCLE_PETROL):
        assert any(
            line["category"] in (BudgetCategory.TRANSPORT.value, BudgetCategory.TOLLS_AND_FEES.value)
            for line in proposal["budget_lines"]
        )
    else:
        assert f"{mode.value}_unquoted" in source_refs


def test_resolve_station_code() -> None:
    assert resolve_station_code("Kolkata") == "HWH"
    assert resolve_station_code("Delhi") == "NDLS"
    assert resolve_station_code("Darjeeling, West Bengal") == "NJP"
    assert resolve_station_code("Howrah (HWH)") == "HWH"
    assert resolve_station_code("CSMT") == "CSMT"
    assert resolve_station_code("Unknown Remote Hamlet") is None


@pytest.mark.asyncio
async def test_irctc_dev_train_adapter_parses_shapes_stations_and_redacts_secrets() -> None:
    unconf = IrctcDevTrainAdapter(api_key="")
    trains, diag = await unconf.search_trains("Delhi", "Mumbai")
    assert trains == []
    assert diag.provider == "irctc_dev"
    assert diag.status == ProviderAvailabilityStatus.UNCONFIGURED

    secret_key = "irctc-secret-abc"

    def top_level_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/trains/search"
        assert request.url.params["from"] == "NDLS"
        assert request.url.params["to"] == "CSMT"
        assert request.url.params["date"] == "2026-12-05"
        assert request.headers["x-api-key"] == secret_key
        return httpx.Response(
            200,
            json={
                "success": True,
                "from": "NDLS",
                "to": "CSMT",
                "date": "2026-12-05",
                "trains": [
                    {
                        "trainNumber": "12951",
                        "trainName": "MUMBAI RAJDHANI",
                        "departureTime": "16:55",
                        "arrivalTime": "08:35+1",
                        "duration": "15h 40m",
                        "distance": "1384 km",
                        "runningDays": ["M", "T", "W", "T", "F", "S", "S"],
                        "classes": ["1A", "2A", "3A"],
                    }
                ],
            },
        )

    client1 = httpx.AsyncClient(transport=httpx.MockTransport(top_level_handler))
    adapter1 = IrctcDevTrainAdapter(api_key=secret_key, client=client1)
    trains1, diag1 = await adapter1.search_trains(
        "Delhi", "Mumbai", outbound_date="2026-12-05"
    )
    await client1.aclose()

    assert diag1.provider == "irctc_dev"
    assert diag1.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(trains1) == 1
    assert trains1[0].train_number == "12951"
    assert trains1[0].distance_km == 1384
    assert trains1[0].running_days == "M, T, W, T, F, S, S"
    assert trains1[0].travel_class == "1A, 2A, 3A"
    assert trains1[0].source == "irctc_dev"
    assert trains1[0].fare is None
    assert trains1[0].fare_unknown_reason is not None

    def dict_error_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            json={"success": False, "error": f"Invalid key {secret_key}"},
        )

    client2 = httpx.AsyncClient(transport=httpx.MockTransport(dict_error_handler))
    adapter2 = IrctcDevTrainAdapter(api_key=secret_key, client=client2)
    trains2, diag2 = await adapter2.search_trains("Delhi", "Mumbai")
    await client2.aclose()

    assert trains2 == []
    assert diag2.provider == "irctc_dev"
    assert diag2.status == ProviderAvailabilityStatus.ERROR
    assert secret_key not in diag2.message

    def nested_and_station_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/trains/stations":
            assert request.headers["x-api-key"] == secret_key
            assert request.url.params["q"] == "Silchar Town"
            return httpx.Response(
                200,
                json={"success": True, "stations": [{"code": "SCL", "name": "SILCHAR"}]},
            )
        assert request.url.path == "/api/v1/trains/search"
        assert request.url.params["from"] == "NDLS"
        assert request.url.params["to"] == "SCL"
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "trains": [
                        {
                            "trainNumber": "14038",
                            "trainName": "PORVOTR S KRNTI",
                            "originCode": "NDLS",
                            "destinationCode": "SCL",
                            "departure": "23:45",
                            "arrival": "04:45+2",
                            "duration": "29h 00m",
                            "classes": ["1A", "2A", "3A"],
                            "runningDays": {"mon": True, "tue": False, "wed": True},
                            "totalFare": 2950,
                        }
                    ]
                },
            },
        )

    client3 = httpx.AsyncClient(transport=httpx.MockTransport(nested_and_station_handler))
    adapter3 = IrctcDevTrainAdapter(api_key=secret_key, client=client3)
    trains3, diag3 = await adapter3.search_trains("Delhi", "Silchar Town")
    await client3.aclose()

    assert diag3.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(trains3) == 1
    assert trains3[0].train_number == "14038"
    assert trains3[0].to_station_code == "SCL"
    assert trains3[0].travel_class == "1A, 2A, 3A"
    assert trains3[0].running_days == "MON, WED"
    assert trains3[0].fare is not None
    assert trains3[0].fare.amount == Decimal("2950")

    def live_irctc_data_list_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/trains/search"
        assert request.url.params["from"] == "NDLS"
        assert request.url.params["to"] == "GD"
        assert request.headers["x-api-key"] == secret_key
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": [
                    {
                        "trainNo": "12556",
                        "trainName": "GORAKHDHAM EXP",
                        "trainType": "SUPERFAST",
                        "fromStation": "NDLS",
                        "toStation": "GD",
                        "fromStationName": "NEW DELHI",
                        "toStationName": "GONDA JN",
                        "departure": "21:25",
                        "arrival": "07:00",
                        "durationMin": 575,
                        "durationStr": "9:35",
                        "runningDays": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
                        "distance": "631",
                        "estimatedFare": 372,
                        "halts": 4,
                    }
                ],
                "source": "irctc-api",
            },
        )

    client4 = httpx.AsyncClient(transport=httpx.MockTransport(live_irctc_data_list_handler))
    adapter4 = IrctcDevTrainAdapter(api_key=secret_key, client=client4)
    trains4, diag4 = await adapter4.search_trains("NDLS", "GD", outbound_date="2026-10-24")
    await client4.aclose()

    assert diag4.status == ProviderAvailabilityStatus.AVAILABLE
    assert len(trains4) == 1
    assert trains4[0].train_number == "12556"
    assert trains4[0].from_station_code == "NDLS"
    assert trains4[0].to_station_code == "GD"
    assert trains4[0].travel_time == "9:35"
    assert trains4[0].travel_class == "SUPERFAST"
    assert trains4[0].distance_km == 631
    assert trains4[0].fare is not None
    assert trains4[0].fare.amount == Decimal("372")


@pytest.mark.asyncio
async def test_openfuel_price_adapter_parses_petrol_diesel_aliases_and_errors() -> None:
    openfuel_payload = {
        "last_updated_ist": "2026-12-03T03:20:29+05:30",
        "source": "businesstoday.in",
        "petrol": [
            {"city": "Mumbai", "state": "Maharashtra", "price": 113.18},
            {"city": "Bangalore", "state": "Karnataka", "price": 110.82},
        ],
        "diesel": [
            {"city": "Mumbai", "state": "Maharashtra", "price": 92.15},
            {"city": "Bangalore", "state": "Karnataka", "price": 96.40},
        ],
    }

    client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json=openfuel_payload))
    )
    adapter = OpenFuelPriceAdapter(
        prices_url="https://raw.githubusercontent.com/SHN2004/OpenFuel/main/prices.json",
        client=client,
    )

    quote_mumbai, diag_mumbai = await adapter.get_live_fuel_price("Mumbai (Bandra)")
    assert diag_mumbai.provider == "openfuel"
    assert diag_mumbai.status == ProviderAvailabilityStatus.AVAILABLE
    assert quote_mumbai is not None
    assert quote_mumbai.city == "Mumbai"
    assert quote_mumbai.source == "openfuel"
    assert quote_mumbai.petrol_price_per_liter is not None
    assert quote_mumbai.petrol_price_per_liter.amount == Decimal("113.18")
    assert quote_mumbai.diesel_price_per_liter is not None
    assert quote_mumbai.diesel_price_per_liter.amount == Decimal("92.15")

    quote_blr, diag_blr = await adapter.get_live_fuel_price("Bengaluru")
    assert diag_blr.status == ProviderAvailabilityStatus.AVAILABLE
    assert quote_blr is not None
    assert quote_blr.city == "Bangalore"
    assert quote_blr.petrol_price_per_liter is not None
    assert quote_blr.petrol_price_per_liter.amount == Decimal("110.82")

    missing_quote, missing_diag = await adapter.get_live_fuel_price("Atlantis")
    assert missing_quote is None
    assert missing_diag.status == ProviderAvailabilityStatus.UNAVAILABLE
    await client.aclose()

    err_client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(500, text="Server Error"))
    )
    err_adapter = OpenFuelPriceAdapter(client=err_client)
    err_quote, err_diag = await err_adapter.get_live_fuel_price("Mumbai")
    await err_client.aclose()
    assert err_quote is None
    assert err_diag.status == ProviderAvailabilityStatus.ERROR


@pytest.mark.asyncio
async def test_train_mode_workflow_calls_irctc_and_hotels_without_flights_or_fuel() -> None:
    def fail_handler(_: httpx.Request) -> httpx.Response:
        raise AssertionError("Unrequested provider must not be called in TRAIN mode")

    def train_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/trains/search"
        assert request.url.params["from"] == "HWH"
        assert request.url.params["to"] == "NJP"
        return httpx.Response(
            200,
            json={
                "success": True,
                "trains": [
                    {
                        "trainNumber": "12343",
                        "trainName": "DARJEELING MAIL",
                        "originCode": "SDAH",
                        "destinationCode": "NJP",
                        "departureTime": "22:05",
                        "arrivalTime": "08:00+1",
                        "duration": "09h 55m",
                        "distance": "565 km",
                        "runningDays": ["M", "T", "W", "T", "F", "S", "S"],
                    }
                ],
            },
        )

    def hotel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "properties": [
                    {
                        "name": "Elgin Darjeeling",
                        "rate_per_night": {"extracted_lowest": 6800},
                    }
                ]
            },
        )

    async def fake_gemini(model_name: str, prompt: str) -> str:
        assert "12343" in prompt
        return json.dumps(
            {
                "summary": f"Train trip using {model_name}",
                "selected_flights": [],
                "selected_trains": ["12343 DARJEELING MAIL"],
                "selected_hotels": ["Elgin Darjeeling"],
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": "Board Darjeeling Mail",
                        "recommended_train": "12343 DARJEELING MAIL",
                        "recommended_hotel": "Elgin Darjeeling",
                        "activities": [],
                    }
                ],
                "travel_tips": [],
                "caveats": [],
            }
        )

    flight_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
    fuel_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
    train_client = httpx.AsyncClient(transport=httpx.MockTransport(train_handler))
    hotel_client = httpx.AsyncClient(transport=httpx.MockTransport(hotel_handler))

    brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Darjeeling",
                latitude=27.041,
                longitude=88.2663,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        adults=2,
        rooms=1,
        preferred_modes=[TransportMode.TRAIN],
    )

    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/darjeeling",
                            "content_hash": "hash-darjeeling-1",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Darjeeling tea estates and Himalayan viewpoints.",
                            "artifact_ref": {"latitude": 27.041, "longitude": 88.2663},
                        }
                    ]
                }
            },
            "_flight_adapter": SerpApiFlightAdapter(api_key="k", client=flight_client),
            "_fuel_adapter": OpenFuelPriceAdapter(client=fuel_client),
            "_train_adapter": IrctcDevTrainAdapter(api_key="irctc-k", client=train_client),
            "_hotel_adapter": SerpApiHotelAdapter(api_key="serp-k", client=hotel_client),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="gem-key", generate_fn=fake_gemini
            ),
        }
    )
    await flight_client.aclose()
    await fuel_client.aclose()
    await train_client.aclose()
    await hotel_client.aclose()

    assert result["status"] == "completed"
    proposal = result["proposal"]
    assert proposal["flights"] == []
    assert proposal["fuel_price"] is None
    assert len(proposal["trains"]) == 1
    assert proposal["trains"][0]["train_number"] == "12343"
    assert proposal["agentic_itinerary"]["selected_trains"] == ["12343 DARJEELING MAIL"]
    train_lines = [
        line for line in proposal["budget_lines"] if line.get("source_ref") == "irctc_dev"
    ]
    assert len(train_lines) == 1
    assert train_lines[0]["amount"] is None


@pytest.mark.asyncio
async def test_car_petrol_workflow_uses_openfuel_live_fuel_price_in_road_budget() -> None:
    def fail_handler(_: httpx.Request) -> httpx.Response:
        raise AssertionError("Flight/Train APIs must not be called for CAR_PETROL")

    def fuel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "last_updated_ist": "2026-12-03T03:20:29+05:30",
                "source": "businesstoday.in",
                "petrol": [{"city": "Kolkata", "state": "West Bengal", "price": 105.50}],
                "diesel": [{"city": "Kolkata", "state": "West Bengal", "price": 92.00}],
            },
        )

    def hotel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "properties": [
                    {
                        "name": "Elgin Darjeeling",
                        "rate_per_night": {"extracted_lowest": 6800},
                    }
                ]
            },
        )

    async def fake_gemini(_: str, prompt: str) -> str:
        assert "105.50" in prompt
        return json.dumps(
            {
                "summary": "Road trip with live Kolkata petrol price.",
                "selected_flights": [],
                "selected_trains": [],
                "selected_hotels": ["Elgin Darjeeling"],
                "days": [],
                "travel_tips": [],
                "caveats": [],
            }
        )

    flight_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
    train_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
    fuel_client = httpx.AsyncClient(transport=httpx.MockTransport(fuel_handler))
    hotel_client = httpx.AsyncClient(transport=httpx.MockTransport(hotel_handler))

    brief = TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Darjeeling",
                latitude=27.041,
                longitude=88.2663,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        preferred_modes=[TransportMode.CAR_PETROL],
    )

    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/darjeeling",
                            "content_hash": "hash-darjeeling-1",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Darjeeling tea estates and Himalayan viewpoints.",
                            "artifact_ref": {"latitude": 27.041, "longitude": 88.2663},
                        }
                    ]
                }
            },
            "_flight_adapter": SerpApiFlightAdapter(api_key="k", client=flight_client),
            "_train_adapter": IrctcDevTrainAdapter(api_key="k", client=train_client),
            "_fuel_adapter": OpenFuelPriceAdapter(client=fuel_client),
            "_hotel_adapter": SerpApiHotelAdapter(api_key="serp-k", client=hotel_client),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="gem-key", generate_fn=fake_gemini
            ),
        }
    )
    await flight_client.aclose()
    await train_client.aclose()
    await fuel_client.aclose()
    await hotel_client.aclose()

    assert result["status"] == "completed"
    proposal = result["proposal"]
    assert proposal["flights"] == []
    assert proposal["trains"] == []
    assert proposal["fuel_price"]["city"] == "Kolkata"
    assert Decimal(str(proposal["fuel_price"]["petrol_price_per_liter"]["amount"])) == Decimal("105.50")

    live_fuel_lines = [
        line
        for line in proposal["budget_lines"]
        if line.get("source_ref") == "openfuel_live_fuel_price"
    ]
    assert len(live_fuel_lines) >= 1
    assert Decimal(str(live_fuel_lines[0]["amount"])) > Decimal("0")


@pytest.mark.asyncio
async def test_gemini_auto_failover_selects_next_available_free_model() -> None:
    attempted: list[str] = []

    class TransientGeminiError(Exception):
        def __init__(self, message: str, code: int) -> None:
            super().__init__(message)
            self.code = code

    async def failover_generate(model_name: str, _: str) -> str:
        attempted.append(model_name)
        if model_name == "gemini-3.8-flash":
            raise TransientGeminiError("503 UNAVAILABLE", 503)
        if model_name == "gemini-3.7-flash":
            raise TransientGeminiError("429 RESOURCE_EXHAUSTED", 429)
        return json.dumps(
            {
                "summary": f"Recovered on {model_name}",
                "selected_flights": [],
                "selected_trains": [],
                "selected_hotels": ["Elgin Darjeeling"],
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": "Arrival",
                        "recommended_hotel": "Elgin Darjeeling",
                        "activities": [],
                    }
                ],
                "travel_tips": [],
                "caveats": [],
            }
        )

    synth = GeminiItinerarySynthesizer(
        api_key="gem-key",
        model_name="gemini-3.8-flash",
        fallback_models=["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"],
        generate_fn=failover_generate,
    )
    itinerary, diag = await synth.synthesize(
        brief={"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
        schedule={"stops": [], "legs": []},
        flights=[],
        hotels=[{"name": "Elgin Darjeeling"}],
        budget_summary={},
        provider_diagnostics=[],
    )

    assert attempted == ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"]
    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert diag.provider == "gemini"
    assert itinerary is not None
    assert itinerary.model_used == "gemini-3.6-flash"
    assert "auto-failed over" in diag.message


@pytest.mark.asyncio
async def test_openrouter_auto_fallback_when_gemini_fails_or_unconfigured() -> None:
    or_secret = "or-secret-123"

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        assert request.headers["authorization"] == f"Bearer {or_secret}"
        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == "openrouter/free"
        assert body["response_format"] == {"type": "json_object"}
        return httpx.Response(
            200,
            json={
                "model": "google/gemma-3-27b-it:free",
                "choices": [
                    {
                        "message": {
                            "content": (
                                "```json\n"
                                + json.dumps(
                                    {
                                        "summary": "OpenRouter itinerary",
                                        "selected_flights": [],
                                        "selected_trains": [],
                                        "selected_hotels": ["Mayfair"],
                                        "days": [
                                            {
                                                "day_number": 1,
                                                "date": "2026-12-01",
                                                "title": "Day 1",
                                                "recommended_hotel": "Mayfair",
                                                "activities": [],
                                            }
                                        ],
                                        "travel_tips": [],
                                        "caveats": [],
                                    }
                                )
                                + "\n```"
                            )
                        }
                    }
                ],
            },
        )

    # Case 1: Gemini unconfigured -> OpenRouter auto free model
    client1 = httpx.AsyncClient(transport=httpx.MockTransport(ok_handler))
    synth1 = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key=or_secret,
        openrouter_model="openrouter/free",
        openrouter_client=client1,
    )
    itin1, diag1 = await synth1.synthesize(
        brief={"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await client1.aclose()

    assert diag1.status == ProviderAvailabilityStatus.AVAILABLE
    assert diag1.provider == "openrouter"
    assert itin1 is not None
    assert itin1.model_used == "openrouter:google/gemma-3-27b-it:free"

    # Case 2: All Gemini candidates raise 503 -> OpenRouter fallback succeeds
    class ServerErr(Exception):
        def __init__(self, msg: str, code: int) -> None:
            super().__init__(msg)
            self.code = code

    async def always_503(_: str, __: str) -> str:
        raise ServerErr("503 UNAVAILABLE", 503)

    client2 = httpx.AsyncClient(transport=httpx.MockTransport(ok_handler))
    synth2 = GeminiItinerarySynthesizer(
        api_key="gem-key",
        fallback_models=["gemini-3.8-flash", "gemini-3.5-flash"],
        generate_fn=always_503,
        openrouter_api_key=or_secret,
        openrouter_model="openrouter/free",
        openrouter_client=client2,
    )
    itin2, diag2 = await synth2.synthesize(
        brief={"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await client2.aclose()

    assert diag2.status == ProviderAvailabilityStatus.AVAILABLE
    assert diag2.provider == "openrouter"
    assert itin2 is not None
    assert itin2.model_used == "openrouter:google/gemma-3-27b-it:free"

    # Case 3: OpenRouter 429 error redacts secret
    def err_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": f"Rate limit on {or_secret}"}})

    client3 = httpx.AsyncClient(transport=httpx.MockTransport(err_handler))
    synth3 = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key=or_secret,
        openrouter_model="openrouter/free",
        openrouter_client=client3,
    )
    itin3, diag3 = await synth3.synthesize(
        brief={},
        schedule={},
        flights=[],
        hotels=[],
        budget_summary={},
        provider_diagnostics=[],
    )
    await client3.aclose()

    assert itin3 is None
    assert diag3.status == ProviderAvailabilityStatus.ERROR
    assert or_secret not in diag3.message


@pytest.mark.asyncio
async def test_auto_model_settings_and_openrouter_retries_without_response_format() -> None:
    from config.config import Settings

    cfg = Settings(_env_file=None, OPENROUTER_MODEL="auto")
    assert cfg.GEMINI_MODEL == "auto"
    assert cfg.OPENROUTER_MODEL == "openrouter/free"

    seen_bodies: list[dict[str, Any]] = []

    def retry_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        seen_bodies.append(body)
        if "response_format" in body:
            return httpx.Response(
                400,
                json={"error": {"message": "response_format is not supported by this free provider"}},
            )
        return httpx.Response(
            200,
            json={
                "model": "meta-llama/llama-3.3-70b-instruct:free",
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "summary": "Retried without response_format.",
                                    "selected_flights": [],
                                    "selected_trains": [],
                                    "selected_hotels": ["Mayfair"],
                                    "days": [],
                                    "travel_tips": [],
                                    "caveats": [],
                                }
                            )
                        }
                    }
                ],
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(retry_handler))
    synth = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="or-retry-key",
        openrouter_model="auto",
        openrouter_client=client,
    )
    itinerary, diag = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await client.aclose()

    assert len(seen_bodies) == 2
    assert seen_bodies[0]["model"] == "openrouter/free"
    assert "response_format" in seen_bodies[0]
    assert seen_bodies[1]["model"] == "openrouter/free"
    assert "response_format" not in seen_bodies[1]
    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert itinerary is not None
    assert itinerary.model_used == "openrouter:meta-llama/llama-3.3-70b-instruct:free"


@pytest.mark.parametrize(
    ("mode", "expected_leg_mode"),
    [
        (TransportMode.CAR_PETROL, "car"),
        (TransportMode.MOTORCYCLE_PETROL, "motorcycle"),
    ],
)
@pytest.mark.asyncio
async def test_car_and_bike_modes_use_osrmroute_with_coordinates_and_geometry(
    mode: TransportMode,
    expected_leg_mode: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing
    from config.config import Settings

    osrm_key = "osrm-workflow-key"
    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            ROUTING_PROVIDER="osrm",
            OSRM_API_KEY=osrm_key,
            OSRM_BASE_URL="https://osrmroute.com/api/v1/osrm",
        ),
    )

    seen_paths: list[str] = []

    def osrm_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == f"Bearer {osrm_key}"
        assert "77.594600,12.971600;76.639400,12.295800" in request.url.path
        seen_paths.append(request.url.path)
        if "/table/v1/driving/" in request.url.path:
            return httpx.Response(
                200,
                json={
                    "code": "Ok",
                    "durations": [[0, 10800], [10800, 0]],
                    "distances": [[0, 148500], [148500, 0]],
                },
            )
        return httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [
                    {
                        "distance": 148500.0,
                        "duration": 10800.0,
                        "geometry": {
                            "type": "LineString",
                            "coordinates": [
                                [77.5946, 12.9716],
                                [77.1200, 12.6400],
                                [76.6394, 12.2958],
                            ],
                        },
                    }
                ],
            },
        )

    def fail_handler(_: httpx.Request) -> httpx.Response:
        raise AssertionError("Flight/Train APIs must not run for road trips")

    def fuel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "petrol": [{"city": "Bangalore", "state": "Karnataka", "price": 102.00}],
                "diesel": [{"city": "Bangalore", "state": "Karnataka", "price": 90.00}],
            },
        )

    def hotel_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"properties": [{"name": "Royal Orchid", "rate_per_night": {"extracted_lowest": 4500}}]},
        )

    async def fake_gemini(_: str, __: str) -> str:
        return json.dumps(
            {
                "summary": "Road itinerary with OSRMRoute geometry.",
                "selected_flights": [],
                "selected_trains": [],
                "selected_hotels": ["Royal Orchid"],
                "days": [],
                "travel_tips": [],
                "caveats": [],
            }
        )

    flight_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
    fuel_client = httpx.AsyncClient(transport=httpx.MockTransport(fuel_handler))
    hotel_client = httpx.AsyncClient(transport=httpx.MockTransport(hotel_handler))

    brief = TripBrief(
        origin_name="Bengaluru",
        origin_lat=12.9716,
        origin_lng=77.5946,
        destinations=[
            DestinationPoint(
                name="Mysuru",
                latitude=12.2958,
                longitude=76.6394,
                stay_days=2,
            )
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        preferred_modes=[mode],
    )

    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/mysuru",
                            "content_hash": "hash-mysuru-1",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Mysuru heritage route.",
                            "artifact_ref": {"latitude": 12.2958, "longitude": 76.6394},
                        }
                    ]
                }
            },
            "_routing_transport": httpx.MockTransport(osrm_handler),
            "_flight_adapter": SerpApiFlightAdapter(api_key="k", client=flight_client),
            "_fuel_adapter": OpenFuelPriceAdapter(client=fuel_client),
            "_hotel_adapter": SerpApiHotelAdapter(api_key="serp-k", client=hotel_client),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="gem-key", generate_fn=fake_gemini
            ),
        }
    )
    await flight_client.aclose()
    await fuel_client.aclose()
    await hotel_client.aclose()

    assert result["status"] == "completed"
    assert len(seen_paths) == 2
    assert seen_paths[0].startswith("/api/v1/osrm/table/v1/driving/")
    assert seen_paths[1].startswith("/api/v1/osrm/route/v1/driving/")

    proposal = result["proposal"]
    schedule = proposal["schedule"]
    assert schedule["routing_provider"] == "osrmroute"
    assert schedule["legs"][0]["distance_km"] == pytest.approx(148.5)
    assert schedule["legs"][0]["duration_minutes"] == 180
    assert schedule["legs"][0]["mode"] == expected_leg_mode
    assert schedule["geometry_geojson"]["geometry"]["type"] == "LineString"
    assert len(schedule["geometry_geojson"]["geometry"]["coordinates"]) == 3

    osrm_diags = [d for d in proposal["provider_diagnostics"] if d["provider"] == "osrmroute"]
    assert len(osrm_diags) == 1
    assert osrm_diags[0]["status"] == ProviderAvailabilityStatus.AVAILABLE.value


@pytest.mark.asyncio
async def test_placeholder_origin_and_unhydrated_destination_fail_closed_before_solver(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unknown/placeholder origin or unhydrated destination never reaches ItineraryScheduler or routing."""
    from pydantic import ValidationError

    from contracts.trips import UnresolvedLocationError
    from functions.optimizer.solver import ItineraryScheduler
    from functions.orchestrator.graphs.trip_planner.graph import (
        parse_and_validate_brief_node,
        solve_schedule_node,
    )

    solver_calls: list[str] = []

    def fail_if_solver_called(*args: Any, **kwargs: Any) -> Any:
        solver_calls.append("called")
        raise AssertionError("ItineraryScheduler.solve_schedule must not run with unresolved coordinates")

    monkeypatch.setattr(ItineraryScheduler, "solve_schedule", fail_if_solver_called)

    # 1. TripBrief schema rejects placeholder origin coordinates
    with pytest.raises(ValidationError, match="Unresolved location coordinates"):
        TripBrief(
            origin_name="Unknown Origin City",
            origin_lat=20.5937,
            origin_lng=78.9629,
            destinations=[
                DestinationPoint(name="Goa", latitude=15.2993, longitude=74.1240, stay_days=2)
            ],
            start_date=date(2026, 12, 1),
            end_date=date(2026, 12, 3),
        )

    # 2. Graph entry node rejects raw dict with placeholder origin
    with pytest.raises(UnresolvedLocationError, match="Unknown Origin City"):
        parse_and_validate_brief_node(
            {
                "brief": {
                    "origin_name": "Unknown Origin City",
                    "origin_lat": 20.5937,
                    "origin_lng": 78.9629,
                    "destinations": [
                        {"name": "Goa", "latitude": 15.2993, "longitude": 74.1240, "stay_days": 2}
                    ],
                    "start_date": "2026-12-01",
                    "end_date": "2026-12-03",
                }
            }
        )

    # 3. Unresolved destination after GPS/evidence search fails before solver runs
    unresolved_brief = TripBrief(
        origin_name="Mumbai",
        origin_lat=19.0760,
        origin_lng=72.8777,
        destinations=[
            DestinationPoint(name="Goa", latitude=15.2993, longitude=74.1240, stay_days=2),
            DestinationPoint(
                name="Nowhereville",
                latitude=20.5937,
                longitude=78.9629,
                confidence=0.0,
                stay_days=2,
            ),
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 5),
        preferred_modes=[TransportMode.CAR_PETROL],
    )
    graph = compile_trip_planning_workflow()
    with pytest.raises(UnresolvedLocationError, match="Nowhereville"):
        await graph.ainvoke(
            {
                "trip_id": str(uuid.uuid4()),
                "version": 1,
                "execution_id": str(uuid.uuid4()),
                "brief": unresolved_brief.model_dump(mode="json"),
                "static_search_completed": True,
                "remaining_search_budget": 0,
                "_offline_fixture_mode": True,
                "_laya_adapter": _StubProceedLayaAdapter(),
                "task_outputs": {
                    "ev1": {
                        "observations": [
                            {
                                "canonical_url": "https://example.com/nowhereville",
                                "content_hash": "hash-nowhere-1",
                                "extraction_method": "SERPAPI_SEARCH",
                                "excerpt_text": "Nowhereville guide without real GPS",
                                "artifact_ref": {"gps": {"latitude": 20.5937, "longitude": 78.9629}},
                            }
                        ]
                    }
                },
            }
        )

    # 4. Direct call to solve_schedule_node also fails closed on placeholder destination coords
    with pytest.raises(UnresolvedLocationError, match="Nowhereville"):
        await solve_schedule_node(
            {
                "brief": unresolved_brief.model_dump(mode="json"),
                "discovered_places": [
                    {"name": "Goa", "lat": 15.2993, "lng": 74.1240, "confidence": 1.0, "stay_minutes": 360},
                    {
                        "name": "Nowhereville",
                        "lat": 20.5937,
                        "lng": 78.9629,
                        "confidence": 0.0,
                        "stay_minutes": 360,
                    },
                ],
            }
        )

    assert solver_calls == []


@pytest.mark.asyncio
async def test_osrm_provider_failure_surfaces_diagnostic_without_placeholder_fallback() -> None:
    """Backend/provider failures with valid coordinates report errors explicitly instead of falling back."""

    def failing_osrm(_: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"message": "OSRM upstream unavailable"})

    brief = TripBrief(
        origin_name="Bengaluru",
        origin_lat=12.9716,
        origin_lng=77.5946,
        destinations=[
            DestinationPoint(name="Mysuru", latitude=12.2958, longitude=76.6394, stay_days=2)
        ],
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 3),
        preferred_modes=[TransportMode.CAR_PETROL],
    )
    graph = compile_trip_planning_workflow()
    result: dict[str, Any] = await graph.ainvoke(
        {
            "trip_id": str(uuid.uuid4()),
            "version": 1,
            "execution_id": str(uuid.uuid4()),
            "brief": brief.model_dump(mode="json"),
            "static_search_completed": True,
            "_offline_fixture_mode": True,
            "_laya_adapter": _StubProceedLayaAdapter(),
            "task_outputs": {
                "ev1": {
                    "observations": [
                        {
                            "canonical_url": "https://tourism.example/mysuru",
                            "content_hash": "hash-mysuru-err",
                            "extraction_method": "HTTP_HTML",
                            "excerpt_text": "Mysuru heritage route.",
                            "artifact_ref": {"latitude": 12.2958, "longitude": 76.6394},
                        }
                    ]
                }
            },
            "_routing_transport": httpx.MockTransport(failing_osrm),
            "_flight_adapter": AviationstackFlightAdapter(api_key=""),
            "_hotel_adapter": SerpApiHotelAdapter(api_key=""),
            "_itinerary_synthesizer": GeminiItinerarySynthesizer(
                api_key="", openrouter_api_key="", nim_api_key=""
            ),
        }
    )

    assert result["status"] == "completed"
    osrm_diags = [d for d in result["provider_diagnostics"] if d["provider"] == "osrmroute"]
    assert len(osrm_diags) == 1
    assert osrm_diags[0]["status"] == ProviderAvailabilityStatus.ERROR.value
    assert "OSRMRoute unavailable" in osrm_diags[0]["message"]
    stops = result["proposal"]["schedule"]["stops"]
    assert [(round(s["latitude"], 4), round(s["longitude"], 4)) for s in stops] == [
        (12.9716, 77.5946),
        (12.2958, 76.6394),
    ]


def _sample_itinerary_json(summary: str) -> str:
    return json.dumps(
        {
            "summary": summary,
            "selected_flights": [],
            "selected_trains": [],
            "selected_hotels": ["Mayfair"],
            "days": [
                {
                    "day_number": 1,
                    "date": "2026-12-01",
                    "title": "Arrival",
                    "recommended_hotel": "Mayfair",
                    "activities": [],
                }
            ],
            "travel_tips": [],
            "caveats": [],
        }
    )


@pytest.mark.asyncio
async def test_startup_selection_once_reused_across_compilations_without_state_pollution() -> None:
    """Startup probe skips failing model once per worker and reuses winner across compilations."""
    from functions.orchestrator.graphs.trip_planner.graph import synthesize_agentic_itinerary_node
    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    class Err503(Exception):
        code = 503

    probe_calls: list[str] = []
    synth_calls: list[str] = []

    async def probe_gemini(model_name: str) -> str:
        probe_calls.append(model_name)
        if model_name == "gemini-bad-1":
            raise Err503("503 UNAVAILABLE")
        return '{"ok": true}'

    async def gen_gemini(model_name: str, _prompt: str) -> str:
        synth_calls.append(model_name)
        return _sample_itinerary_json(f"Plan by {model_name}")

    selector = ItineraryModelSelector()
    factory = lambda: GeminiItinerarySynthesizer(  # noqa: E731
        api_key="gem-secret-reuse",
        model_name="gemini-bad-1",
        fallback_models=["gemini-bad-1", "gemini-good-2", "gemini-good-3"],
        probe_fn=probe_gemini,
        generate_fn=gen_gemini,
        model_selector=selector,
        probe_on_first_use=True,
    )

    selected = await warm_itinerary_model_selector(factory())
    assert selected is not None
    assert selected.provider == "gemini"
    assert selected.model == "gemini-good-2"
    assert probe_calls == ["gemini-bad-1", "gemini-good-2"]

    for _ in range(3):
        node_out = await synthesize_agentic_itinerary_node(
            {
                "brief": {"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
                "optimized_schedule": {},
                "flight_options": [],
                "hotel_options": [{"name": "Mayfair"}],
                "budget_summary": {},
                "provider_diagnostics": [],
                "_itinerary_synthesizer": factory(),
            }
        )
        assert node_out["agentic_itinerary"]["model_used"] == "gemini-good-2"
        assert "_itinerary_synthesizer" not in node_out
        assert "model_selector" not in repr(node_out)

    # Probe ran only at startup; all 3 compilations went straight to the winning model.
    assert probe_calls == ["gemini-bad-1", "gemini-good-2"]
    assert synth_calls == ["gemini-good-2", "gemini-good-2", "gemini-good-2"]


@pytest.mark.asyncio
async def test_concurrent_startup_deduplicates_probe_requests() -> None:
    """Concurrent compilations hitting a cold selector trigger only a single startup probe."""
    import asyncio

    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    probe_calls: list[str] = []
    synth_calls: list[str] = []

    async def slow_probe(model_name: str) -> str:
        probe_calls.append(model_name)
        await asyncio.sleep(0.05)
        return '{"ok": true}'

    async def fast_generate(model_name: str, _prompt: str) -> str:
        synth_calls.append(model_name)
        return _sample_itinerary_json(f"Concurrent {model_name}")

    selector = ItineraryModelSelector()

    def make_synth() -> GeminiItinerarySynthesizer:
        return GeminiItinerarySynthesizer(
            api_key="gem-concurrent",
            fallback_models=["gemini-flash-latest", "gemini-2.5-flash"],
            probe_fn=slow_probe,
            generate_fn=fast_generate,
            model_selector=selector,
            probe_on_first_use=True,
        )

    results = await asyncio.gather(
        *[
            make_synth().synthesize(
                brief={"origin_name": "Delhi"},
                schedule={},
                flights=[],
                hotels=[{"name": "Mayfair"}],
                budget_summary={},
                provider_diagnostics=[],
            )
            for _ in range(5)
        ]
    )

    assert probe_calls == ["gemini-flash-latest"]
    assert synth_calls == ["gemini-flash-latest"] * 5
    for itin, diag in results:
        assert diag.status == ProviderAvailabilityStatus.AVAILABLE
        assert itin is not None
        assert itin.model_used == "gemini-flash-latest"


@pytest.mark.asyncio
async def test_startup_probe_degraded_mode_never_raises_and_recovers() -> None:
    """Total outage during startup probe completes cleanly without leaking secrets and recovers later."""
    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    secret_gem = "AIzaSecretProbeKey"
    secret_or = "or-secret-probe-key"
    allow_recovery = {"ok": False}

    class AuthErr(Exception):
        code = 403

    async def probe_gemini(_model: str) -> str:
        raise AuthErr(f"403 PERMISSION_DENIED for {secret_gem}")

    def or_handler(request: httpx.Request) -> httpx.Response:
        if not allow_recovery["ok"]:
            return httpx.Response(503, json={"error": {"message": f"Down {secret_or}"}})
        return httpx.Response(
            200,
            json={
                "model": "qwen/qwen3-next:free",
                "choices": [{"message": {"content": _sample_itinerary_json("Recovered")}}],
            },
        )

    or_client = httpx.AsyncClient(transport=httpx.MockTransport(or_handler))
    selector = ItineraryModelSelector(
        auth_error_cooldown_seconds=0.01,
        model_error_cooldown_seconds=0.01,
        startup_retry_cooldown_seconds=0.0,
    )
    synth = GeminiItinerarySynthesizer(
        api_key=secret_gem,
        fallback_models=["gemini-flash-latest"],
        probe_fn=probe_gemini,
        generate_fn=probe_gemini,
        openrouter_api_key=secret_or,
        openrouter_model="openrouter/free",
        openrouter_client=or_client,
        model_selector=selector,
        probe_on_first_use=True,
    )

    selected = await warm_itinerary_model_selector(synth)
    assert selected is None

    # Degraded runtime attempt returns bounded ERROR diagnostic with secrets redacted
    itin_fail, diag_fail = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin_fail is None
    assert diag_fail.status == ProviderAvailabilityStatus.ERROR
    assert secret_gem not in diag_fail.message
    assert secret_or not in diag_fail.message

    # Once OpenRouter recovers, synthesis succeeds without crashing
    allow_recovery["ok"] = True
    await asyncio.sleep(0.02)
    itin_ok, diag_ok = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await or_client.aclose()
    assert itin_ok is not None
    assert diag_ok.status == ProviderAvailabilityStatus.AVAILABLE
    assert itin_ok.model_used == "openrouter:qwen/qwen3-next:free"


@pytest.mark.asyncio
async def test_openrouter_dynamic_alias_preserved_and_skips_failing_gemini_on_reuse() -> None:
    """When startup selects openrouter/free fallback, alias stays dynamic and failing Gemini is skipped."""
    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    gemini_attempts: list[str] = []
    or_requested_models: list[str] = []

    class Err429(Exception):
        code = 429

    async def gemini_down(model_name: str, *_args: Any) -> str:
        gemini_attempts.append(model_name)
        raise Err429("429 RESOURCE_EXHAUSTED")

    async def probe_gemini_down(model_name: str) -> str:
        return await gemini_down(model_name)

    call_idx = {"n": 0}

    def or_handler(request: httpx.Request) -> httpx.Response:
        call_idx["n"] += 1
        body = json.loads(request.content.decode("utf-8"))
        or_requested_models.append(body["model"])
        resolved = (
            "google/gemma-3-27b-it:free"
            if call_idx["n"] == 1
            else ("meta-llama/llama-3.3-70b-instruct:free" if call_idx["n"] == 2 else "qwen/qwen3:free")
        )
        content = '{"ok": true}' if call_idx["n"] == 1 else _sample_itinerary_json(f"Call {call_idx['n']}")
        return httpx.Response(
            200,
            json={"model": resolved, "choices": [{"message": {"content": content}}]},
        )

    or_client = httpx.AsyncClient(transport=httpx.MockTransport(or_handler))
    selector = ItineraryModelSelector(model_error_cooldown_seconds=300.0)
    synth = GeminiItinerarySynthesizer(
        api_key="gem-key",
        fallback_models=["gemini-bad-a", "gemini-bad-b"],
        probe_fn=probe_gemini_down,
        generate_fn=gemini_down,
        openrouter_api_key="or-key",
        openrouter_model="auto",
        openrouter_client=or_client,
        model_selector=selector,
        probe_on_first_use=True,
    )

    selected = await warm_itinerary_model_selector(synth)
    assert selected is not None
    assert selected.provider == "openrouter"
    assert selected.model == "openrouter/free"
    assert selected.is_dynamic_alias is True

    gemini_attempts.clear()

    itin1, _ = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    itin2, _ = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await or_client.aclose()

    # Subsequent compilations go directly to OpenRouter alias without re-trying failed Gemini models
    assert gemini_attempts == []
    assert or_requested_models == ["openrouter/free", "openrouter/free", "openrouter/free"]
    assert itin1 is not None and itin1.model_used == "openrouter:meta-llama/llama-3.3-70b-instruct:free"
    assert itin2 is not None and itin2.model_used == "openrouter:qwen/qwen3:free"


@pytest.mark.asyncio
async def test_runtime_failure_cooldown_bounded_fallback_and_failed_discovery_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Runtime failure fails over once, caches new winner, cools failed model, and caches failed discovery."""
    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    discovery_calls = {"n": 0}

    class _FakeDiscoveryClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> _FakeDiscoveryClient:
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, *_args: Any, **_kwargs: Any) -> httpx.Response:
            discovery_calls["n"] += 1
            return httpx.Response(503, json={"error": "discovery down"})

    monkeypatch.setattr("functions.orchestrator.graphs.trip_planner.providers.httpx.AsyncClient", _FakeDiscoveryClient)

    class Err429(Exception):
        code = 429

    synth_calls: list[str] = []
    fail_primary = {"flag": False}

    async def probe_gemini(_model: str) -> str:
        return '{"ok": true}'

    async def gen_gemini(model_name: str, _prompt: str) -> str:
        synth_calls.append(model_name)
        if model_name == "gemini-flash-latest" and fail_primary["flag"]:
            raise Err429("429 quota exceeded")
        return _sample_itinerary_json(f"Using {model_name}")

    selector = ItineraryModelSelector(
        discovery_failure_ttl_seconds=120.0,
        model_error_cooldown_seconds=120.0,
    )
    synth = GeminiItinerarySynthesizer(
        api_key="gem-runtime",
        model_name="auto",
        fallback_models=["gemini-flash-latest", "gemini-2.5-flash"],
        probe_fn=probe_gemini,
        generate_fn=gen_gemini,
        model_selector=selector,
        probe_on_first_use=True,
        total_fallback_timeout_seconds=15.0,
    )

    # First ensure discovery failure cache deduplicates/caches failures
    assert await synth._discover_live_gemini_flash_models() == []
    assert await synth._discover_live_gemini_flash_models() == []
    assert discovery_calls["n"] == 1

    await warm_itinerary_model_selector(synth)
    assert selector.get_selected(synth._config_fingerprint).model == "gemini-flash-latest"  # type: ignore[union-attr]

    # Primary fails at runtime -> fails over to gemini-2.5-flash and updates cached winner
    fail_primary["flag"] = True
    itin1, diag1 = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin1 is not None
    assert itin1.model_used == "gemini-2.5-flash"
    assert "auto-failed over after gemini-flash-latest" in diag1.message

    # Next compilation goes straight to gemini-2.5-flash without repeating cooled gemini-flash-latest
    itin2, _ = await synth.synthesize(
        brief={"origin_name": "Kolkata"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin2 is not None
    assert itin2.model_used == "gemini-2.5-flash"
    assert synth_calls == ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash"]


@pytest.mark.asyncio
async def test_openrouter_fallback_respects_cooldown_and_recovers_after_expiry() -> None:
    """The final OpenRouter fallback skips cooling providers and retries after cooldown."""
    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    requested_models: list[str] = []

    def openrouter_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        requested_models.append(body["model"])
        return httpx.Response(
            200,
            json={
                "model": "qwen/qwen3:free",
                "choices": [{"message": {"content": _sample_itinerary_json("Recovered")}}],
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(openrouter_handler))
    selector = ItineraryModelSelector(model_error_cooldown_seconds=0.05)
    synthesizer = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="test-openrouter-key",
        openrouter_model="openrouter/free",
        openrouter_client=client,
        model_selector=selector,
        probe_on_first_use=False,
    )
    selector.record_failure(
        synthesizer._config_fingerprint,
        provider="openrouter",
        model="openrouter/free",
        status_code=503,
    )

    try:
        failed_itinerary, failed_diagnostic = await synthesizer.synthesize(
            brief={"origin_name": "Kolkata"},
            schedule={},
            flights=[],
            hotels=[],
            budget_summary={},
            provider_diagnostics=[],
        )
        assert failed_itinerary is None
        assert failed_diagnostic.status == ProviderAvailabilityStatus.ERROR
        assert requested_models == []

        await asyncio.sleep(0.06)
        recovered_itinerary, recovered_diagnostic = await synthesizer.synthesize(
            brief={"origin_name": "Kolkata"},
            schedule={},
            flights=[],
            hotels=[],
            budget_summary={},
            provider_diagnostics=[],
        )
        assert recovered_itinerary is not None
        assert recovered_diagnostic.status == ProviderAvailabilityStatus.AVAILABLE
        assert requested_models == ["openrouter/free"]
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_explicit_gemini_model_respected_and_retried_after_cooldown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Explicit GEMINI_MODEL skips auto discovery, fails over if down, and returns after cooldown."""
    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    async def fail_if_called(self: GeminiItinerarySynthesizer) -> list[str]:
        raise AssertionError("Auto discovery must not run when explicit GEMINI_MODEL is configured")

    monkeypatch.setattr(GeminiItinerarySynthesizer, "_discover_live_gemini_flash_models", fail_if_called)

    class Err503(Exception):
        code = 503

    fail_explicit = {"flag": False}
    clock = {"now": 100.0}
    monkeypatch.setattr("functions.orchestrator.graphs.trip_planner.providers.time.monotonic", lambda: clock["now"])

    calls: list[str] = []

    async def probe_fn(model_name: str) -> str:
        calls.append(f"probe:{model_name}")
        if model_name == "gemini-2.5-flash" and fail_explicit["flag"]:
            raise Err503("503 down")
        return '{"ok": true}'

    async def gen_fn(model_name: str, _prompt: str) -> str:
        calls.append(f"gen:{model_name}")
        if model_name == "gemini-2.5-flash" and fail_explicit["flag"]:
            raise Err503("503 down")
        return _sample_itinerary_json(f"Explicit {model_name}")

    selector = ItineraryModelSelector(model_error_cooldown_seconds=5.0)
    synth = GeminiItinerarySynthesizer(
        api_key="gem-explicit",
        model_name="gemini-2.5-flash",
        fallback_models=["gemini-flash-latest"],
        probe_fn=probe_fn,
        generate_fn=gen_fn,
        model_selector=selector,
        probe_on_first_use=True,
    )

    itin1, _ = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin1 is not None and itin1.model_used == "gemini-2.5-flash"

    # Simulate explicit model outage -> fails over cleanly to fallback model
    fail_explicit["flag"] = True
    itin2, _ = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin2 is not None and itin2.model_used == "gemini-flash-latest"

    # Advance clock past 5s cooldown and restore explicit model -> re-selects gemini-2.5-flash
    clock["now"] += 6.0
    fail_explicit["flag"] = False
    itin3, _ = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin3 is not None and itin3.model_used == "gemini-2.5-flash"


def test_selector_cache_survives_separate_asyncio_run_event_loops() -> None:
    """Warm Lambda containers calling asyncio.run() per invocation reuse cached selection safely."""
    import asyncio

    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    probe_count = {"n": 0}
    synth_calls: list[str] = []

    async def probe_fn(_model: str) -> str:
        probe_count["n"] += 1
        return '{"ok": true}'

    async def gen_fn(model_name: str, _prompt: str) -> str:
        synth_calls.append(model_name)
        return _sample_itinerary_json(model_name)

    selector = ItineraryModelSelector()

    def build() -> GeminiItinerarySynthesizer:
        return GeminiItinerarySynthesizer(
            api_key="gem-lambda",
            fallback_models=["gemini-flash-latest"],
            probe_fn=probe_fn,
            generate_fn=gen_fn,
            model_selector=selector,
            probe_on_first_use=True,
        )

    async def run_first() -> None:
        await warm_itinerary_model_selector(build())

    async def run_second() -> str:
        itin, _ = await build().synthesize(
            brief={"origin_name": "Kolkata"},
            schedule={},
            flights=[],
            hotels=[{"name": "Mayfair"}],
            budget_summary={},
            provider_diagnostics=[],
        )
        assert itin is not None
        return itin.model_used

    asyncio.run(run_first())
    used = asyncio.run(run_second())
    assert used == "gemini-flash-latest"
    assert probe_count["n"] == 1
    assert synth_calls == ["gemini-flash-latest"]


@pytest.mark.asyncio
async def test_health_endpoint_exposes_safe_allow_listed_itinerary_model_status(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /health returns allow-listed model selection status and scope with zero credentials."""
    from fastapi.testclient import TestClient

    from config.config import settings as app_settings
    from functions.api.app import create_app
    from functions.orchestrator.graphs.trip_planner.providers import (
        get_default_model_selector,
        reset_default_model_selector,
    )

    reset_default_model_selector()
    fake_gem_key = "AIzaSyFakeSecretGeminiKey987654"
    fake_or_key = "sk-or-v1-FakeSecretOpenRouterKey987"
    monkeypatch.setattr(app_settings, "GEMINI_API_KEY", fake_gem_key)
    monkeypatch.setattr(app_settings, "OPENROUTER_API_KEY", fake_or_key)
    monkeypatch.setattr(app_settings, "ENVIRONMENT", "local")
    monkeypatch.setattr(app_settings, "ENABLE_LOCAL_OUTBOX_RUNNER", False)

    client = TestClient(create_app())

    # 1. Selected Gemini
    selector = get_default_model_selector()
    selector.record_success("fp-test", provider="gemini", model="gemini-2.5-flash", probed=True)
    resp1 = client.get("/health")
    assert resp1.status_code == 200
    body1 = resp1.json()
    assert body1["status"] == "ok"
    assert body1["service"] == "travel-backend"
    assert body1["version"] == "0.1.0"
    assert set(body1["itinerary_model"].keys()) == {
        "status",
        "provider",
        "model",
        "is_dynamic_alias",
        "scope",
        "credentials_configured",
        "last_checked_at",
    }
    assert body1["itinerary_model"]["status"] == "selected"
    assert body1["itinerary_model"]["provider"] == "gemini"
    assert body1["itinerary_model"]["model"] == "gemini-2.5-flash"
    assert body1["itinerary_model"]["scope"] == "api_process_only"
    assert body1["itinerary_model"]["credentials_configured"] is True

    # 2. Selected OpenRouter dynamic alias + local worker scope
    monkeypatch.setattr(app_settings, "ENABLE_LOCAL_OUTBOX_RUNNER", True)
    selector.record_success(
        "fp-test",
        provider="openrouter",
        model="openrouter/free",
        is_dynamic_alias=True,
        probed=True,
    )
    resp2 = client.get("/health")
    assert resp2.status_code == 200
    body2 = resp2.json()
    assert body2["itinerary_model"]["status"] == "selected"
    assert body2["itinerary_model"]["provider"] == "openrouter"
    assert body2["itinerary_model"]["model"] == "openrouter/free"
    assert body2["itinerary_model"]["is_dynamic_alias"] is True
    assert body2["itinerary_model"]["scope"] == "api_and_local_worker"

    # 3. Degraded when selected target fails without replacement
    selector.record_failure("fp-test", provider="openrouter", model="openrouter/free", status_code=503)
    resp3 = client.get("/health")
    assert resp3.status_code == 200
    body3 = resp3.json()
    assert body3["itinerary_model"]["status"] == "degraded"
    assert body3["itinerary_model"]["provider"] is None
    assert body3["itinerary_model"]["model"] is None

    # 4. Unconfigured credentials -> unavailable without exposing candidate
    monkeypatch.setattr(app_settings, "GEMINI_API_KEY", None)
    monkeypatch.setattr(app_settings, "OPENROUTER_API_KEY", None)
    monkeypatch.setattr(app_settings, "NVIDIA_NIM_API_KEY", None)
    monkeypatch.setattr(app_settings, "NVIDIA_NIM_MODEL", None)
    resp4 = client.get("/health")
    assert resp4.status_code == 200
    body4 = resp4.json()
    assert body4["itinerary_model"]["status"] == "unavailable"
    assert body4["itinerary_model"]["credentials_configured"] is False
    assert body4["itinerary_model"]["provider"] is None
    assert body4["itinerary_model"]["model"] is None

    # 5. Selected NVIDIA NIM
    monkeypatch.setattr(app_settings, "NVIDIA_NIM_API_KEY", "test-nim-marker-value")
    monkeypatch.setattr(app_settings, "NVIDIA_NIM_MODEL", None)
    selector.record_success(
        "fp-test",
        provider="nvidia_nim",
        model="meta/llama-3.3-70b-instruct",
        probed=True,
    )
    resp5 = client.get("/health")
    assert resp5.status_code == 200
    body5 = resp5.json()
    assert body5["itinerary_model"]["status"] == "selected"
    assert body5["itinerary_model"]["provider"] == "nvidia_nim"
    assert body5["itinerary_model"]["model"] == "meta/llama-3.3-70b-instruct"
    assert body5["itinerary_model"]["credentials_configured"] is True
    assert set(body5["itinerary_model"].keys()) == {
        "status",
        "provider",
        "model",
        "is_dynamic_alias",
        "scope",
        "credentials_configured",
        "last_checked_at",
    }

    # Ensure zero credential material appears anywhere in responses
    all_payloads = json.dumps([body1, body2, body3, body4, body5])
    assert fake_gem_key not in all_payloads
    assert fake_or_key not in all_payloads
    assert "test-nim-marker-value" not in all_payloads
    assert "AIza" not in all_payloads
    assert "sk-or-" not in all_payloads
    assert "987654" not in all_payloads
    assert "fp-test" not in all_payloads
    reset_default_model_selector()


@pytest.mark.asyncio
async def test_nvidia_nim_synthesis_config_and_response_format_retry() -> None:
    """NIM supports auto-discovery from a key, Bearer auth, format retry, and provider-tagged model_used."""
    from config.config import Settings

    cfg = Settings(_env_file=None)
    assert cfg.NVIDIA_NIM_BASE_URL == "https://integrate.api.nvidia.com/v1"
    assert cfg.NVIDIA_NIM_MODEL is None

    blank_cfg = Settings(_env_file=None, NVIDIA_NIM_MODEL="   ")
    assert blank_cfg.NVIDIA_NIM_MODEL is None
    auto_cfg = Settings(_env_file=None, NVIDIA_NIM_MODEL="auto")
    assert auto_cfg.NVIDIA_NIM_MODEL is None

    # A key alone enables NIM model discovery without hard-coding a model ID.
    no_model_synth = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="",
        nim_api_key="test-nim-marker-value",
        nim_model="",
    )
    assert no_model_synth._has_nim() is True

    seen_bodies: list[dict[str, Any]] = []
    seen_headers: list[dict[str, str]] = []

    def nim_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        seen_headers.append(dict(request.headers))
        body = json.loads(request.content.decode("utf-8"))
        seen_bodies.append(body)
        if "response_format" in body:
            return httpx.Response(
                422,
                json={"detail": "response_format is unsupported for this NIM endpoint"},
            )
        return httpx.Response(
            200,
            json={
                "model": "meta/llama-3.3-70b-instruct",
                "choices": [{"message": {"content": _sample_itinerary_json("NIM synthesized itinerary")}}],
            },
        )

    nim_client = httpx.AsyncClient(transport=httpx.MockTransport(nim_handler))
    synth = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="",
        nim_api_key="test-nim-marker-value",
        nim_model="meta/llama-3.3-70b-instruct",
        nim_base_url="https://integrate.api.nvidia.com/v1",
        nim_client=nim_client,
    )
    itinerary, diag = await synth.synthesize(
        brief={"origin_name": "Kolkata", "start_date": "2026-12-01", "end_date": "2026-12-02"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await nim_client.aclose()

    assert len(seen_bodies) == 2
    assert seen_headers[0]["authorization"] == "Bearer test-nim-marker-value"
    assert "response_format" in seen_bodies[0]
    assert "response_format" not in seen_bodies[1]
    assert seen_bodies[1]["model"] == "meta/llama-3.3-70b-instruct"
    assert diag.status == ProviderAvailabilityStatus.AVAILABLE
    assert diag.provider == "nvidia_nim"
    assert itinerary is not None
    assert itinerary.model_used == "nvidia_nim:meta/llama-3.3-70b-instruct"
    assert itinerary.grounded_in_live_offers is True


@pytest.mark.asyncio
async def test_nvidia_nim_discovers_and_caches_model_from_api_key() -> None:
    """NIM uses its model-list endpoint when only a key is configured, then reuses the selection."""
    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    calls = {"models": 0, "probes": 0, "syntheses": 0}
    discovered_model = "meta/llama-3.3-70b-instruct"

    async def nim_handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            assert request.url.path == "/v1/models"
            assert request.headers["authorization"] == "Bearer test-nim-marker-value"
            calls["models"] += 1
            return httpx.Response(
                200,
                json={
                    "object": "list",
                    "data": [
                        {"id": discovered_model, "object": "model"},
                        {"id": "bad model id", "object": "model"},
                    ],
                },
            )

        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == discovered_model
        if body.get("max_tokens") == 16:
            calls["probes"] += 1
            return httpx.Response(
                200,
                json={
                    "model": discovered_model,
                    "choices": [{"message": {"content": '{"ok": true}'}}],
                },
            )

        calls["syntheses"] += 1
        return httpx.Response(
            200,
            json={
                "model": discovered_model,
                "choices": [{"message": {"content": _sample_itinerary_json("Auto-selected NIM")}}],
            },
        )

    nim_client = httpx.AsyncClient(transport=httpx.MockTransport(nim_handler))
    selector = ItineraryModelSelector()
    synth = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="",
        nim_api_key="test-nim-marker-value",
        nim_model="",
        nim_client=nim_client,
        model_selector=selector,
        probe_on_first_use=True,
    )

    results = []
    for origin in ("Delhi", "Mumbai"):
        itinerary, diagnostic = await synth.synthesize(
            brief={"origin_name": origin},
            schedule={},
            flights=[],
            hotels=[{"name": "Mayfair"}],
            budget_summary={},
            provider_diagnostics=[],
        )
        assert diagnostic.provider == "nvidia_nim"
        assert itinerary is not None
        assert itinerary.model_used == f"nvidia_nim:{discovered_model}"
        results.append(itinerary)
    await nim_client.aclose()

    assert len(results) == 2
    assert calls == {"models": 1, "probes": 1, "syntheses": 2}


@pytest.mark.asyncio
async def test_concurrent_startup_race_selects_fast_nim_and_cancels_slow_gemini() -> None:
    """Fast NIM probe wins concurrent startup race; slow losing Gemini probe is cancelled without polluting cache."""
    import asyncio

    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        warm_itinerary_model_selector,
    )

    gemini_probe_started = asyncio.Event()
    gemini_probe_cancelled = {"flag": False}
    gemini_synth_calls: list[str] = []
    nim_calls = {"probe": 0, "synth": 0}

    async def slow_gemini_probe(_model: str) -> str:
        gemini_probe_started.set()
        try:
            await asyncio.sleep(5.0)
            return '{"ok": true}'
        except asyncio.CancelledError:
            gemini_probe_cancelled["flag"] = True
            raise

    async def gemini_gen(model_name: str, _prompt: str) -> str:
        gemini_synth_calls.append(model_name)
        return _sample_itinerary_json("Gemini fallback")

    async def fast_nim_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        if body.get("max_tokens") == 16:
            await asyncio.sleep(0.02)
            nim_calls["probe"] += 1
            return httpx.Response(
                200,
                json={
                    "model": "nvidia/llama-3.1-nemotron-70b-instruct",
                    "choices": [{"message": {"content": '{"ok": true}'}}],
                },
            )
        nim_calls["synth"] += 1
        return httpx.Response(
            200,
            json={
                "model": "nvidia/llama-3.1-nemotron-70b-instruct",
                "choices": [{"message": {"content": _sample_itinerary_json("NIM winner")}}],
            },
        )

    nim_client = httpx.AsyncClient(transport=httpx.MockTransport(fast_nim_handler))
    selector = ItineraryModelSelector()
    synth = GeminiItinerarySynthesizer(
        api_key="test-gem-marker",
        fallback_models=["gemini-flash-latest"],
        probe_fn=slow_gemini_probe,
        generate_fn=gemini_gen,
        nim_api_key="test-nim-marker-value",
        nim_model="nvidia/llama-3.1-nemotron-70b-instruct",
        nim_client=nim_client,
        model_selector=selector,
        probe_on_first_use=True,
        startup_probe_budget_seconds=3.0,
    )

    selected = await warm_itinerary_model_selector(synth)
    assert gemini_probe_started.is_set()
    assert gemini_probe_cancelled["flag"] is True
    assert selected is not None
    assert selected.provider == "nvidia_nim"
    assert selected.model == "nvidia/llama-3.1-nemotron-70b-instruct"
    assert not selector.is_model_cooled("gemini", "gemini-flash-latest", synth._config_fingerprint)

    # Subsequent compilations reuse NIM directly with 0 Gemini calls and no duplicate probe
    itin1, diag1 = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    itin2, _ = await synth.synthesize(
        brief={"origin_name": "Mumbai"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await nim_client.aclose()

    assert nim_calls == {"probe": 1, "synth": 2}
    assert gemini_synth_calls == []
    assert diag1.provider == "nvidia_nim"
    assert itin1 is not None and itin1.model_used == "nvidia_nim:nvidia/llama-3.1-nemotron-70b-instruct"
    assert itin2 is not None and itin2.model_used == "nvidia_nim:nvidia/llama-3.1-nemotron-70b-instruct"


@pytest.mark.asyncio
async def test_nvidia_nim_errors_fallback_cooldown_recovery_and_secret_redaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NIM failures (401/404/429/malformed/empty) fail over, cool down, redact secrets, and recover."""
    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    secret_nim = "test-nim-secret-do-not-leak"
    clock = {"now": 500.0}
    monkeypatch.setattr("functions.orchestrator.graphs.trip_planner.providers.time.monotonic", lambda: clock["now"])

    nim_mode = {"mode": "ok"}
    nim_requests = {"n": 0}
    gem_requests = {"n": 0}

    def nim_handler(_request: httpx.Request) -> httpx.Response:
        nim_requests["n"] += 1
        m = nim_mode["mode"]
        if m == "401":
            return httpx.Response(401, json={"error": {"message": f"Bad token {secret_nim}"}})
        if m == "404":
            return httpx.Response(404, json={"detail": f"Model not found for {secret_nim}"})
        if m == "429":
            return httpx.Response(429, json={"error": {"message": f"Rate limited {secret_nim}"}})
        if m == "empty":
            return httpx.Response(200, json={"model": "meta/llama-3.3-70b-instruct", "choices": [{"message": {"content": ""}}]})
        if m == "malformed":
            return httpx.Response(200, json={"model": "meta/llama-3.3-70b-instruct", "choices": [{"message": {"content": "{not json"}}]})
        return httpx.Response(
            200,
            json={
                "model": "meta/llama-3.3-70b-instruct",
                "choices": [{"message": {"content": _sample_itinerary_json("NIM recovered")}}],
            },
        )

    async def gem_gen(model_name: str, _prompt: str) -> str:
        gem_requests["n"] += 1
        return _sample_itinerary_json(f"Fallback {model_name}")

    # Test empty/malformed/404/401 error redaction when NIM is the sole provider
    nim_client_only = httpx.AsyncClient(transport=httpx.MockTransport(nim_handler))
    solo_synth = GeminiItinerarySynthesizer(
        api_key="",
        openrouter_api_key="",
        nim_api_key=secret_nim,
        nim_model="meta/llama-3.3-70b-instruct",
        nim_client=nim_client_only,
        model_selector=ItineraryModelSelector(model_error_cooldown_seconds=5.0, model_not_found_cooldown_seconds=5.0),
        probe_on_first_use=False,
    )
    for err_mode in ("401", "404", "429", "empty", "malformed"):
        nim_mode["mode"] = err_mode
        clock["now"] += 10.0  # expire cooldown between subcases
        itin_err, diag_err = await solo_synth.synthesize(
            brief={"origin_name": "Delhi"},
            schedule={},
            flights=[],
            hotels=[],
            budget_summary={},
            provider_diagnostics=[],
        )
        assert itin_err is None
        assert diag_err.status == ProviderAvailabilityStatus.ERROR
        assert secret_nim not in diag_err.message
    await nim_client_only.aclose()

    # Now verify NIM selected -> fails at runtime (429) -> falls back to Gemini, skips cooled NIM, then recovers
    nim_requests["n"] = 0
    gem_requests["n"] = 0
    nim_mode["mode"] = "ok"
    nim_client = httpx.AsyncClient(transport=httpx.MockTransport(nim_handler))
    selector = ItineraryModelSelector(model_error_cooldown_seconds=10.0)
    synth = GeminiItinerarySynthesizer(
        api_key="test-gem-marker",
        fallback_models=["gemini-flash-latest"],
        generate_fn=gem_gen,
        nim_api_key=secret_nim,
        nim_model="meta/llama-3.3-70b-instruct",
        nim_client=nim_client,
        model_selector=selector,
        probe_on_first_use=False,
    )
    selector.record_success(
        synth._config_fingerprint,
        provider="nvidia_nim",
        model="meta/llama-3.3-70b-instruct",
        probed=True,
    )

    # Runtime 429 triggers fallback to Gemini and cools NIM
    nim_mode["mode"] = "429"
    itin1, diag1 = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin1 is not None and itin1.model_used == "gemini-flash-latest"
    assert diag1.provider == "gemini"
    assert nim_requests["n"] == 1
    assert gem_requests["n"] == 1
    assert selector.is_model_cooled("nvidia_nim", "meta/llama-3.3-70b-instruct", synth._config_fingerprint)

    # Next compilation skips cooled NIM completely
    itin2, _ = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    assert itin2 is not None and itin2.model_used == "gemini-flash-latest"
    assert nim_requests["n"] == 1
    assert gem_requests["n"] == 2

    # Advance past cooldown and restore NIM -> explicit selection on NIM works again
    clock["now"] += 11.0
    nim_mode["mode"] = "ok"
    selector.record_success(
        synth._config_fingerprint,
        provider="nvidia_nim",
        model="meta/llama-3.3-70b-instruct",
        probed=True,
    )
    itin3, diag3 = await synth.synthesize(
        brief={"origin_name": "Delhi"},
        schedule={},
        flights=[],
        hotels=[{"name": "Mayfair"}],
        budget_summary={},
        provider_diagnostics=[],
    )
    await nim_client.aclose()
    assert itin3 is not None and itin3.model_used == "nvidia_nim:meta/llama-3.3-70b-instruct"
    assert diag3.provider == "nvidia_nim"


@pytest.mark.asyncio
async def test_nim_discovery_filters_non_chat_and_ranks_chat_models() -> None:
    """Alphabetical NIM /models listings filter non-chat IDs and rank general chat LLMs first."""
    from functions.orchestrator.graphs.trip_planner.providers import (
        ItineraryModelSelector,
        _rank_discovered_nim_models,
    )

    alphabetical_models = [
        "bigcode/starcoder2-15b",
        "fastino/gliner2-pii",
        "google/gemma-3-12b-it",
        "google/gemma-3-4b-it",
        "meta/llama-3.3-70b-instruct",
        "nvidia/nv-embedqa-e5-v5",
        "qwen/qwen2.5-72b-instruct",
    ]
    ranked = _rank_discovered_nim_models(alphabetical_models)
    assert "bigcode/starcoder2-15b" not in ranked
    assert "fastino/gliner2-pii" not in ranked
    assert "nvidia/nv-embedqa-e5-v5" not in ranked
    assert ranked[:2] == ["meta/llama-3.3-70b-instruct", "qwen/qwen2.5-72b-instruct"]
    assert ranked[2:] == ["google/gemma-3-12b-it", "google/gemma-3-4b-it"]

    probed_models: list[str] = []

    def nim_handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET" and request.url.path.endswith("/models"):
            return httpx.Response(
                200,
                json={"data": [{"id": model_id} for model_id in alphabetical_models]},
            )
        payload = json.loads(request.content.decode("utf-8"))
        requested = payload["model"]
        probed_models.append(requested)
        return httpx.Response(
            200,
            json={
                "model": requested,
                "choices": [{"message": {"content": '{"ok": true}'}}],
            },
        )

    nim_client = httpx.AsyncClient(transport=httpx.MockTransport(nim_handler))
    selector = ItineraryModelSelector()
    synth = GeminiItinerarySynthesizer(
        api_key="",
        nim_api_key="test-nim-marker",
        nim_model=None,
        nim_client=nim_client,
        openrouter_api_key="",
        model_selector=selector,
        probe_on_first_use=True,
    )
    selected = await selector.ensure_selected(synth)
    await nim_client.aclose()

    assert selected is not None
    assert selected.provider == "nvidia_nim"
    assert selected.model == "meta/llama-3.3-70b-instruct"
    assert probed_models == ["meta/llama-3.3-70b-instruct"]


@pytest.mark.asyncio
async def test_gemini_uses_v1beta_http_options_and_prioritizes_ga_flash_models(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Gemini Client configures v1beta to match model discovery and keeps 2.5 GA in top 4."""
    from google import genai

    from config.config import Settings

    default_fallbacks = Settings().GEMINI_FALLBACK_MODELS
    assert default_fallbacks[:4] == [
        "gemini-flash-latest",
        "gemini-flash-lite-latest",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
    ]

    recorded_versions: list[tuple[str, str | None]] = []

    class _FakeResponse:
        def __init__(self, text: str) -> None:
            self.text = text

    class _FakeModels:
        async def generate_content(
            self,
            *,
            model: str,
            contents: str,
            config: Any,
        ) -> _FakeResponse:
            del model, config
            if 'Reply with {"ok": true}' in contents:
                return _FakeResponse('{"ok": true}')
            return _FakeResponse(
                json.dumps(
                    {
                        "summary": "Trip ready.",
                        "selected_flights": [],
                        "selected_trains": [],
                        "selected_hotels": [],
                        "days": [],
                        "travel_tips": [],
                        "caveats": [],
                    }
                )
            )

    class _FakeAio:
        def __init__(self) -> None:
            self.models = _FakeModels()

    class _FakeClient:
        def __init__(self, *, api_key: str, http_options: Any = None) -> None:
            del api_key
            api_ver = getattr(http_options, "api_version", None)
            recorded_versions.append(("init", api_ver))
            self.aio = _FakeAio()

    monkeypatch.setattr(genai, "Client", _FakeClient)

    synth = GeminiItinerarySynthesizer(
        api_key="test-gem-marker",
        model_name="gemini-flash-latest",
        fallback_models=["gemini-flash-latest"],
        openrouter_api_key="",
        nim_api_key="",
        probe_on_first_use=False,
    )
    probe_text = await synth._probe_gemini("gemini-flash-latest")
    call_text = await synth._call_gemini("Plan a trip", "gemini-flash-latest")

    assert probe_text == '{"ok": true}'
    assert "Trip ready." in call_text
    assert recorded_versions == [("init", "v1beta"), ("init", "v1beta")]


@pytest.mark.asyncio
async def test_openrouter_dynamic_alias_gets_extended_bounded_probe_timeout() -> None:
    """openrouter/free startup probe receives up to 2x timeout capped by startup budget."""
    from functions.orchestrator.graphs.trip_planner.providers import ItineraryModelSelector

    recorded_timeouts: list[float | None] = []

    def or_handler(request: httpx.Request) -> httpx.Response:
        del request
        return httpx.Response(200)

    or_client = httpx.AsyncClient(transport=httpx.MockTransport(or_handler))
    selector = ItineraryModelSelector()
    synth = GeminiItinerarySynthesizer(
        api_key="",
        nim_api_key="",
        openrouter_api_key="test-or-marker",
        openrouter_model="openrouter/free",
        openrouter_client=or_client,
        model_selector=selector,
        probe_timeout_seconds=0.5,
        startup_probe_budget_seconds=2.0,
    )

    async def slow_probe(
        model_name: str,
        *,
        timeout_seconds: float | None = None,
    ) -> tuple[bool, str]:
        recorded_timeouts.append(timeout_seconds)
        await asyncio.sleep(0.6)
        return True, model_name

    synth._probe_openrouter = slow_probe  # type: ignore[method-assign]
    selected = await selector.ensure_selected(synth)
    await or_client.aclose()

    assert selected is not None
    assert selected.provider == "openrouter"
    assert selected.model == "openrouter/free"
    assert len(recorded_timeouts) == 1
    assert recorded_timeouts[0] is not None
    assert 0.9 <= recorded_timeouts[0] <= 1.05
