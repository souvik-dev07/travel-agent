from __future__ import annotations

import io
import json
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from PIL import Image

from config.config import Settings
from contracts.media import (
    AsrObservation,
    AsrSegment,
    ExtractedFrame,
    FusedMediaClues,
    MediaAnalyzed,
    MediaClue,
    MediaExtractionStatus,
)
from functions.media_analyzer.aws import AwsMediaAnalyzer
from functions.media_analyzer.graph import LocationGraphBuilder
from functions.media_analyzer.service import MediaAnalyzerService
from functions.media_analyzer.youtube import fetch_youtube_captions, youtube_video_id
from functions.media_extractor.download import download_direct_media
from functions.media_extractor.service import MediaExtractorService
from functions.optimizer.routing import get_route_geometry, get_transit_matrix


@pytest.mark.asyncio
async def test_direct_media_download_uses_allowlist_and_sanitizes_filename(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_extractor.download as downloader

    monkeypatch.setattr(
        downloader,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            MEDIA_ALLOWED_HOSTS=["media.example"],
        ),
    )

    async def resolve_public_host(_: str) -> None:
        return None

    monkeypatch.setattr(downloader, "_resolve_public_host", resolve_public_host)
    transport = httpx.MockTransport(
        lambda _: httpx.Response(200, headers={"content-type": "image/png"}, content=b"image")
    )

    data, filename = await download_direct_media(
        "https://media.example/files/%2F..%2Fimage.png",
        transport=transport,
    )

    assert data == b"image"
    assert filename == "image.png"


@pytest.mark.asyncio
async def test_direct_media_download_fails_closed_without_allowlist(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_extractor.download as downloader

    monkeypatch.setattr(
        downloader,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=[]),
    )
    with pytest.raises(RuntimeError, match="MEDIA_ALLOWED_HOSTS"):
        await download_direct_media("https://media.example/image.png")


@pytest.mark.asyncio
async def test_direct_media_download_rejects_private_dns_results(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_extractor.download as downloader

    monkeypatch.setattr(
        downloader.socket,
        "getaddrinfo",
        lambda *_args, **_kwargs: [
            (2, 1, 6, "", ("127.0.0.1", 443)),
        ],
    )
    with pytest.raises(ValueError, match="non-public"):
        await downloader._resolve_public_host("media.example")


@pytest.mark.asyncio
async def test_direct_media_download_rejects_redirects(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_extractor.download as downloader

    monkeypatch.setattr(
        downloader,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=["media.example"]),
    )

    async def resolve_public_host(_: str) -> None:
        return None

    monkeypatch.setattr(downloader, "_resolve_public_host", resolve_public_host)
    transport = httpx.MockTransport(
        lambda _: httpx.Response(302, headers={"location": "https://other.example/file"})
    )
    with pytest.raises(ValueError, match="redirects"):
        await download_direct_media("https://media.example/image.png", transport=transport)


@pytest.mark.asyncio
async def test_google_route_matrix_maps_provider_durations_and_distances(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            ROUTING_PROVIDER="google",
            GOOGLE_MAPS_API_KEY="test-key",
        ),
    )
    calls = 0

    def respond(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.method == "POST"
        assert request.headers["X-Goog-Api-Key"] == "test-key"
        return httpx.Response(
            200,
            text="\n".join(
                [
                    '{"originIndex":0,"destinationIndex":0,"condition":"ROUTE_EXISTS","duration":"0s","distanceMeters":0}',
                    '{"originIndex":0,"destinationIndex":1,"condition":"ROUTE_EXISTS","duration":"3600s","distanceMeters":120500}',
                    '{"originIndex":1,"destinationIndex":0,"condition":"ROUTE_EXISTS","duration":"1800s","distanceMeters":90200}',
                    '{"originIndex":1,"destinationIndex":1,"condition":"ROUTE_EXISTS","duration":"0s","distanceMeters":0}',
                ]
            ),
        )

    time_matrix, distance_matrix = await get_transit_matrix(
        [(12.0, 77.0), (13.0, 78.0)],
        transport=httpx.MockTransport(respond),
    )

    assert calls == 1
    assert time_matrix == [[0, 60], [30, 0]]
    assert distance_matrix == [[0.0, 120.5], [90.2, 0.0]]


@pytest.mark.asyncio
async def test_google_route_matrix_requires_api_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(_env_file=None, ROUTING_PROVIDER="google", GOOGLE_MAPS_API_KEY=None),
    )
    with pytest.raises(RuntimeError, match="GOOGLE_MAPS_API_KEY"):
        await get_transit_matrix([(12.0, 77.0), (13.0, 78.0)])


@pytest.mark.asyncio
async def test_google_route_matrix_sends_avoid_options(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            ROUTING_PROVIDER="google",
            GOOGLE_MAPS_API_KEY="test-key",
        ),
    )

    def respond(request: httpx.Request) -> httpx.Response:
        request_payload = json.loads(request.content)
        assert request_payload["routeModifiers"] == {
            "avoidTolls": True,
            "avoidHighways": True,
            "avoidFerries": False,
        }
        return httpx.Response(
            200,
            text="\n".join(
                [
                    '{"originIndex":0,"destinationIndex":0,"condition":"ROUTE_EXISTS","duration":"0s","distanceMeters":0}',
                    '{"originIndex":0,"destinationIndex":1,"condition":"ROUTE_EXISTS","duration":"60s","distanceMeters":1000}',
                    '{"originIndex":1,"destinationIndex":0,"condition":"ROUTE_EXISTS","duration":"60s","distanceMeters":1000}',
                    '{"originIndex":1,"destinationIndex":1,"condition":"ROUTE_EXISTS","duration":"0s","distanceMeters":0}',
                ]
            ),
        )

    await get_transit_matrix(
        [(12.0, 77.0), (13.0, 78.0)],
        route_options={"avoid_tolls": True, "avoid_highways": True},
        transport=httpx.MockTransport(respond),
    )


@pytest.mark.asyncio
async def test_google_directions_returns_geojson_geometry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            ROUTING_PROVIDER="google",
            GOOGLE_MAPS_API_KEY="test-key",
            GOOGLE_MAPS_DIRECTIONS_URL="https://maps.example/directions",
        ),
    )

    def respond(request: httpx.Request) -> httpx.Response:
        request_payload = json.loads(request.content)
        assert request_payload["origin"]["location"]["latLng"]["latitude"] == 12.0
        assert request_payload["destination"]["location"]["latLng"]["longitude"] == 78.0
        return httpx.Response(
            200,
            json={
                "routes": [{"polyline": {"encodedPolyline": "_p~iF~ps|U_ulLnnqC_mqNvxq`@"}}],
            },
        )

    geometry = await get_route_geometry(
        [(12.0, 77.0), (13.0, 78.0)],
        transport=httpx.MockTransport(respond),
    )

    assert geometry["geometry"]["type"] == "LineString"
    assert len(geometry["geometry"]["coordinates"]) == 3


@pytest.mark.asyncio
async def test_osrm_routes_pass_exclude_options_for_tolls_and_highways(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(_env_file=None, ROUTING_PROVIDER="osrm"),
    )
    seen_urls: list[str] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        if "/table/v1/" in request.url.path:
            return httpx.Response(
                200,
                json={"code": "Ok", "durations": [[0, 600], [600, 0]], "distances": [[0, 5000], [5000, 0]]},
            )
        return httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [
                    {
                        "distance": 5000.0,
                        "duration": 600.0,
                        "geometry": {"type": "LineString", "coordinates": [[77.0, 12.0], [77.1, 12.1]]},
                    }
                ],
            },
        )

    transport = httpx.MockTransport(respond)
    opts: dict[str, object] = {"avoid_tolls": True, "avoid_highways": True}
    await get_transit_matrix([(12.0, 77.0), (12.1, 77.1)], route_options=opts, transport=transport)
    await get_route_geometry([(12.0, 77.0), (12.1, 77.1)], route_options=opts, transport=transport)

    assert len(seen_urls) == 2
    assert all("exclude=toll,motorway" in url for url in seen_urls)


@pytest.mark.asyncio
async def test_osrmroute_uses_bearer_auth_api_prefix_and_walking_profile(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.optimizer.routing as routing

    secret_key = "osrm-secret-xyz"
    seen_requests: list[tuple[str, str]] = []

    def respond(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == f"Bearer {secret_key}"
        seen_requests.append((str(request.url), request.url.path))
        if "/table/v1/" in request.url.path:
            return httpx.Response(
                200,
                json={"code": "Ok", "durations": [[0, 300], [300, 0]], "distances": [[0, 2500], [2500, 0]]},
            )
        return httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [
                    {
                        "distance": 2500.0,
                        "duration": 300.0,
                        "geometry": {"type": "LineString", "coordinates": [[77.0, 12.0], [77.1, 12.1]]},
                    }
                ],
            },
        )

    transport = httpx.MockTransport(respond)

    # Case 1: OSRM_API_KEY set with default OSRM_BASE_URL -> switches automatically to osrmroute.com/api/v1/osrm
    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(_env_file=None, ROUTING_PROVIDER="osrm", OSRM_API_KEY=secret_key),
    )
    await get_transit_matrix(
        [(12.0, 77.0), (12.1, 77.1)],
        route_options={"avoid_tolls": True},
        transport=transport,
    )
    geom = await get_route_geometry(
        [(12.0, 77.0), (12.1, 77.1)],
        route_options={"avoid_tolls": True},
        transport=transport,
    )
    assert geom["properties"]["routing_basis"] == "osrmroute"
    assert seen_requests[0][0].startswith("https://osrmroute.com/api/v1/osrm/table/v1/driving/")
    assert "exclude=toll" in seen_requests[0][0]
    assert seen_requests[1][0].startswith("https://osrmroute.com/api/v1/osrm/route/v1/driving/")

    # Case 2: Bare https://osrmroute.com normalizes to /api/v1/osrm and maps walk -> walking
    seen_requests.clear()
    monkeypatch.setattr(
        routing,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            ROUTING_PROVIDER="osrm",
            OSRM_API_KEY=secret_key,
            OSRM_BASE_URL="https://osrmroute.com",
        ),
    )
    await get_route_geometry(
        [(12.0, 77.0), (12.1, 77.1)],
        route_options={"mode": "walk"},
        transport=transport,
    )
    assert seen_requests[0][1].startswith("/api/v1/osrm/route/v1/walking/")

    # Case 3: Secret is redacted if request raises network error
    def fail_transport(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"Connection failed using {secret_key}", request=request)

    with pytest.raises(RuntimeError) as exc_info:
        await get_transit_matrix([(12.0, 77.0), (12.1, 77.1)], transport=httpx.MockTransport(fail_transport))
    assert secret_key not in str(exc_info.value)


@pytest.mark.asyncio
async def test_image_extraction_keeps_private_bytes_for_analysis_only() -> None:
    image = Image.new("RGB", (16, 16), color="white")
    image_buffer = io.BytesIO()
    image.save(image_buffer, format="PNG")
    raw_image = image_buffer.getvalue()

    result = await MediaExtractorService().extract_media(raw_image, "sample.png")

    assert result.status == MediaExtractionStatus.SUCCESS
    assert result.selected_frames[0].image_bytes == raw_image
    assert "image_bytes" not in result.model_dump()["selected_frames"][0]


@pytest.mark.asyncio
async def test_location_graph_does_not_invent_places_without_geocoder(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.graph as graph_module

    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="none"),
    )
    result = await LocationGraphBuilder().build_graph(MediaAnalyzed(job_id="job-1"))
    assert result.candidates == []
    assert result.verified_locations == []


def test_production_settings_require_real_provider_configuration() -> None:
    with pytest.raises(ValueError, match="Production provider configuration is incomplete"):
        Settings(_env_file=None, ENVIRONMENT="production")

    with pytest.raises(ValueError, match="OSRM_API_KEY"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ROUTING_PROVIDER="osrm",
            OSRM_BASE_URL="https://osrmroute.com",
            MEDIA_ALLOWED_HOSTS=["cdn.example"],
            MEDIA_ANALYSIS_PROVIDER="aws",
            AWS_MEDIA_BUCKET="media-bucket",
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA support@example.com",
        )

    osrm_configured = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        ROUTING_PROVIDER="osrm",
        OSRM_API_KEY="osrm-prod-key",
        MEDIA_ALLOWED_HOSTS=["cdn.example"],
        MEDIA_ANALYSIS_PROVIDER="aws",
        AWS_MEDIA_BUCKET="media-bucket",
        MEDIA_GEOCODER_PROVIDER="nominatim",
        NOMINATIM_USER_AGENT="SWENA support@example.com",
    )
    assert osrm_configured.ENVIRONMENT == "production"

    configured = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        ROUTING_PROVIDER="google",
        GOOGLE_MAPS_API_KEY="configured",
        MEDIA_ALLOWED_HOSTS=["cdn.example"],
        MEDIA_ANALYSIS_PROVIDER="aws",
        AWS_MEDIA_BUCKET="media-bucket",
        MEDIA_GEOCODER_PROVIDER="nominatim",
        NOMINATIM_USER_AGENT="SWENA support@example.com",
    )
    assert configured.ENVIRONMENT == "production"


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://www.youtube.com/watch?v=TnmvNUG76Bc", "TnmvNUG76Bc"),
        ("https://youtu.be/TnmvNUG76Bc", "TnmvNUG76Bc"),
        ("https://youtube.com/shorts/TnmvNUG76Bc", "TnmvNUG76Bc"),
        ("https://youtube.com.evil.example/watch?v=TnmvNUG76Bc", None),
    ],
)
def test_youtube_video_id_accepts_only_supported_youtube_hosts(
    url: str,
    expected: str | None,
) -> None:
    assert youtube_video_id(url) == expected


@pytest.mark.asyncio
async def test_youtube_captions_become_timestamped_observations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.youtube as youtube

    class FakeTranscript:
        language_code = "en"

        def fetch(self) -> list[Any]:
            return [
                SimpleNamespace(text="Visit Mysuru", start=1.5, duration=2.0),
                SimpleNamespace(text="and Coorg", start=3.5, duration=1.0),
            ]

    class FakeApi:
        def list(self, video_id: str) -> list[FakeTranscript]:
            assert video_id == "TnmvNUG76Bc"
            return [FakeTranscript()]

    monkeypatch.setattr(youtube, "YouTubeTranscriptApi", FakeApi)

    observation = await fetch_youtube_captions("https://www.youtube.com/watch?v=TnmvNUG76Bc")

    assert observation.full_transcript == "Visit Mysuru and Coorg"
    assert observation.primary_language == "en"
    assert [segment.start_time for segment in observation.segments] == [1.5, 3.5]
    assert all(segment.confidence == 0.75 for segment in observation.segments)


@pytest.mark.asyncio
async def test_youtube_captions_fail_clearly_when_none_are_public(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.youtube as youtube

    class FakeApi:
        def list(self, _: str) -> list[Any]:
            return []

    monkeypatch.setattr(youtube, "YouTubeTranscriptApi", FakeApi)

    with pytest.raises(ValueError, match="no publicly accessible captions"):
        await fetch_youtube_captions("https://youtu.be/TnmvNUG76Bc")


@pytest.mark.asyncio
async def test_youtube_media_workflow_uses_captions_without_downloading_video(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import workflows.media_locations.nodes as media_nodes

    observation = AsrObservation(
        job_id="youtube-captions-test",
        full_transcript="Visit Mysuru",
        segments=[
            AsrSegment(
                start_time=0,
                end_time=1,
                transcript="Visit Mysuru",
                confidence=0.75,
                language="en",
            )
        ],
        primary_language="en",
        overall_confidence=0.75,
    )
    analyzed = MediaAnalyzed(job_id="youtube-captions-test", full_transcript="Visit Mysuru")

    async def get_captions(_: str) -> AsrObservation:
        return observation

    async def get_oembed(_: str) -> dict[str, str]:
        return {
            "video_id": "TnmvNUG76Bc",
            "title": "Mysuru Weekend",
            "author_name": "Traveler",
            "source_provider": "youtube_oembed",
        }

    async def reject_download(_: str) -> tuple[bytes, str]:
        raise AssertionError("YouTube video must not be downloaded")

    class FakeAnalyzer:
        async def analyze_media(self, **kwargs: Any) -> MediaAnalyzed:
            assert kwargs["frames"] == []
            assert kwargs["caption_observation"] == observation
            return analyzed

        async def build_location_graph(self, _: MediaAnalyzed) -> Any:
            from contracts.media import MediaLocationGraph

            return MediaLocationGraph(
                job_id="youtube-captions-test",
                analysis_job_id="youtube-captions-test",
            )

    monkeypatch.setattr(media_nodes, "fetch_youtube_captions", get_captions)
    monkeypatch.setattr(media_nodes, "fetch_youtube_oembed", get_oembed)
    monkeypatch.setattr(media_nodes, "download_direct_media", reject_download)
    monkeypatch.setattr(media_nodes, "MediaAnalyzerService", FakeAnalyzer)

    result = await media_nodes.process_media_node(
        {
            "url": "https://www.youtube.com/watch?v=TnmvNUG76Bc",
            "extraction_result": None,
            "caption_observation": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    assert result["analyzed"] == analyzed
    assert result["verified_places"] == []


@pytest.mark.asyncio
async def test_media_analyzer_uses_caption_observation_without_video_frames(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.service as analyzer_module

    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    observation = AsrObservation(
        job_id="youtube-captions-test",
        full_transcript="Visit Mysuru",
        segments=[
            AsrSegment(
                start_time=0,
                end_time=1,
                transcript="Visit Mysuru",
                confidence=0.75,
                language="en",
            )
        ],
        primary_language="en",
        overall_confidence=0.75,
    )

    analyzed = await MediaAnalyzerService().analyze_media(
        frames=[],
        caption_observation=observation,
    )

    assert analyzed.full_transcript == "Visit Mysuru"
    assert analyzed.models_used["asr"] == "youtube-captions"


@pytest.mark.asyncio
async def test_location_graph_requires_two_media_modalities_to_verify(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.graph as graph_module

    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="nominatim"),
    )

    class FakeGeocoder:
        async def search(self, query: str) -> list[dict[str, Any]]:
            return [
                {
                    "name": "Abbey Falls",
                    "display_name": "Abbey Falls, Karnataka, India",
                    "lat": "12.4542",
                    "lon": "75.7196",
                    "osm_type": "way",
                    "osm_id": 123,
                    "address": {"state": "Karnataka"},
                }
            ]

    analyzed = MediaAnalyzed(
        job_id="job-2",
        fused_clues=FusedMediaClues(
            clues=[
                MediaClue(clue_type="text_ocr", text_content="Abbey Falls", confidence=0.9),
                MediaClue(clue_type="text_asr", text_content="Abbey Falls", confidence=0.9),
            ]
        ),
    )
    graph = await LocationGraphBuilder(FakeGeocoder()).build_graph(analyzed)
    assert len(graph.candidates) == 1
    assert len(graph.verified_locations) == 1
    assert graph.verified_locations[0].confidence >= 0.8


def test_aws_textract_adapter_parses_line_and_word_confidence() -> None:
    class FakeTextract:
        def detect_document_text(self, **_: Any) -> dict[str, Any]:
            return {
                "Blocks": [
                    {"BlockType": "LINE", "Text": "Mysuru Palace"},
                    {
                        "BlockType": "WORD",
                        "Text": "Mysuru",
                        "Confidence": 90,
                        "Geometry": {
                            "BoundingBox": {
                                "Top": 0.1,
                                "Left": 0.2,
                                "Height": 0.3,
                                "Width": 0.4,
                            }
                        },
                    },
                ]
            }

    analyzer = AwsMediaAnalyzer(
        textract_client=FakeTextract(),
        transcribe_client=object(),
        s3_client=object(),
    )
    image = Image.new("RGB", (10, 10))
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=1.0,
        width=10,
        height=10,
        image_hash="0",
        blur_score=100,
        brightness=100,
        image_bytes=b"test-image",
    )
    result = analyzer.extract_text(image, frame)
    assert result.detected_texts == ["Mysuru Palace"]
    assert result.words[0].confidence == pytest.approx(0.9)
    assert result.words[0].bounding_box == pytest.approx([0.1, 0.2, 0.4, 0.6])


@pytest.mark.asyncio
async def test_aws_transcribe_uploads_and_parses_audio(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.aws as aws_module

    monkeypatch.setattr(
        aws_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            AWS_MEDIA_BUCKET="media-bucket",
            MEDIA_TRANSCRIBE_TIMEOUT_SECONDS=10,
            MEDIA_TRANSCRIBE_POLL_INTERVAL_SECONDS=0.1,
        ),
    )

    class FakeS3:
        async_calls: list[dict[str, Any]]
        delete_calls: list[dict[str, Any]]

        def __init__(self) -> None:
            self.async_calls = []
            self.delete_calls = []

        def put_object(self, **kwargs: Any) -> None:
            self.async_calls.append(kwargs)

        def delete_object(self, **kwargs: Any) -> None:
            self.delete_calls.append(kwargs)

        def get_object(self, **_: Any) -> dict[str, Any]:
            transcript = {
                "results": {
                    "transcripts": [{"transcript": "Mysuru"}],
                    "items": [
                        {
                            "type": "pronunciation",
                            "start_time": "0.1",
                            "end_time": "0.8",
                            "alternatives": [{"content": "Mysuru", "confidence": "0.95"}],
                        }
                    ],
                }
            }
            return {"Body": io.BytesIO(json.dumps(transcript).encode())}

    class FakeTranscribe:
        def start_transcription_job(self, **_: Any) -> None:
            return None

        def get_transcription_job(self, **_: Any) -> dict[str, Any]:
            return {"TranscriptionJob": {"TranscriptionJobStatus": "COMPLETED"}}

    s3 = FakeS3()
    analyzer = AwsMediaAnalyzer(
        textract_client=object(),
        transcribe_client=FakeTranscribe(),
        s3_client=s3,
    )
    observation = await analyzer.transcribe_audio(
        b"RIFF-audio",
        job_id="job-3",
    )
    assert observation.full_transcript == "Mysuru"
    assert observation.segments[0].confidence == pytest.approx(0.95)
    assert len(s3.async_calls) == 1
    assert len(s3.delete_calls) == 2
    assert all(call["Bucket"] == "media-bucket" for call in s3.delete_calls)
    assert {call["Key"].split("/")[-1] for call in s3.delete_calls} == {
        "input.wav",
        "transcript.json",
    }


@pytest.mark.asyncio
async def test_aws_transcribe_failure_cleans_up_temporary_objects(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.aws as aws_module

    monkeypatch.setattr(
        aws_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            AWS_MEDIA_BUCKET="media-bucket",
            MEDIA_TRANSCRIBE_TIMEOUT_SECONDS=10,
            MEDIA_TRANSCRIBE_POLL_INTERVAL_SECONDS=0.1,
        ),
    )

    class FakeS3:
        delete_calls: list[str]

        def __init__(self) -> None:
            self.delete_calls = []

        def put_object(self, **_: Any) -> None:
            return None

        def delete_object(self, **kwargs: Any) -> None:
            self.delete_calls.append(kwargs["Key"])

    class FailedTranscribe:
        def start_transcription_job(self, **_: Any) -> None:
            return None

        def get_transcription_job(self, **_: Any) -> dict[str, Any]:
            return {
                "TranscriptionJob": {
                    "TranscriptionJobStatus": "FAILED",
                    "FailureReason": "unsupported language",
                }
            }

    s3 = FakeS3()
    analyzer = AwsMediaAnalyzer(
        textract_client=object(),
        transcribe_client=FailedTranscribe(),
        s3_client=s3,
    )
    with pytest.raises(RuntimeError, match="unsupported language"):
        await analyzer.transcribe_audio(b"RIFF-audio", job_id="job-failed")
    assert len(s3.delete_calls) == 2


@pytest.mark.asyncio
async def test_aws_transcribe_timeout_cleans_up_temporary_objects(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.aws as aws_module

    monkeypatch.setattr(
        aws_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            AWS_MEDIA_BUCKET="media-bucket",
            MEDIA_TRANSCRIBE_TIMEOUT_SECONDS=10,
            MEDIA_TRANSCRIBE_POLL_INTERVAL_SECONDS=0.1,
        ),
    )

    class FakeS3:
        delete_calls: list[str]

        def __init__(self) -> None:
            self.delete_calls = []

        def put_object(self, **_: Any) -> None:
            return None

        def delete_object(self, **kwargs: Any) -> None:
            self.delete_calls.append(kwargs["Key"])

    class PendingTranscribe:
        def start_transcription_job(self, **_: Any) -> None:
            return None

        def get_transcription_job(self, **_: Any) -> dict[str, Any]:
            return {"TranscriptionJob": {"TranscriptionJobStatus": "IN_PROGRESS"}}

    settings = Settings(
        _env_file=None,
        AWS_MEDIA_BUCKET="media-bucket",
        MEDIA_TRANSCRIBE_TIMEOUT_SECONDS=10,
        MEDIA_TRANSCRIBE_POLL_INTERVAL_SECONDS=0.1,
    )
    monkeypatch.setattr(aws_module, "get_settings", lambda: settings)
    clock = iter((0.0, 11.0))
    monkeypatch.setattr(
        aws_module,
        "time",
        SimpleNamespace(monotonic=lambda: next(clock)),
    )
    s3 = FakeS3()
    analyzer = AwsMediaAnalyzer(
        textract_client=object(),
        transcribe_client=PendingTranscribe(),
        s3_client=s3,
    )
    with pytest.raises(TimeoutError):
        await analyzer.transcribe_audio(b"RIFF-audio", job_id="job-timeout")
    assert len(s3.delete_calls) == 2


def test_media_settings_parsing_defaults_and_production_aws_enforcement(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from pydantic import ValidationError

    monkeypatch.delenv("MEDIA_ANALYSIS_PROVIDER", raising=False)
    monkeypatch.delenv("NOMINATIM_COUNTRY_CODES", raising=False)
    default_settings = Settings(_env_file=None)
    assert default_settings.MEDIA_ANALYSIS_PROVIDER == "mock"
    assert default_settings.MEDIA_ALLOWED_HOSTS == []
    assert default_settings.NOMINATIM_COUNTRY_CODES == "in"

    for provider in ("mock", "free", "aws"):
        parsed = Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER=provider)  # type: ignore[arg-type]
        assert parsed.MEDIA_ANALYSIS_PROVIDER == provider

    with pytest.raises(ValidationError):
        Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="invalid-provider")  # type: ignore[arg-type]

    assert Settings(_env_file=None, NOMINATIM_COUNTRY_CODES=" IN , NP ").NOMINATIM_COUNTRY_CODES == "in,np"
    assert Settings(_env_file=None, NOMINATIM_COUNTRY_CODES="").NOMINATIM_COUNTRY_CODES == ""
    assert Settings(_env_file=None, NOMINATIM_COUNTRY_CODES="   ").NOMINATIM_COUNTRY_CODES == ""
    assert Settings(_env_file=None, NOMINATIM_COUNTRY_CODES=None).NOMINATIM_COUNTRY_CODES == ""  # type: ignore[arg-type]

    with pytest.raises(ValueError, match="MEDIA_ANALYSIS_PROVIDER=aws"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            ROUTING_PROVIDER="osrm",
            OSRM_API_KEY="osrm-prod-key",
            MEDIA_ALLOWED_HOSTS=["cdn.example"],
            MEDIA_ANALYSIS_PROVIDER="free",
            AWS_MEDIA_BUCKET="media-bucket",
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA contact@example.com",
        )


@pytest.mark.asyncio
async def test_nominatim_geocoder_countrycodes_param_with_mock_http(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.geocoding as geocoding_module

    geocoding_module._RESULT_CACHE.clear()
    monkeypatch.setattr(geocoding_module, "_LAST_REQUEST_AT", 0.0)

    seen_params: list[dict[str, str]] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen_params.append(dict(request.url.params.items()))
        assert request.headers["user-agent"] == "SWENA-Test/0.1 (contact@example.com)"
        return httpx.Response(
            200,
            json=[
                {
                    "name": "Mysuru Palace",
                    "display_name": "Mysuru Palace, Mysuru, Karnataka, India",
                    "lat": "12.3051",
                    "lon": "76.6552",
                    "osm_type": "way",
                    "osm_id": 456,
                    "address": {"city": "Mysuru", "state": "Karnataka"},
                }
            ],
        )

    transport = httpx.MockTransport(respond)

    # Case 1: default / explicit "in" includes countrycodes=in
    monkeypatch.setattr(
        geocoding_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
            NOMINATIM_COUNTRY_CODES="in",
        ),
    )
    india_results = await geocoding_module.NominatimGeocoder(transport=transport).search("Mysuru Palace")
    assert len(india_results) == 1
    assert seen_params[0]["countrycodes"] == "in"

    # Case 2: empty NOMINATIM_COUNTRY_CODES omits countrycodes parameter completely
    monkeypatch.setattr(geocoding_module, "_LAST_REQUEST_AT", 0.0)
    monkeypatch.setattr(
        geocoding_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            MEDIA_GEOCODER_PROVIDER="nominatim",
            NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
            NOMINATIM_COUNTRY_CODES="",
        ),
    )
    world_results = await geocoding_module.NominatimGeocoder(transport=transport).search("Paris")
    assert len(world_results) == 1
    assert "countrycodes" not in seen_params[1]

    # Case 3: HTTPS & User-Agent checks remain enforced
    monkeypatch.setattr(
        geocoding_module,
        "get_settings",
        lambda: Settings(
            _env_file=None,
            NOMINATIM_BASE_URL="http://nominatim.openstreetmap.org",
            NOMINATIM_USER_AGENT="SWENA-Test/0.1 (contact@example.com)",
        ),
    )
    with pytest.raises(RuntimeError, match="HTTPS"):
        geocoding_module.NominatimGeocoder()

    monkeypatch.setattr(
        geocoding_module,
        "get_settings",
        lambda: Settings(_env_file=None, NOMINATIM_USER_AGENT=None),
    )
    with pytest.raises(RuntimeError, match="NOMINATIM_USER_AGENT"):
        geocoding_module.NominatimGeocoder()

    geocoding_module._RESULT_CACHE.clear()


@pytest.mark.asyncio
async def test_free_provider_runs_local_ocr_and_asr_without_mock_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import builtins

    import functions.media_analyzer.service as service_module
    from contracts.media import ExtractedAudio
    from functions.media_analyzer.local import LocalFreeMediaAnalyzer

    monkeypatch.setattr(
        service_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="free"),
    )

    ocr_calls = {"n": 0}
    asr_calls = {"n": 0}

    def fake_rapidocr(_img_array: Any) -> tuple[list[Any], float]:
        ocr_calls["n"] += 1
        return (
            [([[10, 20], [90, 20], [90, 40], [10, 40]], "Hampi मन्दिर", 0.94)],
            0.01,
        )

    class FakeWhisperModel:
        def transcribe(self, audio_path: str, language: str | None = None) -> tuple[list[Any], Any]:
            assert audio_path.endswith(".wav")
            assert language == "en"
            asr_calls["n"] += 1
            return (
                [SimpleNamespace(start=0.2, end=1.4, text="Visit Virupaksha Temple", avg_logprob=-0.1)],
                SimpleNamespace(language="en"),
            )

    local_analyzer = LocalFreeMediaAnalyzer(
        ocr_backend=fake_rapidocr,
        asr_backend=FakeWhisperModel(),
    )
    img = Image.new("RGB", (100, 100), color="white")
    img.info["ocr_text"] = "IGNORED MOCK METADATA"
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.5,
        width=100,
        height=100,
        image_hash="a" * 16,
        blur_score=100.0,
        brightness=120.0,
        is_blurry=False,
    )
    audio = ExtractedAudio(
        duration_seconds=2.0,
        channels=1,
        sample_rate=16000,
        audio_bytes=b"RIFF-wav-bytes",
    )

    analyzed = await MediaAnalyzerService(local_analyzer=local_analyzer).analyze_media(
        frames=[frame],
        audio=audio,
        frame_images={0: img},
        job_id="free-job-1",
    )

    assert ocr_calls["n"] == 1
    assert asr_calls["n"] == 1
    assert analyzed.models_used == {"ocr": "local-rapidocr", "asr": "local-faster-whisper"}
    assert analyzed.ocr_results[0].detected_texts == ["Hampi मन्दिर"]
    assert "IGNORED MOCK METADATA" not in analyzed.fused_clues.signage_texts
    assert analyzed.ocr_results[0].languages == ["en", "hi"]
    assert analyzed.ocr_results[0].words[0].bounding_box == pytest.approx([0.2, 0.1, 0.4, 0.9])
    assert analyzed.full_transcript == "Visit Virupaksha Temple"
    assert analyzed.primary_language == "en"

    # YouTube captions still succeed in free mode without touching OCR/ASR packages
    caption_obs = AsrObservation(
        job_id="yt-1",
        full_transcript="Explore Coorg",
        segments=[AsrSegment(start_time=0.0, end_time=1.0, transcript="Explore Coorg", confidence=0.75)],
        primary_language="en",
        overall_confidence=0.75,
    )
    yt_analyzed = await MediaAnalyzerService().analyze_media(
        frames=[],
        caption_observation=caption_obs,
        job_id="free-yt-1",
    )
    assert yt_analyzed.models_used["asr"] == "youtube-captions"
    assert yt_analyzed.full_transcript == "Explore Coorg"

    # Missing optional packages raise explicit errors instead of falling back to mock
    real_import = builtins.__import__

    def block_optional(name: str, *args: Any, **kwargs: Any) -> Any:
        if name in {"rapidocr_onnxruntime", "faster_whisper"}:
            raise ImportError(f"blocked {name}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", block_optional)
    missing_service = MediaAnalyzerService()
    with pytest.raises(RuntimeError, match="rapidocr-onnxruntime"):
        await missing_service.analyze_media(frames=[frame], frame_images={0: img})
    with pytest.raises(RuntimeError, match="faster-whisper"):
        await missing_service.analyze_media(frames=[], audio=audio)


@pytest.mark.asyncio
async def test_mock_provider_remains_deterministic_and_isolated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.service as service_module

    monkeypatch.setattr(
        service_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )

    img = Image.new("RGB", (40, 40), color="white")
    img.info["ocr_text"] = "Mysuru"
    frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=40,
        height=40,
        image_hash="b" * 16,
        blur_score=100.0,
        brightness=120.0,
        is_blurry=False,
    )
    analyzed = await MediaAnalyzerService().analyze_media(
        frames=[frame],
        frame_images={0: img},
        mock_transcript="Visit Mysuru",
        job_id="mock-job-1",
    )
    assert analyzed.models_used == {"ocr": "local-fixture", "asr": "local-fixture"}
    assert analyzed.ocr_results[0].detected_texts == ["Mysuru"]
    assert analyzed.full_transcript == "Visit Mysuru"
