"""Unit and frontend-contract regression tests for GET /api/v1/trips/{trip_id}/itinerary."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from config.db import get_session
from functions.api.app import create_app
from functions.api.models import TripModel, TripVersionModel
from functions.api.routes import trips as trips_route
from functions.orchestrator.execution.models import ExecutionModel
from middleware import auth
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter


class _ScalarResult:
    def __init__(self, rows: list[Any]) -> None:
        self._rows = rows

    def all(self) -> list[Any]:
        return list(self._rows)


class _ExecuteResult:
    def __init__(self, rows: list[Any]) -> None:
        self._rows = rows

    def scalar_one_or_none(self) -> Any:
        return self._rows[0] if self._rows else None

    def scalars(self) -> _ScalarResult:
        return _ScalarResult(self._rows)


class _FakeAsyncSession:
    """Minimal AsyncSession test double routing Trip/TripVersion/Execution queries."""

    def __init__(
        self,
        *,
        trips: dict[uuid.UUID, Any],
        versions: dict[tuple[uuid.UUID, int], Any] | None = None,
        executions: list[Any] | None = None,
    ) -> None:
        self._trips = trips
        self._versions = versions or {}
        self._executions = executions or []

    async def execute(self, stmt: Any) -> _ExecuteResult:
        entity = stmt.column_descriptions[0].get("entity")
        if entity is TripModel:
            # Find matching trip_id from WHERE clause parameters if present
            compiled = stmt.compile()
            for val in compiled.params.values():
                if isinstance(val, uuid.UUID) and val in self._trips:
                    return _ExecuteResult([self._trips[val]])
            return _ExecuteResult([])
        if entity is ExecutionModel:
            compiled = stmt.compile()
            params = list(compiled.params.values())
            matched = [
                row
                for row in self._executions
                if row.trip_id in params and row.owner_id in params
            ]
            matched.sort(key=lambda r: (r.updated_at, r.created_at), reverse=True)
            return _ExecuteResult(matched)
        if entity is TripVersionModel:
            compiled = stmt.compile()
            uuid_vals = [v for v in compiled.params.values() if isinstance(v, uuid.UUID)]
            int_vals = [v for v in compiled.params.values() if isinstance(v, int)]
            if uuid_vals and int_vals:
                found = self._versions.get((uuid_vals[0], int_vals[0]))
                return _ExecuteResult([found] if found is not None else [])
            return _ExecuteResult([])
        return _ExecuteResult([])


def _build_client(
    *,
    session: _FakeAsyncSession,
    current_user: AuthenticatedUser | None = None,
) -> TestClient:
    app = create_app()

    async def override_session():
        yield session

    async def no_limit() -> None:
        return None

    app.dependency_overrides[get_session] = override_session
    app.dependency_overrides[public_request_rate_limiter] = no_limit
    if current_user is not None:

        async def override_user() -> AuthenticatedUser:
            return current_user

        app.dependency_overrides[get_current_user] = override_user

    return TestClient(app)


def _sample_proposal(trip_id: uuid.UUID) -> dict[str, Any]:
    return {
        "trip_id": str(trip_id),
        "version": 2,
        "state": "proposed",
        "status": "ready_for_approval",
        "schedule": {
            "stops": [
                {
                    "position": 0,
                    "name": "Bengaluru",
                    "latitude": 12.9716,
                    "longitude": 77.5946,
                    "arrival_time": "2026-12-10T09:00:00+05:30",
                    "departure_time": "2026-12-10T09:30:00+05:30",
                    "stay_duration_minutes": 30,
                    "is_hours_assumed": False,
                    "hours_status": "CONFIRMED",
                },
                {
                    "position": 1,
                    "name": "Mysuru Palace",
                    "latitude": 12.3051,
                    "longitude": 76.6551,
                    "arrival_time": "2026-12-10T12:30:00+05:30",
                    "departure_time": "2026-12-10T15:30:00+05:30",
                    "stay_duration_minutes": 180,
                    "assumed_daylight_hours": True,
                },
            ],
            "legs": [
                {
                    "from_stop": "Bengaluru",
                    "to_stop": "Mysuru Palace",
                    "duration_minutes": 180,
                    "distance_km": 145.2,
                }
            ],
            "total_travel_minutes": 180,
            "is_optimal": True,
            "geometry_geojson": {
                "type": "Feature",
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[77.5946, 12.9716], [77.1000, 12.6000], [76.6551, 12.3051]],
                },
                "properties": {"routing_basis": "osrmroute"},
            },
        },
        "budget_summary": {
            "known_total": {"amount": "4750.00", "currency": "INR"},
            "is_complete": False,
            "unknown_count": 1,
        },
        "budget_lines": [
            {
                "category": "transport",
                "amount": "1250.00",
                "currency": "INR",
                "basis": "fuel_estimate_car_petrol",
                "quantity": "1",
                "estimated": True,
                "unknown_reason": None,
            },
            {
                "category": "tolls_and_fees",
                "amount": None,
                "currency": "INR",
                "basis": "nh275_expressway_toll",
                "quantity": "1",
                "estimated": False,
                "unknown_reason": "Live toll rates unverified",
            },
        ],
        "editorial_recommendations": [
            {
                "name": "Ranganathittu Bird Sanctuary",
                "category": "nature",
                "fit_score": 0.91,
                "uncertainty": "EDITORIAL_DISCOVERY",
                "source": "SerpAPI Places",
                "latitude": 12.4244,
                "longitude": 76.6566,
                "full_transcript": "INTERNAL_RAW_TRANSCRIPT_MUST_NOT_LEAK",
            }
        ],
        "weather_advisories": [
            {
                "stop_name": "Mysuru Palace",
                "latitude": 12.3051,
                "longitude": 76.6551,
                "temperature_celsius": 26.4,
                "condition": "sunny",
                "humidity_percent": 52,
                "monsoon_risk": "low",
            }
        ],
        "provider_diagnostics": [
            {
                "provider": "osrmroute",
                "status": "AVAILABLE",
                "message": "Computed 1 road leg via OSRMRoute.",
                "api_key": "SUPER_SECRET_OSRM_KEY",
            }
        ],
        "generated_at": "2026-12-04T02:00:00+00:00",
    }


def test_get_trip_itinerary_returns_real_completed_itinerary_without_leaking_internals(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    exec_id = uuid.uuid4()
    now = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(
        id=trip_id, owner_id=owner_id, current_version=2, state="proposed"
    )
    version_row = SimpleNamespace(
        trip_id=trip_id,
        version=2,
        brief_json={"timezone": "Asia/Kolkata"},
    )
    exec_row = SimpleNamespace(
        id=exec_id,
        owner_id=owner_id,
        trip_id=trip_id,
        workflow="TRAVEL",
        status="SUCCEEDED",
        updated_at=now,
        created_at=now,
    )

    session = _FakeAsyncSession(
        trips={trip_id: trip_row},
        versions={(trip_id, 2): version_row},
        executions=[exec_row],
    )

    async def fake_load_trip_plan(job_id: uuid.UUID, workflow: str) -> dict[str, Any]:
        assert job_id == exec_id
        assert workflow == "TRAVEL"
        return {
            "travel_plan": _sample_proposal(trip_id),
            "destination_source": "trip_brief",
            "media": {"full_transcript": "TOP_SECRET_CAPTION_TEXT"},
        }

    monkeypatch.setattr(trips_route, "_load_trip_plan", fake_load_trip_plan)

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")

    assert res.status_code == 200
    body = res.json()
    assert body["trip_id"] == str(trip_id)
    assert body["version"] == 2
    assert body["timezone"] == "Asia/Kolkata"
    assert len(body["schedule"]["stops"]) == 2
    assert body["schedule"]["stops"][1]["is_hours_assumed"] is True
    assert body["schedule"]["stops"][1]["hours_status"] == "HOURS_ASSUMED"
    assert body["budget_summary"]["unknown_categories"] == ["tolls_and_fees"]
    assert body["budget_lines"][1]["amount"] is None
    assert body["weather_status"] == "AVAILABLE"
    assert isinstance(body["provider_diagnostics"], dict)
    assert "osrmroute" in body["provider_diagnostics"]
    assert body["map_geojson"]["type"] == "FeatureCollection"
    assert body["routing_status"] == "OPTIMAL"

    # Zero leakage of sensitive transcripts or API keys
    raw_text = res.text
    assert "TOP_SECRET_CAPTION_TEXT" not in raw_text
    assert "INTERNAL_RAW_TRANSCRIPT_MUST_NOT_LEAK" not in raw_text
    assert "SUPER_SECRET_OSRM_KEY" not in raw_text


def test_get_trip_itinerary_uses_partial_composition_and_skips_failed_executions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    failed_exec_id = uuid.uuid4()
    partial_exec_id = uuid.uuid4()
    older = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    newer = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_id, owner_id=owner_id, current_version=1, state="proposed")
    executions = [
        SimpleNamespace(
            id=failed_exec_id,
            owner_id=owner_id,
            trip_id=trip_id,
            workflow="TRAVEL",
            status="FAILED",
            updated_at=newer,
            created_at=newer,
        ),
        SimpleNamespace(
            id=partial_exec_id,
            owner_id=owner_id,
            trip_id=trip_id,
            workflow="API_COMPOSITION",
            status="PARTIAL",
            updated_at=older,
            created_at=older,
        ),
    ]
    session = _FakeAsyncSession(trips={trip_id: trip_row}, executions=executions)

    loaded_ids: list[uuid.UUID] = []

    async def fake_load_trip_plan(job_id: uuid.UUID, workflow: str) -> dict[str, Any]:
        loaded_ids.append(job_id)
        return {
            "travel_plan": _sample_proposal(trip_id),
            "destination_source": "trip_brief",
        }

    monkeypatch.setattr(trips_route, "_load_trip_plan", fake_load_trip_plan)

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")

    assert res.status_code == 200
    assert loaded_ids == [partial_exec_id]
    assert failed_exec_id not in loaded_ids


def test_get_trip_itinerary_returns_409_when_planning_is_in_progress() -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    now = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_id, owner_id=owner_id, current_version=1, state="planning")
    exec_row = SimpleNamespace(
        id=uuid.uuid4(),
        owner_id=owner_id,
        trip_id=trip_id,
        workflow="API_COMPOSITION",
        status="RUNNING",
        updated_at=now,
        created_at=now,
    )
    session = _FakeAsyncSession(trips={trip_id: trip_row}, executions=[exec_row])

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")

    assert res.status_code == 409
    assert "progress" in res.json()["detail"].lower()


def test_get_trip_itinerary_returns_409_over_older_completed_itinerary_when_new_run_is_active(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    older = datetime(2026, 12, 4, 1, 0, tzinfo=UTC)
    newer = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_id, owner_id=owner_id, current_version=2, state="planning")
    executions = [
        SimpleNamespace(
            id=uuid.uuid4(),
            owner_id=owner_id,
            trip_id=trip_id,
            workflow="TRAVEL",
            status="RUNNING",
            updated_at=newer,
            created_at=newer,
        ),
        SimpleNamespace(
            id=uuid.uuid4(),
            owner_id=owner_id,
            trip_id=trip_id,
            workflow="TRAVEL",
            status="SUCCEEDED",
            updated_at=older,
            created_at=older,
        ),
    ]
    session = _FakeAsyncSession(trips={trip_id: trip_row}, executions=executions)

    called = False

    async def fail_if_called(job_id: uuid.UUID, workflow: str) -> dict[str, Any] | None:
        nonlocal called
        called = True
        return {"travel_plan": _sample_proposal(trip_id)}

    monkeypatch.setattr(trips_route, "_load_trip_plan", fail_if_called)

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")

    assert res.status_code == 409
    assert "progress" in res.json()["detail"].lower()
    assert called is False


def test_get_trip_itinerary_returns_404_when_no_completed_itinerary_exists() -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    now = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_id, owner_id=owner_id, current_version=1, state="draft")
    failed_exec = SimpleNamespace(
        id=uuid.uuid4(),
        owner_id=owner_id,
        trip_id=trip_id,
        workflow="TRAVEL",
        status="FAILED",
        updated_at=now,
        created_at=now,
    )
    session = _FakeAsyncSession(trips={trip_id: trip_row}, executions=[failed_exec])

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")

    assert res.status_code == 404
    assert "itinerary" in res.json()["detail"].lower()


def test_get_trip_itinerary_hides_other_users_trip_and_skips_checkpoint_load(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_a = uuid.uuid4()
    user_b = uuid.uuid4()
    trip_a_id = uuid.uuid4()
    missing_trip_id = uuid.uuid4()
    now = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_a_id, owner_id=owner_a, current_version=1, state="proposed")
    exec_row = SimpleNamespace(
        id=uuid.uuid4(),
        owner_id=owner_a,
        trip_id=trip_a_id,
        workflow="TRAVEL",
        status="SUCCEEDED",
        updated_at=now,
        created_at=now,
    )
    session = _FakeAsyncSession(trips={trip_a_id: trip_row}, executions=[exec_row])

    called = False

    async def fail_if_called(job_id: uuid.UUID, workflow: str) -> dict[str, Any] | None:
        nonlocal called
        called = True
        return None

    monkeypatch.setattr(trips_route, "_load_trip_plan", fail_if_called)

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=user_b, email="other@example.com"),
    )

    foreign_res = client.get(f"/api/v1/trips/{trip_a_id}/itinerary")
    missing_res = client.get(f"/api/v1/trips/{missing_trip_id}/itinerary")

    assert foreign_res.status_code == 404
    assert missing_res.status_code == 404
    assert foreign_res.json()["detail"] == f"Trip {trip_a_id} not found"
    assert missing_res.json()["detail"] == f"Trip {missing_trip_id} not found"
    assert called is False


def test_get_trip_itinerary_requires_authentication(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", False)
    session = _FakeAsyncSession(trips={})
    client = _build_client(session=session, current_user=None)

    res = client.get(f"/api/v1/trips/{uuid.uuid4()}/itinerary")
    assert res.status_code == 401


def _parse_ts_interface_fields(ts_source: str, interface_name: str) -> set[str]:
    match = re.search(
        rf"export interface {interface_name}\s*\{{(?P<body>.*?)\n\}}",
        ts_source,
        re.DOTALL,
    )
    assert match is not None, f"Could not find TypeScript interface {interface_name}"
    fields: set[str] = set()
    depth = 1
    for line in match.group("body").splitlines():
        stripped = line.strip()
        if depth == 1 and stripped and not stripped.startswith("//"):
            field_match = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\??:", stripped)
            if field_match:
                fields.add(field_match.group(1))
        depth += stripped.count("{") - stripped.count("}")
    return fields


def test_get_trip_itinerary_matches_frontend_typescript_itinerary_response_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ts_path = (
        Path(__file__).resolve().parents[3] / "frontend" / "src" / "types" / "itinerary.ts"
    )
    ts_source = ts_path.read_text(encoding="utf-8")

    expected_top_fields = _parse_ts_interface_fields(ts_source, "ItineraryResponse")
    expected_schedule_fields = _parse_ts_interface_fields(ts_source, "ScheduleData")
    expected_stop_fields = {
        "position",
        "name",
        "latitude",
        "longitude",
        "arrival_time",
        "departure_time",
        "stay_duration_minutes",
        "is_hours_assumed",
        "hours_status",
    }
    expected_leg_fields = _parse_ts_interface_fields(ts_source, "ScheduleLeg")
    expected_budget_summary_fields = _parse_ts_interface_fields(ts_source, "BudgetSummary")
    expected_budget_line_fields = {
        "category",
        "amount",
        "currency",
        "basis",
        "estimated",
    }

    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    exec_id = uuid.uuid4()
    now = datetime(2026, 12, 4, 2, 0, tzinfo=UTC)

    trip_row = SimpleNamespace(id=trip_id, owner_id=owner_id, current_version=2, state="proposed")
    exec_row = SimpleNamespace(
        id=exec_id,
        owner_id=owner_id,
        trip_id=trip_id,
        workflow="TRAVEL",
        status="SUCCEEDED",
        updated_at=now,
        created_at=now,
    )
    session = _FakeAsyncSession(trips={trip_id: trip_row}, executions=[exec_row])

    async def fake_load_trip_plan(job_id: uuid.UUID, workflow: str) -> dict[str, Any]:
        return {"travel_plan": _sample_proposal(trip_id)}

    monkeypatch.setattr(trips_route, "_load_trip_plan", fake_load_trip_plan)

    client = _build_client(
        session=session,
        current_user=AuthenticatedUser(id=owner_id, email="traveler@example.com"),
    )
    res = client.get(f"/api/v1/trips/{trip_id}/itinerary")
    assert res.status_code == 200
    payload = res.json()

    assert expected_top_fields <= set(payload.keys())
    assert expected_schedule_fields <= set(payload["schedule"].keys())
    assert expected_stop_fields <= set(payload["schedule"]["stops"][0].keys())
    assert expected_leg_fields <= set(payload["schedule"]["legs"][0].keys())
    assert expected_budget_summary_fields <= set(payload["budget_summary"].keys())
    assert {"amount", "currency"} <= set(payload["budget_summary"]["known_total"].keys())
    assert expected_budget_line_fields <= set(payload["budget_lines"][0].keys())
    assert isinstance(payload["provider_diagnostics"], dict)
    assert isinstance(payload["route_diagnostics"], list)
    assert isinstance(payload["editorial_recommendations"], list)
    assert isinstance(payload["weather_advisories"], list)
    assert payload["map_geojson"]["type"] == "FeatureCollection"
