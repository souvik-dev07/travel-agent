"""Unit tests for direct video/image media upload staging, route, and verification."""

from __future__ import annotations

import io
import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from config.config import Settings
from config.db import get_session
from contracts.media import (
    AsrObservation,
    AsrSegment,
    ExtractedAudio,
    ExtractedFrame,
    MediaExtractionResult,
    MediaExtractionStatus,
    OcrObservation,
    OcrWord,
)
from functions.api.app import create_app
from functions.api.routes import discovery as discovery_route
from functions.media_analyzer.entity_extractor import (
    ExtractedPlaceCandidate,
    PlaceEntityExtractor,
    PlaceExtractionResult,
)
from functions.media_extractor.upload import (
    MAX_UPLOAD_BYTES,
    UploadTooLargeError,
    consume_staged_upload,
    stage_uploaded_media,
)
from middleware.auth import AuthenticatedUser, get_current_user
from middleware.rate_limit import public_request_rate_limiter
from workflows.media_locations import nodes as media_nodes


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), color="white").save(buf, format="PNG")
    return buf.getvalue()


def test_stage_and_consume_uploaded_media_enforces_safety_and_cleanup(tmp_path: Path) -> None:
    png_data = _png_bytes()
    upload_id, display_name = stage_uploaded_media(
        png_data,
        filename="../holiday clip!!.png",
        content_type="image/png",
        staging_dir=tmp_path,
    )
    assert display_name.endswith(".png")
    staged_file = tmp_path / f"{upload_id}.png"
    assert staged_file.exists()

    consumed_bytes, consumed_name = consume_staged_upload(upload_id, staging_dir=tmp_path)
    assert consumed_bytes == png_data
    assert consumed_name == f"{upload_id}.png"
    assert not staged_file.exists()

    with pytest.raises(FileNotFoundError):
        consume_staged_upload(upload_id, staging_dir=tmp_path)

    with pytest.raises(ValueError, match="empty"):
        stage_uploaded_media(b"", filename="empty.mp4", content_type="video/mp4", staging_dir=tmp_path)

    with pytest.raises(UploadTooLargeError, match="50 MiB"):
        stage_uploaded_media(
            b"a" * (MAX_UPLOAD_BYTES + 1),
            filename="huge.mp4",
            content_type="video/mp4",
            staging_dir=tmp_path,
        )

    with pytest.raises(ValueError, match="HTML/SVG/XML"):
        stage_uploaded_media(
            b"<html><body>bad</body></html>",
            filename="fake.png",
            content_type="image/png",
            staging_dir=tmp_path,
        )

    with pytest.raises(ValueError, match="Unsupported upload content type"):
        stage_uploaded_media(
            b"svg-bytes-placeholder",
            filename="vector.svg",
            content_type="image/svg+xml",
            staging_dir=tmp_path,
        )

    with pytest.raises(ValueError):
        consume_staged_upload("../etc/passwd", staging_dir=tmp_path)


def test_upload_route_accepts_media_only_and_media_trip_seed_and_cleans_up_on_error(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    import functions.media_extractor.upload as upload_module

    monkeypatch.setattr(upload_module, "get_upload_staging_dir", lambda: tmp_path)

    app = create_app()
    fake_user = AuthenticatedUser(id=uuid.uuid4(), email="traveler@example.com")
    app.dependency_overrides[get_current_user] = lambda: fake_user
    app.dependency_overrides[get_session] = lambda: object()
    app.dependency_overrides[public_request_rate_limiter] = lambda: None

    captured: list[dict[str, Any]] = []

    async def fake_accept_composition_job(**kwargs: Any) -> dict[str, Any]:
        captured.append(kwargs)
        job_id = uuid.uuid4()
        return {
            "job_id": job_id,
            "status": "QUEUED",
            "status_url": f"/api/v1/jobs/{job_id}",
        }

    monkeypatch.setattr(discovery_route, "accept_composition_job", fake_accept_composition_job)
    client = TestClient(app)
    png_data = _png_bytes()

    # 1. Missing Idempotency-Key -> 400
    no_key = client.post(
        "/api/v1/discovery/media/upload",
        files={"file": ("clip.png", png_data, "image/png")},
        data={"products": json.dumps(["media"])},
    )
    assert no_key.status_code == 400

    # 2. Rejected HTML payload -> 400
    bad_payload = client.post(
        "/api/v1/discovery/media/upload",
        headers={"Idempotency-Key": "upload-key-bad"},
        files={"file": ("reel.png", b"<!doctype html><html></html>", "image/png")},
        data={"products": json.dumps(["media"])},
    )
    assert bad_payload.status_code == 400

    # 3. Valid media-only upload -> 202 with staged reference and no raw bytes in persisted job payload
    res_media = client.post(
        "/api/v1/discovery/media/upload",
        headers={"Idempotency-Key": "upload-key-1"},
        files={"file": ("instagram_reel.mp4", b"\x00\x00\x00\x18ftypmp42", "video/mp4")},
        data={"products": json.dumps(["media"])},
    )
    assert res_media.status_code == 202
    assert res_media.json()["status"] == "QUEUED"
    payload_1 = captured[0]["payload"]
    assert payload_1["uploaded_filename"] == "instagram_reel.mp4"
    assert payload_1["media_url"] == "upload://instagram_reel.mp4"
    upload_id_1 = payload_1["uploaded_media_id"]
    assert (tmp_path / f"{upload_id_1}.mp4").exists()
    assert b"ftypmp42" not in json.dumps(payload_1).encode()

    # 4. Valid media + travel with trip_seed -> 202
    res_trip = client.post(
        "/api/v1/discovery/media/upload",
        headers={"Idempotency-Key": "upload-key-2"},
        files={"file": ("fb_clip.mov", b"\x00\x00\x00\x14ftypqt  ", "video/quicktime")},
        data={
            "products": json.dumps(["media", "travel"]),
            "trip_seed": json.dumps(
                {
                    "origin_name": "Mumbai",
                    "origin_lat": 19.076,
                    "origin_lng": 72.8777,
                    "start_date": "2026-12-20",
                    "end_date": "2026-12-23",
                    "adults": 2,
                    "rooms": 1,
                    "preferred_modes": ["car_petrol"],
                }
            ),
        },
    )
    assert res_trip.status_code == 202
    payload_2 = captured[1]["payload"]
    assert payload_2["trip_seed"]["origin_name"] == "Mumbai"
    assert (tmp_path / f"{payload_2['uploaded_media_id']}.mov").exists()

    # 5. Cleanup if job acceptance raises
    async def failing_accept(**_: Any) -> dict[str, Any]:
        raise RuntimeError("db down")

    monkeypatch.setattr(discovery_route, "accept_composition_job", failing_accept)
    with pytest.raises(RuntimeError, match="db down"):
        client.post(
            "/api/v1/discovery/media/upload",
            headers={"Idempotency-Key": "upload-key-fail"},
            files={"file": ("cleanup.png", png_data, "image/png")},
            data={"products": json.dumps(["media"])},
        )
    # Only the 2 staged files from accepted jobs remain
    assert len(list(tmp_path.glob("*"))) == 2


@pytest.mark.asyncio
async def test_uploaded_video_verifies_place_when_frame_ocr_and_speech_corroborate(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    import functions.media_analyzer.graph as graph_module
    import functions.media_analyzer.service as analyzer_service
    import functions.media_extractor.upload as upload_module

    monkeypatch.setattr(upload_module, "get_upload_staging_dir", lambda: tmp_path)
    monkeypatch.setattr(
        analyzer_service,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            MEDIA_ANALYSIS_PROVIDER="free",
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
        ),
    )
    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            MEDIA_ANALYSIS_PROVIDER="free",
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
        ),
    )

    upload_id, filename = stage_uploaded_media(
        b"\x00\x00\x00\x18ftypmp42",
        filename="goa_reel.mp4",
        content_type="video/mp4",
        staging_dir=tmp_path,
    )

    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=1.5,
        width=64,
        height=64,
        image_hash="a" * 16,
        blur_score=140.0,
        brightness=120.0,
        is_blurry=False,
        image_bytes=_png_bytes(),
        frame_source="video_frame",
    )
    audio = ExtractedAudio(
        duration_seconds=8.0,
        channels=1,
        sample_rate=16000,
        audio_bytes=b"RIFF-fake-wav",
    )

    class StubExtractorService:
        async def extract_media(
            self,
            media_bytes: bytes,
            filename_hint: str = "media.jpg",
            request: Any = None,
            **_: Any,
        ) -> MediaExtractionResult:
            del media_bytes, filename_hint, request
            return MediaExtractionResult(
                job_id=uuid.uuid4(),
                correlation_id=uuid.uuid4(),
                status=MediaExtractionStatus.SUCCESS,
                duration_seconds=8.0,
                total_frames_extracted=1,
                selected_frames=[frame],
                audio=audio,
            )

    class StubLocalAnalyzer:
        def extract_text(self, _: Image.Image, kf: ExtractedFrame) -> OcrObservation:
            return OcrObservation(
                frame_timestamp=kf.timestamp_seconds,
                frame_index=kf.frame_index,
                detected_texts=["Fort Aguada, Goa"],
                words=[OcrWord(text="Fort Aguada", confidence=0.92, language="en")],
                languages=["en"],
                mean_confidence=0.92,
            )

        async def transcribe_audio(self, audio_bytes: bytes, *, job_id: str) -> AsrObservation:
            assert audio_bytes == b"RIFF-fake-wav"
            return AsrObservation(
                job_id=job_id,
                status="COMPLETED",
                full_transcript="We reached Fort Aguada before sunset.",
                segments=[
                    AsrSegment(
                        start_time=1.0,
                        end_time=4.0,
                        transcript="We reached Fort Aguada before sunset.",
                        confidence=0.88,
                        language="en",
                    )
                ],
                primary_language="en",
                overall_confidence=0.88,
            )

    class StubGeocoder:
        async def search(self, query: str) -> list[dict[str, Any]]:
            assert "fort aguada" in query.lower()
            return [
                {
                    "name": "Fort Aguada",
                    "display_name": "Fort Aguada, Candolim, North Goa, Goa, India",
                    "lat": "15.4922",
                    "lon": "73.7736",
                    "osm_type": "way",
                    "osm_id": 987654,
                    "importance": 0.72,
                    "address": {"state": "Goa", "county": "North Goa", "country": "India"},
                }
            ]

    async def fake_complete(_sys: str, _usr: str) -> tuple[str, str]:
        return (
            json.dumps(
                {
                    "places": [
                        {
                            "query": "Fort Aguada Goa",
                            "place_name": "Fort Aguada",
                            "source_field": "ocr",
                            "evidence_quote": "Fort Aguada, Goa",
                            "confidence": 0.75,
                        },
                        {
                            "query": "Fort Aguada Goa",
                            "place_name": "Fort Aguada",
                            "source_field": "transcript",
                            "evidence_quote": "We reached Fort Aguada before sunset.",
                            "confidence": 0.75,
                        },
                    ]
                }
            ),
            "gemini:test",
        )

    extractor = PlaceEntityExtractor(complete_fn=fake_complete)
    real_service = analyzer_service.MediaAnalyzerService(
        local_analyzer=StubLocalAnalyzer(),
        entity_extractor=extractor,
    )

    monkeypatch.setattr(media_nodes, "MediaExtractorService", StubExtractorService)
    monkeypatch.setattr(media_nodes, "MediaAnalyzerService", lambda: real_service)
    monkeypatch.setattr(graph_module, "NominatimGeocoder", lambda: StubGeocoder())

    result = await media_nodes.process_media_node(
        {
            "url": f"upload://{filename}",
            "uploaded_media_id": upload_id,
            "uploaded_filename": filename,
            "extraction_result": None,
            "caption_observation": None,
            "media_metadata": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    assert not (tmp_path / f"{upload_id}.mp4").exists()
    assert len(result["verified_places"]) == 1
    assert result["verified_places"][0].primary_name == "Fort Aguada"
    assert result["verified_places"][0].verification_status.value == "verified"
    assert result["analyzed"].models_used == {
        "ocr": "local-rapidocr",
        "asr": "local-faster-whisper",
        "entity_extractor": "gemini:test",
    }


@pytest.mark.asyncio
async def test_entity_extractor_preserves_cross_modal_ocr_and_transcript_corroboration() -> None:
    async def one_sided_complete(_sys: str, _usr: str) -> tuple[str, str]:
        return (
            json.dumps(
                {
                    "places": [
                        {
                            "query": "Fort Aguada",
                            "place_name": "Fort Aguada",
                            "source_field": "transcript",
                            "evidence_quote": "Visit Fort Aguada",
                            "confidence": 0.75,
                        }
                    ]
                }
            ),
            "gemini:test",
        )

    extractor = PlaceEntityExtractor(complete_fn=one_sided_complete)
    res: PlaceExtractionResult = await extractor.extract_places(
        transcript="Visit Fort Aguada in Goa",
        ocr_texts=["FORT AGUADA"],
    )
    assert isinstance(res.places[0], ExtractedPlaceCandidate)
    fields = {p.source_field for p in res.places if p.place_name == "Fort Aguada"}
    assert fields == {"transcript", "ocr"}


@pytest.mark.asyncio
async def test_free_mode_uploaded_image_uses_local_ocr_without_aws_calls(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    import boto3
    from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer

    import functions.media_analyzer.graph as graph_module
    import functions.media_analyzer.service as analyzer_service
    import functions.media_extractor.upload as upload_module
    from functions.media_analyzer.planner_bridge import sanitize_media_output_for_checkpoint

    def forbid_boto3(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("boto3.client must not be called when MEDIA_ANALYSIS_PROVIDER=free")

    monkeypatch.setattr(boto3, "client", forbid_boto3)
    monkeypatch.setattr(upload_module, "get_upload_staging_dir", lambda: tmp_path)
    free_settings = Settings(
        _env_file=None,
        MEDIA_ANALYSIS_PROVIDER="free",
        MEDIA_GEOCODER_PROVIDER="nominatim",
        NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
    )
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: free_settings)
    monkeypatch.setattr(graph_module, "get_settings", lambda: free_settings)

    upload_id, filename = stage_uploaded_media(
        _png_bytes(),
        filename="insta_story.png",
        content_type="image/png",
        staging_dir=tmp_path,
    )

    class StubLocalOcr:
        def extract_text(self, _: Image.Image, kf: ExtractedFrame) -> OcrObservation:
            return OcrObservation(
                frame_timestamp=kf.timestamp_seconds,
                frame_index=kf.frame_index,
                detected_texts=["Chapora Fort, Goa"],
                words=[OcrWord(text="Chapora Fort", confidence=0.9, language="en")],
                languages=["en"],
                mean_confidence=0.9,
            )

    class StubGeocoder:
        async def search(self, query: str) -> list[dict[str, Any]]:
            assert "chapora" in query.lower()
            return [
                {
                    "name": "Chapora Fort",
                    "display_name": "Chapora Fort, Bardez, North Goa, Goa, India",
                    "lat": "15.6061",
                    "lon": "73.7367",
                    "osm_type": "way",
                    "osm_id": 445566,
                    "importance": 0.65,
                    "address": {"state": "Goa", "county": "North Goa", "country": "India"},
                }
            ]

    async def fake_complete(_sys: str, _usr: str) -> tuple[str, str]:
        return (
            json.dumps(
                {
                    "places": [
                        {
                            "query": "Chapora Fort Goa",
                            "place_name": "Chapora Fort",
                            "source_field": "ocr",
                            "evidence_quote": "Chapora Fort, Goa",
                            "confidence": 0.72,
                        }
                    ]
                }
            ),
            "gemini:test",
        )

    real_service = analyzer_service.MediaAnalyzerService(
        local_analyzer=StubLocalOcr(),
        entity_extractor=PlaceEntityExtractor(complete_fn=fake_complete),
    )
    monkeypatch.setattr(media_nodes, "MediaAnalyzerService", lambda: real_service)
    monkeypatch.setattr(graph_module, "NominatimGeocoder", lambda: StubGeocoder())

    result = await media_nodes.process_media_node(
        {
            "url": f"upload://{filename}",
            "uploaded_media_id": upload_id,
            "uploaded_filename": filename,
            "extraction_result": None,
            "caption_observation": None,
            "media_metadata": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    assert not (tmp_path / f"{upload_id}.png").exists()
    assert result["analyzed"].models_used["ocr"] == "local-rapidocr"
    assert len(result["location_graph"].candidates) == 1
    assert result["location_graph"].candidates[0].name == "Chapora Fort"

    sanitized = sanitize_media_output_for_checkpoint(
        {
            "url": f"upload://{filename}",
            "extraction_result": result["extraction_result"].model_dump(mode="json"),
            "analyzed": result["analyzed"].model_dump(mode="json"),
            "location_graph": result["location_graph"].model_dump(mode="json"),
            "verified_places": [p.model_dump(mode="json") for p in result["verified_places"]],
        }
    )
    dumped = json.dumps(sanitized)
    assert "image_bytes" not in dumped
    assert "audio_bytes" not in dumped
    JsonPlusSerializer().dumps_typed(sanitized)


@pytest.mark.asyncio
async def test_free_mode_uploaded_video_uses_local_ocr_and_asr_without_aws_calls(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    import boto3

    import functions.media_analyzer.graph as graph_module
    import functions.media_analyzer.service as analyzer_service
    import functions.media_extractor.upload as upload_module

    def forbid_boto3(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("boto3.client must not be called when MEDIA_ANALYSIS_PROVIDER=free")

    monkeypatch.setattr(boto3, "client", forbid_boto3)
    monkeypatch.setattr(upload_module, "get_upload_staging_dir", lambda: tmp_path)
    free_settings = Settings(
        _env_file=None,
        MEDIA_ANALYSIS_PROVIDER="free",
        MEDIA_GEOCODER_PROVIDER="nominatim",
        NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
    )
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: free_settings)
    monkeypatch.setattr(graph_module, "get_settings", lambda: free_settings)

    upload_id, filename = stage_uploaded_media(
        b"\x00\x00\x00\x18ftypmp42",
        filename="yt_clip.mp4",
        content_type="video/mp4",
        staging_dir=tmp_path,
    )
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=1.0,
        width=64,
        height=64,
        image_hash="b" * 16,
        blur_score=140.0,
        brightness=120.0,
        is_blurry=False,
        image_bytes=_png_bytes(),
        frame_source="video_frame",
    )
    audio = ExtractedAudio(
        duration_seconds=5.0,
        channels=1,
        sample_rate=16000,
        audio_bytes=b"RIFF-audio",
    )

    class StubExtractorService:
        async def extract_media(self, *_args: Any, **_kwargs: Any) -> MediaExtractionResult:
            return MediaExtractionResult(
                job_id=uuid.uuid4(),
                correlation_id=uuid.uuid4(),
                status=MediaExtractionStatus.SUCCESS,
                duration_seconds=5.0,
                total_frames_extracted=1,
                selected_frames=[frame],
                audio=audio,
            )

    class StubLocalAnalyzer:
        def extract_text(self, _: Image.Image, kf: ExtractedFrame) -> OcrObservation:
            return OcrObservation(
                frame_timestamp=kf.timestamp_seconds,
                frame_index=kf.frame_index,
                detected_texts=["Dudhsagar Falls"],
                words=[OcrWord(text="Dudhsagar Falls", confidence=0.91, language="en")],
                languages=["en"],
                mean_confidence=0.91,
            )

        async def transcribe_audio(self, _audio_bytes: bytes, *, job_id: str) -> AsrObservation:
            return AsrObservation(
                job_id=job_id,
                status="COMPLETED",
                full_transcript="Hiking to Dudhsagar Falls in Goa.",
                segments=[
                    AsrSegment(
                        start_time=0.5,
                        end_time=3.0,
                        transcript="Hiking to Dudhsagar Falls in Goa.",
                        confidence=0.89,
                        language="en",
                    )
                ],
                primary_language="en",
                overall_confidence=0.89,
            )

    class StubGeocoder:
        async def search(self, _query: str) -> list[dict[str, Any]]:
            return [
                {
                    "name": "Dudhsagar Falls",
                    "display_name": "Dudhsagar Falls, Sonauli, South Goa, Goa, India",
                    "lat": "15.3144",
                    "lon": "74.3143",
                    "osm_type": "node",
                    "osm_id": 112233,
                    "importance": 0.74,
                    "address": {"state": "Goa", "county": "South Goa", "country": "India"},
                }
            ]

    async def fake_complete(_sys: str, _usr: str) -> tuple[str, str]:
        return (
            json.dumps(
                {
                    "places": [
                        {
                            "query": "Dudhsagar Falls Goa",
                            "place_name": "Dudhsagar Falls",
                            "source_field": "transcript",
                            "evidence_quote": "Hiking to Dudhsagar Falls",
                            "confidence": 0.75,
                        }
                    ]
                }
            ),
            "gemini:test",
        )

    real_service = analyzer_service.MediaAnalyzerService(
        local_analyzer=StubLocalAnalyzer(),
        entity_extractor=PlaceEntityExtractor(complete_fn=fake_complete),
    )
    monkeypatch.setattr(media_nodes, "MediaExtractorService", StubExtractorService)
    monkeypatch.setattr(media_nodes, "MediaAnalyzerService", lambda: real_service)
    monkeypatch.setattr(graph_module, "NominatimGeocoder", lambda: StubGeocoder())

    result = await media_nodes.process_media_node(
        {
            "url": f"upload://{filename}",
            "uploaded_media_id": upload_id,
            "uploaded_filename": filename,
            "extraction_result": None,
            "caption_observation": None,
            "media_metadata": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    assert len(result["verified_places"]) == 1
    assert result["verified_places"][0].primary_name == "Dudhsagar Falls"
    assert result["analyzed"].models_used["ocr"] == "local-rapidocr"
    assert result["analyzed"].models_used["asr"] == "local-faster-whisper"


@pytest.mark.asyncio
async def test_aws_mode_missing_credentials_fails_clearly_without_falling_back_to_free_or_mock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from botocore.exceptions import NoCredentialsError

    import functions.media_analyzer.aws as aws_module
    import functions.media_analyzer.service as analyzer_service
    from functions.api.routes.jobs import _safe_failure_message
    from functions.media_analyzer.aws import AwsMediaAnalyzer

    aws_settings = Settings(
        _env_file=None,
        MEDIA_ANALYSIS_PROVIDER="aws",
        AWS_REGION="ap-south-1",
    )
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: aws_settings)
    monkeypatch.setattr(aws_module, "get_settings", lambda: aws_settings)

    class MissingCredsTextract:
        def detect_document_text(self, **_: Any) -> dict[str, Any]:
            raise NoCredentialsError()

    monkeypatch.setattr(
        analyzer_service,
        "MediaAnalyzerService",
        analyzer_service.MediaAnalyzerService,
    )
    service = analyzer_service.MediaAnalyzerService()
    aws_stub = AwsMediaAnalyzer(
        textract_client=MissingCredsTextract(),
        transcribe_client=object(),
        s3_client=object(),
    )
    service._aws_analyzer = aws_stub
    service.ocr_engine = aws_stub

    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=32,
        height=32,
        image_hash="c" * 16,
        blur_score=100.0,
        brightness=120.0,
        is_blurry=False,
        image_bytes=_png_bytes(),
    )
    with pytest.raises(RuntimeError, match="AWS media analysis requires valid AWS credentials"):
        await service.analyze_media(frames=[frame])

    event = type(
        "Evt",
        (),
        {
            "event_type": "EXECUTION_FAILED",
            "safe_payload": {
                "reason": (
                    "AWS media analysis requires valid AWS credentials and IAM configuration "
                    "(MEDIA_ANALYSIS_PROVIDER=aws). Configure AWS credentials or set "
                    "MEDIA_ANALYSIS_PROVIDER=free for local OCR/ASR."
                )
            },
        },
    )()
    safe_msg = _safe_failure_message([event])
    assert safe_msg is not None
    assert "MEDIA_ANALYSIS_PROVIDER=free" in safe_msg


@pytest.mark.asyncio
async def test_missing_local_ocr_asr_or_ffmpeg_produces_actionable_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import builtins

    import functions.media_analyzer.service as analyzer_service
    from functions.api.routes.jobs import _safe_failure_message
    from functions.media_extractor.service import MediaExtractorService

    # Still images succeed without FFmpeg/FFprobe.
    no_ffmpeg_extractor = MediaExtractorService(ffmpeg_bin=None, ffprobe_bin=None)
    no_ffmpeg_extractor._ffmpeg = None
    no_ffmpeg_extractor._ffprobe = None
    img_result = await no_ffmpeg_extractor.extract_media(_png_bytes(), filename_hint="still.png")
    assert img_result.status == MediaExtractionStatus.SUCCESS

    # Non-WAV video container without FFmpeg fails with explicit installation guidance.
    video_result = await no_ffmpeg_extractor.extract_media(
        b"\x00\x00\x00\x18ftypmp42",
        filename_hint="clip.mp4",
    )
    assert video_result.status == MediaExtractionStatus.UNSUPPORTED_FORMAT
    assert video_result.error_message is not None
    assert "FFmpeg binary not detected" in video_result.error_message
    assert "still images do not require FFmpeg" in video_result.error_message

    # Missing rapidocr-onnxruntime / faster-whisper raises explicit uv sync --extra media-local error.
    free_settings = Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="free")
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: free_settings)
    real_import = builtins.__import__

    def block_local(name: str, *args: Any, **kwargs: Any) -> Any:
        if name in {"rapidocr_onnxruntime", "faster_whisper"}:
            raise ImportError(f"blocked {name}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", block_local)
    service = analyzer_service.MediaAnalyzerService()
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=32,
        height=32,
        image_hash="d" * 16,
        blur_score=100.0,
        brightness=120.0,
        is_blurry=False,
        image_bytes=_png_bytes(),
    )
    with pytest.raises(RuntimeError, match="uv sync --extra media-local") as ocr_exc:
        await service.analyze_media(frames=[frame])

    evt = type(
        "Evt",
        (),
        {"event_type": "EXECUTION_FAILED", "safe_payload": {"reason": str(ocr_exc.value)}},
    )()
    assert "uv sync --extra media-local" in (_safe_failure_message([evt]) or "")


@pytest.mark.asyncio
async def test_llm_provider_outage_preserves_local_ocr_and_transcript_without_switching_to_aws(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import boto3

    import functions.media_analyzer.service as analyzer_service

    def forbid_boto3(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("Model outage must never fall back to AWS")

    monkeypatch.setattr(boto3, "client", forbid_boto3)
    free_settings = Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="free")
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: free_settings)

    class StubLocalAnalyzer:
        def extract_text(self, _: Image.Image, kf: ExtractedFrame) -> OcrObservation:
            return OcrObservation(
                frame_timestamp=kf.timestamp_seconds,
                frame_index=kf.frame_index,
                detected_texts=["Aguada Lighthouse"],
                words=[OcrWord(text="Aguada", confidence=0.9, language="en")],
                languages=["en"],
                mean_confidence=0.9,
            )

        async def transcribe_audio(self, _audio_bytes: bytes, *, job_id: str) -> AsrObservation:
            return AsrObservation(
                job_id=job_id,
                status="COMPLETED",
                full_transcript="Exploring Baga Beach in Goa",
                segments=[
                    AsrSegment(
                        start_time=0.0,
                        end_time=2.0,
                        transcript="Exploring Baga Beach in Goa",
                        confidence=0.88,
                        language="en",
                    )
                ],
                primary_language="en",
                overall_confidence=0.88,
            )

    async def failing_llm(_sys: str, _usr: str) -> tuple[str, str]:
        raise RuntimeError("503 UNAVAILABLE; OpenRouter returned empty content")

    service = analyzer_service.MediaAnalyzerService(
        local_analyzer=StubLocalAnalyzer(),
        entity_extractor=PlaceEntityExtractor(complete_fn=failing_llm),
    )
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=32,
        height=32,
        image_hash="e" * 16,
        blur_score=100.0,
        brightness=120.0,
        is_blurry=False,
        image_bytes=_png_bytes(),
    )
    analyzed = await service.analyze_media(
        frames=[frame],
        audio_bytes=b"RIFF-audio",
        job_id="outage-job-1",
    )

    assert analyzed.source_metadata["entity_extraction_status"] == "error"
    assert analyzed.ocr_results[0].detected_texts == ["Aguada Lighthouse"]
    assert analyzed.full_transcript == "Exploring Baga Beach in Goa"
    assert analyzed.models_used == {"ocr": "local-rapidocr", "asr": "local-faster-whisper"}


@pytest.mark.asyncio
async def test_analyzer_failure_cleans_up_staged_upload_and_records_sanitized_terminal_failure(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    from botocore.exceptions import NoCredentialsError

    import functions.media_analyzer.aws as aws_module
    import functions.media_analyzer.service as analyzer_service
    import functions.media_extractor.upload as upload_module
    from functions.api.routes.jobs import _safe_failure_message
    from functions.media_analyzer.aws import AwsMediaAnalyzer
    from functions.orchestrator.execution.runner import _sanitize_failure_reason

    monkeypatch.setattr(upload_module, "get_upload_staging_dir", lambda: tmp_path)
    aws_settings = Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="aws")
    monkeypatch.setattr(analyzer_service, "get_settings", lambda: aws_settings)
    monkeypatch.setattr(aws_module, "get_settings", lambda: aws_settings)

    upload_id, filename = stage_uploaded_media(
        _png_bytes(),
        filename="fail_cleanup.png",
        content_type="image/png",
        staging_dir=tmp_path,
    )

    class MissingCredsTextract:
        def detect_document_text(self, **_: Any) -> dict[str, Any]:
            raise NoCredentialsError()

    svc = analyzer_service.MediaAnalyzerService()
    aws_stub = AwsMediaAnalyzer(
        textract_client=MissingCredsTextract(),
        transcribe_client=object(),
        s3_client=object(),
    )
    svc._aws_analyzer = aws_stub
    svc.ocr_engine = aws_stub
    monkeypatch.setattr(media_nodes, "MediaAnalyzerService", lambda: svc)

    with pytest.raises(RuntimeError, match="AWS media analysis requires valid AWS credentials") as exc:
        await media_nodes.process_media_node(
            {
                "url": f"upload://{filename}",
                "uploaded_media_id": upload_id,
                "uploaded_filename": filename,
                "extraction_result": None,
                "caption_observation": None,
                "media_metadata": None,
                "analyzed": None,
                "location_graph": None,
                "verified_places": [],
                "attempt_count": 0,
            }
        )

    assert not (tmp_path / f"{upload_id}.png").exists()

    leaky = f"{exc.value} Bearer secret-jwt-token AKIAIOSFODNN7EXAMPLE aws_secret_access_key=topsecret"
    sanitized = _sanitize_failure_reason(leaky)
    assert "secret-jwt-token" not in sanitized
    assert "AKIAIOSFODNN7EXAMPLE" not in sanitized
    assert "topsecret" not in sanitized

    evt = type(
        "Evt",
        (),
        {"event_type": "EXECUTION_FAILED", "safe_payload": {"reason": sanitized}},
    )()
    msg = _safe_failure_message([evt])
    assert msg is not None
    assert msg.startswith("AWS media analysis requires valid AWS credentials")


def test_media_analyzer_service_rejects_unknown_provider_without_mock_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace

    import functions.media_analyzer.service as analyzer_service

    monkeypatch.setattr(
        analyzer_service,
        "get_settings",
        lambda: SimpleNamespace(MEDIA_ANALYSIS_PROVIDER="unsupported"),
    )

    with pytest.raises(ValueError, match="Unsupported MEDIA_ANALYSIS_PROVIDER"):
        analyzer_service.MediaAnalyzerService()
