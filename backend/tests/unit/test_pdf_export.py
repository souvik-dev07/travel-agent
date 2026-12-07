"""Unit tests for PDF export generation and synchronous export/download routes."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from contracts.artifacts import Artifact
from contracts.jobs import Job
from contracts.trips import DestinationPoint, TransportMode, TripBrief
from functions.api.app import create_app
from functions.api.routes import exports as exports_route
from functions.api.service import PdfExportService
from middleware import auth
from middleware.rate_limit import public_request_rate_limiter


def _sample_brief() -> TripBrief:
    return TripBrief(
        origin_name="Kolkata",
        origin_lat=22.5726,
        origin_lng=88.3639,
        destinations=[
            DestinationPoint(
                name="Darjeeling & Kurseong",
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


def test_pdf_export_service_renders_valid_pdf_with_xml_escaping() -> None:
    brief = _sample_brief()
    trip_id = uuid.uuid4()

    plain_pdf = PdfExportService.generate_pdf(trip_id=trip_id, version=1, brief=brief)
    assert plain_pdf.startswith(b"%PDF-")
    assert len(plain_pdf) > 1000

    rich_pdf = PdfExportService.generate_pdf(
        trip_id=trip_id,
        version=2,
        brief=brief,
        travel_plan={
            "agentic_itinerary": {
                "summary": "Tea gardens & misty hills <2 days> via Darjeeling Mail.",
                "days": [
                    {
                        "day_number": 1,
                        "date": "2026-12-01",
                        "title": "Arrival & Glenary's",
                        "recommended_train": "12343 DARJEELING MAIL",
                        "recommended_hotel": "Windamere Hotel & Spa",
                        "activities": [
                            {
                                "time_slot": "Evening",
                                "title": "Mall Road Stroll",
                                "location": "Chowrasta & Mall",
                            }
                        ],
                    }
                ],
            },
            "budget_lines": [
                {
                    "category": "ACCOMMODATION",
                    "basis": "hotel_stay_Darjeeling (1 room, 2 nights)",
                    "quantity": 1,
                    "amount": "6800.00",
                    "estimated": False,
                }
            ],
        },
    )
    assert rich_pdf.startswith(b"%PDF-")
    assert len(rich_pdf) > len(plain_pdf)


def test_exports_post_generates_completed_pdf_and_downloads_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id = uuid.uuid4()
    trip_id = uuid.uuid4()
    brief = _sample_brief()

    trips_store: dict[uuid.UUID, Any] = {
        trip_id: SimpleNamespace(id=trip_id, owner_id=owner_id),
    }
    versions_store: dict[tuple[uuid.UUID, int], Any] = {
        (trip_id, 1): SimpleNamespace(trip_id=trip_id, version=1, brief=brief),
    }
    artifacts_store: dict[uuid.UUID, Artifact] = {}
    jobs_store: dict[uuid.UUID, Job] = {}

    class FakeTripsRepo:
        async def get_by_id(self, tid: uuid.UUID) -> Any:
            return trips_store.get(tid)

        async def get_version(self, tid: uuid.UUID, version: int) -> Any:
            return versions_store.get((tid, version))

    class FakeArtifactsRepo:
        async def save(self, artifact: Artifact) -> None:
            artifacts_store[artifact.id] = artifact

        async def get_by_id(self, aid: uuid.UUID) -> Artifact | None:
            return artifacts_store.get(aid)

    class FakeJobsRepo:
        async def enqueue(self, job: Job) -> Job:
            jobs_store[job.id] = job
            return job

    class FakeUoW:
        def __init__(self) -> None:
            self.trips = FakeTripsRepo()
            self.artifacts = FakeArtifactsRepo()
            self.jobs = FakeJobsRepo()

        async def __aenter__(self) -> FakeUoW:
            return self

        async def __aexit__(self, *_: Any) -> None:
            return None

        async def commit(self) -> None:
            return None

    async def fake_load_plan(_: uuid.UUID) -> dict[str, Any]:
        return {
            "agentic_itinerary": {
                "summary": "Darjeeling rail getaway.",
                "days": [
                    {
                        "day_number": 1,
                        "date": str(datetime.now(UTC).date()),
                        "title": "Board train",
                        "recommended_train": "12343 DARJEELING MAIL",
                        "activities": [],
                    }
                ],
            }
        }

    monkeypatch.setenv("ARTIFACT_STORAGE_DIR", str(tmp_path))
    monkeypatch.setattr(exports_route, "_load_latest_travel_plan", fake_load_plan)
    public_request_rate_limiter._requests.clear()

    app = create_app()
    app.dependency_overrides[auth.get_current_user] = lambda: auth.AuthenticatedUser(
        id=owner_id,
        email="traveler@example.com",
        claims={},
    )
    app.dependency_overrides[exports_route.get_uow] = lambda: FakeUoW()
    client = TestClient(app)

    export_resp = client.post(
        f"/api/v1/trips/{trip_id}/exports",
        json={"trip_version": 1, "format": "pdf"},
    )
    assert export_resp.status_code == 202
    export_json = export_resp.json()
    assert export_json["status"] == "completed"
    artifact_id = export_json["artifact_id"]

    status_resp = client.get(f"/api/v1/artifacts/{artifact_id}")
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] == "completed"
    assert status_resp.json()["size_bytes"] > 1000

    download_resp = client.get(f"/api/v1/artifacts/{artifact_id}/download")
    assert download_resp.status_code == 200
    assert download_resp.headers["content-type"] == "application/pdf"
    assert download_resp.content.startswith(b"%PDF-")
    assert (tmp_path / f"{artifact_id}.pdf").exists()
