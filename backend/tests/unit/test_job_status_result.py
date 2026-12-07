import logging
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from pydantic import BaseModel

import functions.api.service as api_service
from contracts.media import (
    AsrObservation,
    AsrSegment,
    FusedMediaClues,
    LocationCandidate,
    LocationVerificationStatus,
    MediaAnalyzed,
    MediaLocationGraph,
    UncertaintyFlags,
    VerifiedPlace,
)
from functions.api.routes.jobs import _extract_trip_plan, _safe_failure_message
from functions.optimizer.solver import OptimizedRoute, ScheduledLeg, ScheduledStop
from functions.orchestrator.execution.checkpointer import TransactionBoundCheckpointer


class _UnregisteredDummyModel(BaseModel):
    secret: str = "nope"


def _assert_no_pydantic_models(value: Any) -> None:
    assert not isinstance(value, BaseModel), f"Unexpected BaseModel instance: {type(value)}"
    if isinstance(value, dict):
        for v in value.values():
            _assert_no_pydantic_models(v)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _assert_no_pydantic_models(item)


def test_extract_trip_plan_returns_proposal_and_safe_media_without_transcripts() -> None:
    proposal = {
        "schedule": {"stops": [{"name": "Mysuru"}]},
        "budget_summary": {"known_total": {"amount": "5000", "currency": "INR"}},
    }
    state = SimpleNamespace(
        values={
            "product_outputs": {
                "media": {
                    "url": "https://www.youtube.com/watch?v=X_28RYMz6xE",
                    "analyzed": {
                        "full_transcript": "private caption text",
                        "uncertainty": {
                            "asr_low_confidence": False,
                            "ocr_sparse": True,
                            "visual_ambiguous": True,
                            "duration_mismatch": False,
                        },
                    },
                    "verified_places": [
                        {
                            "primary_name": "Mysuru",
                            "locality": "Karnataka",
                            "latitude": 12.2958,
                            "longitude": 76.6394,
                            "confidence": 0.91,
                            "verification_status": "verified",
                            "corroborating_evidence": ["caption match"],
                        }
                    ],
                },
                "travel": {"proposal": proposal, "destination_source": "verified_media"},
            }
        }
    )

    extracted = _extract_trip_plan(state)
    assert extracted is not None
    assert extracted["travel_plan"] == proposal
    assert extracted["destination_source"] == "verified_media"
    assert extracted["media"]["status"] == "verified"
    assert len(extracted["media"]["verified_places"]) == 1
    assert extracted["media"]["uncertainty_flags"]["ocr_sparse"] is True
    assert "private caption text" not in repr(extracted)


def test_extract_trip_plan_is_none_when_empty_and_returns_media_when_media_only() -> None:
    assert _extract_trip_plan(SimpleNamespace(values={"product_outputs": {}})) is None

    media_only_state = SimpleNamespace(
        values={
            "product_outputs": {
                "media": {
                    "url": "https://www.youtube.com/watch?v=X_28RYMz6xE",
                    "analyzed": {
                        "full_transcript": "secret transcript text",
                        "uncertainty": {
                            "asr_low_confidence": True,
                            "ocr_sparse": True,
                            "visual_ambiguous": True,
                            "duration_mismatch": False,
                        },
                    },
                    "location_graph": {
                        "candidates": [
                            {
                                "candidate_id": "c1",
                                "name": "Hampi",
                                "locality": "Ballari",
                                "state": "Karnataka",
                                "country": "India",
                                "latitude": 15.335,
                                "longitude": 76.46,
                                "confidence": 0.62,
                                "match_type": "asr_text",
                                "matched_clues": ["Hampi"],
                                "explanation": "Single caption mention only.",
                            }
                        ],
                        "ambiguous_locations": [],
                        "inaccessible_locations": [],
                    },
                    "verified_places": [],
                }
            }
        }
    )

    extracted = _extract_trip_plan(media_only_state)
    assert extracted is not None
    assert "travel_plan" not in extracted
    media = extracted["media"]
    assert media["status"] == "insufficient_evidence"
    assert "candidate location" in media["summary"]
    assert media["verified_places"] == []
    assert len(media["candidates"]) == 1
    assert media["candidates"][0]["name"] == "Hampi"
    assert media["uncertainty_flags"]["asr_low_confidence"] is True
    assert "secret transcript text" not in repr(extracted)


@pytest.mark.asyncio
async def test_run_media_product_stores_json_safe_dicts_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import workflows.media_locations.graph as media_graph_mod

    caption_obs = AsrObservation(
        job_id="yt-1",
        full_transcript="We visited Coorg in Karnataka",
        segments=[AsrSegment(start_time=0.0, end_time=2.5, transcript="We visited Coorg")],
    )
    analyzed = MediaAnalyzed(
        job_id="yt-1",
        asr_segments=caption_obs.segments,
        full_transcript=caption_obs.full_transcript,
        fused_clues=FusedMediaClues(audio_keywords=["Coorg"]),
        uncertainty=UncertaintyFlags(ocr_sparse=True, visual_ambiguous=True),
    )
    candidate = LocationCandidate(
        candidate_id="cand-1",
        name="Coorg",
        locality="Kodagu",
        state="Karnataka",
        latitude=12.4244,
        longitude=75.7382,
        confidence=0.88,
        match_type="asr_text",
        matched_clues=["Coorg"],
        explanation="Matched ASR transcript keyword.",
    )
    verified = VerifiedPlace(
        primary_name="Coorg",
        locality="Karnataka",
        latitude=12.4244,
        longitude=75.7382,
        confidence=0.88,
        verification_status=LocationVerificationStatus.VERIFIED,
        corroborating_evidence=["Coorg"],
        candidates_reviewed=[candidate],
    )
    graph_obj = MediaLocationGraph(
        job_id="loc-1",
        analysis_job_id="yt-1",
        candidates=[candidate],
        verified_locations=[candidate],
    )

    class FakeMediaGraph:
        async def ainvoke(self, _: dict[str, Any]) -> dict[str, Any]:
            return {
                "url": "https://www.youtube.com/watch?v=X_28RYMz6xE",
                "extraction_result": None,
                "caption_observation": caption_obs,
                "analyzed": analyzed,
                "location_graph": graph_obj,
                "verified_places": [verified],
                "attempt_count": 1,
            }

    monkeypatch.setattr(media_graph_mod, "create_media_location_graph", FakeMediaGraph)

    update = await api_service._run_media_product(
        {"request": {"media_url": "https://www.youtube.com/watch?v=X_28RYMz6xE"}}
    )
    media_output = update["product_outputs"]["media"]
    _assert_no_pydantic_models(media_output)
    assert update["status"] == "RUNNING"

    # Scenario 4: New checkpoint deserializes with zero allowed modules even under strict mode
    monkeypatch.setenv("LANGGRAPH_STRICT_MSGPACK", "true")
    strict_serde = JsonPlusSerializer(allowed_msgpack_modules=())
    typed_blob = strict_serde.dumps_typed(update)
    reloaded = strict_serde.loads_typed(typed_blob)
    assert reloaded["product_outputs"]["media"]["verified_places"][0]["primary_name"] == "Coorg"


def test_legacy_checkpoints_deserialize_without_warnings_and_block_unlisted(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caption_obs = AsrObservation(
        job_id="yt-legacy",
        full_transcript="Legacy caption text",
        segments=[AsrSegment(start_time=0.0, end_time=1.0, transcript="Legacy caption text")],
    )
    analyzed = MediaAnalyzed(
        job_id="yt-legacy",
        asr_segments=caption_obs.segments,
        uncertainty=UncertaintyFlags(ocr_sparse=True),
    )
    candidate = LocationCandidate(
        candidate_id="cand-legacy",
        name="Hampi",
        locality="Ballari",
        state="Karnataka",
        latitude=15.335,
        longitude=76.46,
        confidence=0.72,
        matched_clues=["Hampi"],
        explanation="Legacy checkpoint candidate.",
    )
    graph_obj = MediaLocationGraph(
        job_id="loc-legacy",
        analysis_job_id="yt-legacy",
        candidates=[candidate],
        ambiguous_locations=[candidate],
    )
    verified = VerifiedPlace(
        primary_name="Hampi",
        locality="Karnataka",
        latitude=15.335,
        longitude=76.46,
        confidence=0.72,
        verification_status=LocationVerificationStatus.VERIFIED,
        corroborating_evidence=["Hampi"],
        candidates_reviewed=[candidate],
    )
    route_obj = OptimizedRoute(
        stops=[
            ScheduledStop(
                position=0,
                name="Bengaluru",
                latitude=12.9716,
                longitude=77.5946,
                arrival_time=datetime(2026, 11, 1, 9, 0, tzinfo=UTC),
                departure_time=datetime(2026, 11, 1, 9, 30, tzinfo=UTC),
                stay_duration_minutes=30,
            )
        ],
        legs=[ScheduledLeg(from_stop="Bengaluru", to_stop="Mysuru", duration_minutes=180, distance_km=145.0)],
        total_travel_minutes=180,
        total_fuel_cost_inr=800.0,
        total_toll_cost_inr=100.0,
        total_cost_inr=900.0,
        is_valid=True,
        is_optimal=True,
    )

    legacy_payload = {
        "product_outputs": {
            "media": {
                "url": "https://www.youtube.com/watch?v=X_28RYMz6xE",
                "caption_observation": caption_obs,
                "analyzed": analyzed,
                "location_graph": graph_obj,
                "verified_places": [verified],
            },
            "route": {"optimized_route": route_obj},
        }
    }

    writer_serde = JsonPlusSerializer()
    serialized = writer_serde.dumps_typed(legacy_payload)

    monkeypatch.setenv("LANGGRAPH_STRICT_MSGPACK", "true")
    checkpointer = TransactionBoundCheckpointer()

    with caplog.at_level(logging.WARNING):
        restored = checkpointer.serde.loads_typed(serialized)

    assert "Deserializing unregistered type" not in caplog.text
    assert restored["product_outputs"]["media"]["verified_places"][0].primary_name == "Hampi"
    extracted = _extract_trip_plan(SimpleNamespace(values=restored))
    assert extracted is not None
    assert extracted["media"]["status"] == "verified"
    assert extracted["route"]["total_travel_minutes"] == 180

    # Explicit allowlist still blocks unlisted arbitrary classes from reconstruction
    blocked_blob = writer_serde.dumps_typed({"bad": _UnregisteredDummyModel()})
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        blocked_out = checkpointer.serde.loads_typed(blocked_blob)
    assert not isinstance(blocked_out["bad"], _UnregisteredDummyModel)
    assert "Blocked deserialization" in caplog.text


def test_extract_trip_plan_exposes_route_only_composition_results() -> None:
    route = {
        "stops": [{"name": "Bengaluru"}],
        "legs": [],
        "geometry_geojson": {
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [[77.5, 12.9], [77.6, 13.0]]},
        },
    }

    assert _extract_trip_plan(
        SimpleNamespace(values={"product_outputs": {"route": {"optimized_route": route}}})
    ) == {"route": route}


def test_extract_trip_plan_reads_standalone_travel_workflow_state() -> None:
    proposal = {"schedule": {"stops": [{"name": "Mysuru"}]}}

    assert _extract_trip_plan(SimpleNamespace(values={"proposal": proposal})) == {
        "travel_plan": proposal,
        "destination_source": "trip_brief",
    }


def test_safe_failure_message_only_exposes_known_user_actionable_errors() -> None:
    safe_event = SimpleNamespace(
        event_type="EXECUTION_FAILED",
        safe_payload={"reason": "This YouTube video has no publicly accessible captions."},
    )
    unresolved_event = SimpleNamespace(
        event_type="EXECUTION_FAILED",
        safe_payload={
            "reason": "Unresolved location coordinates: could not resolve verified coordinates for destination(s): Nowhereville."
        },
    )
    unsafe_event = SimpleNamespace(
        event_type="EXECUTION_FAILED",
        safe_payload={"reason": "Database password leaked in exception"},
    )

    assert _safe_failure_message([safe_event]) == safe_event.safe_payload["reason"]
    assert _safe_failure_message([unresolved_event]) == unresolved_event.safe_payload["reason"]
    assert _safe_failure_message([unsafe_event]) is None


def test_verified_media_places_filters_placeholder_centroid_coordinates() -> None:
    places = api_service._verified_media_places(
        {
            "media": {
                "verified_places": [
                    {
                        "primary_name": "Unresolved Media Spot",
                        "latitude": 20.5937,
                        "longitude": 78.9629,
                        "confidence": 0.9,
                        "verification_status": "verified",
                    },
                    {
                        "primary_name": "Hampi",
                        "latitude": 15.3350,
                        "longitude": 76.4600,
                        "confidence": 0.92,
                        "verification_status": "verified",
                    },
                ]
            }
        }
    )
    assert [p["primary_name"] for p in places] == ["Hampi"]
