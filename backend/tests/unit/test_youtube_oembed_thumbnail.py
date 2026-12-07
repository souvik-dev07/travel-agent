"""Offline tests for Phase 9A YouTube oEmbed metadata and single-thumbnail OCR ingestion."""

from __future__ import annotations

import io
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from PIL import Image, ImageDraw, PngImagePlugin
from youtube_transcript_api import IpBlocked, NoTranscriptFound

import functions.api.service as api_service
import functions.media_analyzer.graph as graph_module
import functions.media_analyzer.service as analyzer_module
import functions.media_analyzer.youtube as yt_module
import functions.media_extractor.download as downloader_module
import workflows.media_locations.nodes as media_nodes
from config.config import Settings
from contracts.media import (
    AsrObservation,
    AsrSegment,
    ExtractedFrame,
)
from functions.api.routes.jobs import _extract_trip_plan, _safe_failure_message
from functions.media_analyzer.entity_extractor import PlaceEntityExtractor
from functions.media_analyzer.graph import LocationGraphBuilder
from functions.media_analyzer.local import LocalFreeMediaAnalyzer
from functions.media_analyzer.service import MediaAnalyzerService
from functions.media_analyzer.youtube import (
    MAX_THUMBNAIL_BYTES,
    YouTubeMediaContent,
    clear_youtube_content_cache,
    download_youtube_thumbnail_frame,
    fetch_youtube_captions,
    fetch_youtube_media_content,
    fetch_youtube_oembed,
)

SAMPLE_VIDEO_ID = "dQw4w9WgXcQ"
SAMPLE_URL = f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}"


def _make_sharp_png_bytes(*, ocr_text: str | None = None) -> bytes:
    img = Image.new("RGB", (96, 96), color="white")
    draw = ImageDraw.Draw(img)
    for x in range(8, 88, 12):
        draw.rectangle([x, 12, x + 5, 84], fill="black")
    png_info = PngImagePlugin.PngInfo()
    if ocr_text:
        png_info.add_text("ocr_text", ocr_text)
    buf = io.BytesIO()
    img.save(buf, format="PNG", pnginfo=png_info)
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _reset_cache() -> None:
    clear_youtube_content_cache()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "input_url",
    [
        f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}",
        f"https://youtu.be/{SAMPLE_VIDEO_ID}?si=ignored123",
        f"https://www.youtube.com/shorts/{SAMPLE_VIDEO_ID}",
        f"https://m.youtube.com/embed/{SAMPLE_VIDEO_ID}",
    ],
)
async def test_oembed_parses_metadata_and_normalizes_youtube_urls(
    monkeypatch: pytest.MonkeyPatch,
    input_url: str,
) -> None:
    """Test 1a: Fixed oEmbed endpoint uses canonical video URL and extracts title/author/thumb."""
    monkeypatch.setattr(yt_module, "get_settings", lambda: Settings(_env_file=None))
    seen_requests: list[tuple[str, dict[str, str]]] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen_requests.append((str(request.url.copy_with(query=None)), dict(request.url.params.items())))
        return httpx.Response(
            200,
            json={
                "title": "Hampi   Ruins   Weekend",
                "author_name": "India Heritage Walks",
                "author_url": "https://www.youtube.com/@heritage",
                "thumbnail_url": f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hqdefault.jpg",
                "html": "<iframe src='ignored'></iframe>",
            },
        )

    meta = await fetch_youtube_oembed(input_url, transport=httpx.MockTransport(respond))
    assert seen_requests == [
        (
            "https://www.youtube.com/oembed",
            {"url": f"https://www.youtube.com/watch?v={SAMPLE_VIDEO_ID}", "format": "json"},
        )
    ]
    assert meta["video_id"] == SAMPLE_VIDEO_ID
    assert meta["title"] == "Hampi Ruins Weekend"
    assert meta["author_name"] == "India Heritage Walks"
    assert meta["thumbnail_url"] == f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hqdefault.jpg"
    assert meta["source_provider"] == "youtube_oembed"
    assert "html" not in meta


@pytest.mark.asyncio
async def test_oembed_rejects_invalid_urls_redirects_and_malformed_fields(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 1b: URL validation and malformed oEmbed responses fail explicitly without SSRF."""
    monkeypatch.setattr(yt_module, "get_settings", lambda: Settings(_env_file=None))

    with pytest.raises(ValueError, match="YouTube"):
        await fetch_youtube_oembed("https://example.com/watch?v=12345678901")
    with pytest.raises(ValueError, match="without credentials"):
        await fetch_youtube_oembed(f"https://user:pass@www.youtube.com/watch?v={SAMPLE_VIDEO_ID}")
    with pytest.raises(ValueError, match="valid YouTube"):
        await fetch_youtube_oembed("https://www.youtube.com/watch?v=short")

    # Malformed field type
    transport_bad_field = httpx.MockTransport(
        lambda _: httpx.Response(200, json={"title": ["not-a-string"], "author_name": "Ok"})
    )
    with pytest.raises(RuntimeError, match="malformed metadata fields"):
        await fetch_youtube_oembed(SAMPLE_URL, transport=transport_bad_field)

    # Empty usable fields
    transport_empty = httpx.MockTransport(lambda _: httpx.Response(200, json={"author_name": "OnlyAuthor"}))
    with pytest.raises(RuntimeError, match="no usable metadata"):
        await fetch_youtube_oembed(SAMPLE_URL, transport=transport_empty)

    # Redirect refused
    transport_redirect = httpx.MockTransport(
        lambda _: httpx.Response(302, headers={"location": "https://evil.example/oembed"})
    )
    with pytest.raises(RuntimeError, match="redirected"):
        await fetch_youtube_oembed(SAMPLE_URL, transport=transport_redirect)


@pytest.mark.asyncio
async def test_captions_succeed_preserves_existing_transcriptapi_and_free_behavior(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 2: Existing fetch_youtube_captions and TranscriptAPI free-first flow stay intact."""
    monkeypatch.setattr(
        yt_module,
        "get_settings",
        lambda: Settings(_env_file=None, TRANSCRIPT_API_KEY="transcript-secret"),
    )

    class FakeSnippet:
        text = "Exploring Mysuru Palace"
        start = 1.0
        duration = 3.0

    class FakeTranscript:
        language_code = "en"

        def fetch(self) -> list[Any]:
            return [FakeSnippet()]

    class FakeApi:
        def list(self, _: str) -> list[Any]:
            return [FakeTranscript()]

    monkeypatch.setattr(yt_module, "YouTubeTranscriptApi", FakeApi)
    direct_obs = await fetch_youtube_captions(SAMPLE_URL)
    assert direct_obs.full_transcript == "Exploring Mysuru Palace"

    def fail_if_called(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("TranscriptAPI must not be called when free captions succeed")

    content = await fetch_youtube_media_content(
        SAMPLE_URL,
        transport=httpx.MockTransport(fail_if_called),
        use_cache=False,
    )
    assert content.observation is not None
    assert content.metadata["source_provider"] == "youtube_transcript_api"


@pytest.mark.asyncio
async def test_captionless_youtube_proceeds_when_oembed_succeeds_and_surfaces_auth_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 3: Recoverable missing captions allow oEmbed continuation; auth/credit errors still raise."""
    monkeypatch.setattr(yt_module, "get_settings", lambda: Settings(_env_file=None))
    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="none"),
    )

    async def no_captions(_url: str, **_kwargs: Any) -> YouTubeMediaContent:
        raise NoTranscriptFound(SAMPLE_VIDEO_ID, ["en"], {})

    async def ok_oembed(_url: str) -> dict[str, str]:
        return {
            "video_id": SAMPLE_VIDEO_ID,
            "title": "Hidden Waterfall Trek near Gokarna",
            "author_name": "Konkan Explorer",
            "thumbnail_url": f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hqdefault.jpg",
            "source_provider": "youtube_oembed",
        }

    # Skip thumbnail here (host not allowlisted) to isolate captionless oEmbed flow
    async def no_thumb(_url: str) -> tuple[ExtractedFrame, Image.Image]:
        raise RuntimeError("MEDIA_ALLOWED_HOSTS must be configured before media downloads.")

    monkeypatch.setattr(media_nodes, "fetch_youtube_media_content", no_captions)
    monkeypatch.setattr(media_nodes, "fetch_youtube_oembed", ok_oembed)
    monkeypatch.setattr(media_nodes, "download_youtube_thumbnail_frame", no_thumb)

    out = await media_nodes.process_media_node(
        {
            "url": SAMPLE_URL,
            "extraction_result": None,
            "caption_observation": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    analyzed = out["analyzed"]
    assert analyzed is not None
    assert analyzed.full_transcript == ""
    assert analyzed.source_metadata["title"] == "Hidden Waterfall Trek near Gokarna"
    assert analyzed.source_metadata["author_name"] == "Konkan Explorer"
    assert analyzed.source_metadata["oembed_status"] == "ok"
    assert analyzed.source_metadata["caption_status"] == "no_captions"
    assert analyzed.source_metadata["thumbnail_status"] == "failed"

    # Unrelated TranscriptAPI 401/402 or TypeError must NOT be swallowed into empty transcript
    async def auth_error(_url: str, **_kwargs: Any) -> YouTubeMediaContent:
        raise RuntimeError("TranscriptAPI authentication failed; verify TRANSCRIPT_API_KEY.")

    monkeypatch.setattr(media_nodes, "fetch_youtube_media_content", auth_error)
    with pytest.raises(RuntimeError, match="authentication failed"):
        await media_nodes.process_media_node(
            {
                "url": SAMPLE_URL,
                "extraction_result": None,
                "caption_observation": None,
                "analyzed": None,
                "location_graph": None,
                "verified_places": [],
                "attempt_count": 0,
            }
        )


@pytest.mark.asyncio
async def test_both_captions_and_oembed_fail_raises_explicit_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 4: Total failure produces an explicit error (no success-shaped empty result)."""

    async def blocked(_url: str, **_kwargs: Any) -> YouTubeMediaContent:
        raise IpBlocked(SAMPLE_VIDEO_ID)

    async def fail_oembed(_url: str) -> dict[str, str]:
        raise RuntimeError("YouTube oEmbed request failed with HTTP 503.")

    monkeypatch.setattr(media_nodes, "fetch_youtube_media_content", blocked)
    monkeypatch.setattr(media_nodes, "fetch_youtube_oembed", fail_oembed)

    with pytest.raises(IpBlocked):
        await media_nodes.process_media_node(
            {
                "url": SAMPLE_URL,
                "extraction_result": None,
                "caption_observation": None,
                "analyzed": None,
                "location_graph": None,
                "verified_places": [],
                "attempt_count": 0,
            }
        )

    assert (
        _safe_failure_message(
            [
                SimpleNamespace(
                    event_type="EXECUTION_FAILED",
                    safe_payload={"reason": "YouTube oEmbed metadata is unavailable for this video."},
                )
            ]
        )
        == "YouTube oEmbed metadata is unavailable for this video."
    )


@pytest.mark.asyncio
async def test_valid_thumbnail_downloads_single_frame_and_runs_ocr(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 5: Single i.ytimg.com thumbnail reaches OCR as ExtractedFrame(frame_source='thumbnail')."""
    monkeypatch.setattr(
        downloader_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=["i.ytimg.com"]),
    )

    async def fake_public(_host: str) -> None:
        return None

    monkeypatch.setattr(downloader_module, "_resolve_public_host", fake_public)
    png_bytes = _make_sharp_png_bytes(ocr_text="CHIKMAGALUR")
    thumb_url = f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hqdefault.jpg"
    download_count = 0

    def respond(request: httpx.Request) -> httpx.Response:
        nonlocal download_count
        download_count += 1
        assert str(request.url) == thumb_url
        return httpx.Response(200, headers={"content-type": "image/png"}, content=png_bytes)

    frame, image = await download_youtube_thumbnail_frame(
        thumb_url,
        transport=httpx.MockTransport(respond),
    )
    assert download_count == 1
    assert frame.frame_source == "thumbnail"
    assert frame.frame_index == 0
    assert frame.timestamp_seconds == 0.0
    assert frame.image_bytes is None

    # Mock OCR path
    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    analyzed_mock = await MediaAnalyzerService().analyze_media(
        frames=[frame],
        frame_images={0: image},
        source_metadata={"title": "Coffee Hills Drive", "thumbnail_status": "analyzed"},
    )
    assert analyzed_mock.ocr_results[0].detected_texts == ["CHIKMAGALUR"]
    assert analyzed_mock.fused_clues.clues[0].clue_type == "thumbnail_ocr"
    assert analyzed_mock.fused_clues.clues[0].provenance == "thumbnail_ocr"
    assert analyzed_mock.fused_clues.clues[0].source_timestamp_seconds is None

    # Free local RapidOCR path (pixel-based, zero ocr_text metadata)
    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="free"),
    )
    free_local = LocalFreeMediaAnalyzer(
        ocr_backend=lambda _arr: ([([[0, 0], [50, 0], [50, 20], [0, 20]], "Mullayanagiri Peak", 0.91)], 0.01)
    )
    analyzed_free = await MediaAnalyzerService(local_analyzer=free_local).analyze_media(
        frames=[frame],
        frame_images={0: image},
        source_metadata={"title": "Karnataka Hills", "thumbnail_status": "analyzed"},
    )
    assert analyzed_free.ocr_results[0].detected_texts == ["Mullayanagiri Peak"]
    assert any(
        c.clue_type == "thumbnail_ocr" and c.text_content == "Mullayanagiri Peak"
        for c in analyzed_free.fused_clues.clues
    )


@pytest.mark.asyncio
async def test_thumbnail_security_and_validation_rejections(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 6: Reject non-HTTPS, wrong host, un-allowlisted, redirect, oversized, non-image, corrupt, and private DNS."""
    async def public_ok(_host: str) -> None:
        return None

    with monkeypatch.context() as m:
        # Allowlisted i.ytimg.com + another host cdn.example (wrong host must STILL fail!)
        m.setattr(
            downloader_module,
            "get_settings",
            lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=["i.ytimg.com", "cdn.example"]),
        )
        m.setattr(downloader_module, "_resolve_public_host", public_ok)

        with pytest.raises(ValueError, match="HTTPS"):
            await download_youtube_thumbnail_frame(f"http://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg")

        with pytest.raises(ValueError, match="expected provider host"):
            await download_youtube_thumbnail_frame("https://cdn.example/vi/thumb.jpg")

        with pytest.raises(ValueError, match="redirects"):
            await download_youtube_thumbnail_frame(
                f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(302, headers={"location": "https://other.example/img.jpg"})
                ),
            )

        with pytest.raises(ValueError, match="size limit"):
            await download_youtube_thumbnail_frame(
                f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(
                        200,
                        headers={
                            "content-type": "image/jpeg",
                            "content-length": str(MAX_THUMBNAIL_BYTES + 1),
                        },
                        content=b"small",
                    )
                ),
            )

        with pytest.raises(ValueError, match="size limit"):
            await download_youtube_thumbnail_frame(
                f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(
                        200,
                        headers={"content-type": "image/jpeg"},
                        content=b"x" * (MAX_THUMBNAIL_BYTES + 64),
                    )
                ),
            )

        with pytest.raises(ValueError, match="allowed media content type"):
            await download_youtube_thumbnail_frame(
                f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, headers={"content-type": "text/html"}, content=b"<html/>")
                ),
            )

        with pytest.raises(ValueError, match="not a valid image"):
            await download_youtube_thumbnail_frame(
                f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
                transport=httpx.MockTransport(
                    lambda _: httpx.Response(200, headers={"content-type": "image/jpeg"}, content=b"not-an-image")
                ),
            )

        # Empty MEDIA_ALLOWED_HOSTS fails closed even for i.ytimg.com
        m.setattr(
            downloader_module,
            "get_settings",
            lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=[]),
        )
        with pytest.raises(RuntimeError, match="MEDIA_ALLOWED_HOSTS"):
            await download_youtube_thumbnail_frame(f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg")

    # Real _resolve_public_host is active again here -> private DNS rejects before HTTP
    monkeypatch.setattr(
        downloader_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ALLOWED_HOSTS=["i.ytimg.com"]),
    )
    monkeypatch.setattr(
        downloader_module.socket,
        "getaddrinfo",
        lambda *_a, **_kw: [(2, 1, 6, "", ("169.254.169.254", 443))],
    )
    with pytest.raises(ValueError, match="non-public"):
        await download_youtube_thumbnail_frame(
            f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
            transport=httpx.MockTransport(
                lambda _: (_ for _ in ()).throw(AssertionError("HTTP call must not happen on private DNS"))
            ),
        )


@pytest.mark.asyncio
async def test_thumbnail_failure_retains_valid_captions_and_metadata(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 7: Failing thumbnail download never discards valid captions or title metadata."""
    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="none"),
    )

    obs = AsrObservation(
        job_id="cap-ok",
        full_transcript="We drove to Coorg in Karnataka",
        segments=[AsrSegment(start_time=0.0, end_time=3.0, transcript="We drove to Coorg in Karnataka")],
        primary_language="en",
        overall_confidence=0.75,
    )

    async def ok_captions(_url: str, **_kwargs: Any) -> YouTubeMediaContent:
        return YouTubeMediaContent(
            observation=obs,
            metadata={"video_id": SAMPLE_VIDEO_ID, "source_provider": "youtube_transcript_api"},
        )

    async def ok_oembed(_url: str) -> dict[str, str]:
        return {
            "video_id": SAMPLE_VIDEO_ID,
            "title": "Coorg Road Trip",
            "author_name": "RoadVlogs",
            "thumbnail_url": f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
            "source_provider": "youtube_oembed",
        }

    async def fail_thumb(_url: str) -> tuple[ExtractedFrame, Image.Image]:
        raise ValueError("Thumbnail response is not a valid image.")

    monkeypatch.setattr(media_nodes, "fetch_youtube_media_content", ok_captions)
    monkeypatch.setattr(media_nodes, "fetch_youtube_oembed", ok_oembed)
    monkeypatch.setattr(media_nodes, "download_youtube_thumbnail_frame", fail_thumb)

    out = await media_nodes.process_media_node(
        {
            "url": SAMPLE_URL,
            "extraction_result": None,
            "caption_observation": None,
            "analyzed": None,
            "location_graph": None,
            "verified_places": [],
            "attempt_count": 0,
        }
    )

    analyzed = out["analyzed"]
    assert analyzed.full_transcript == "We drove to Coorg in Karnataka"
    assert analyzed.source_metadata["title"] == "Coorg Road Trip"
    assert analyzed.source_metadata["thumbnail_status"] == "failed"
    assert "not a valid image" in analyzed.source_metadata["thumbnail_error"]


@pytest.mark.asyncio
async def test_checkpoint_and_job_state_remain_json_safe_without_image_bytes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 8: Checkpoint + _extract_trip_plan stay strictly JSON-safe with zero image bytes or secrets."""
    import workflows.media_locations.graph as media_graph_mod

    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="none"),
    )

    thumb_frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=96,
        height=96,
        image_hash="a" * 16,
        blur_score=120.0,
        brightness=180.0,
        frame_source="thumbnail",
    )
    img = Image.open(io.BytesIO(_make_sharp_png_bytes(ocr_text="LEH LADAKH")))
    img.load()

    async def no_captions(_url: str, **_kwargs: Any) -> YouTubeMediaContent:
        raise NoTranscriptFound(SAMPLE_VIDEO_ID, ["en"], {})

    async def ok_oembed(_url: str) -> dict[str, str]:
        return {
            "video_id": SAMPLE_VIDEO_ID,
            "title": "Leh Ladakh Motorcycle Guide",
            "author_name": "BikeIndia",
            "thumbnail_url": f"https://i.ytimg.com/vi/{SAMPLE_VIDEO_ID}/hq.jpg",
            "source_provider": "youtube_oembed",
        }

    async def ok_thumb(_url: str) -> tuple[ExtractedFrame, Image.Image]:
        return thumb_frame, img

    monkeypatch.setattr(media_nodes, "fetch_youtube_media_content", no_captions)
    monkeypatch.setattr(media_nodes, "fetch_youtube_oembed", ok_oembed)
    monkeypatch.setattr(media_nodes, "download_youtube_thumbnail_frame", ok_thumb)

    class WrappedRealMediaGraph:
        async def ainvoke(self, state: dict[str, Any]) -> dict[str, Any]:
            return await media_nodes.process_media_node(state)

    monkeypatch.setattr(media_graph_mod, "create_media_location_graph", WrappedRealMediaGraph)

    update = await api_service._run_media_product({"request": {"media_url": SAMPLE_URL}})
    strict_serde = JsonPlusSerializer(allowed_msgpack_modules=())
    reloaded = strict_serde.loads_typed(strict_serde.dumps_typed(update))

    media_out = reloaded["product_outputs"]["media"]
    assert media_out["extraction_result"] is None if "extraction_result" in media_out else True
    assert media_out["media_metadata"]["title"] == "Leh Ladakh Motorcycle Guide"
    assert media_out["analyzed"]["source_metadata"]["thumbnail_status"] == "analyzed"

    extracted = _extract_trip_plan(SimpleNamespace(values=reloaded))
    assert extracted is not None
    assert "image_bytes" not in repr(reloaded)
    assert "IHDR" not in repr(reloaded)
    assert "image_bytes" not in repr(extracted)


@pytest.mark.asyncio
async def test_title_and_thumbnail_ocr_contribute_provenance_without_bypassing_verification(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test 9: Title + thumbnail_ocr + captions keep distinct provenance and never mark YouTube places verified."""
    monkeypatch.setattr(
        analyzer_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )
    monkeypatch.setattr(
        graph_module,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_GEOCODER_PROVIDER="nominatim"),
    )

    thumb_frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=96,
        height=96,
        image_hash="b" * 16,
        blur_score=110.0,
        brightness=170.0,
        frame_source="thumbnail",
    )
    img = Image.open(io.BytesIO(_make_sharp_png_bytes(ocr_text="HAMPI")))
    img.load()

    async def mock_llm(_sys: str, user_prompt: str) -> tuple[str, str]:
        assert "thumbnail_ocr" in user_prompt
        return (
            '{"places": ['
            '{"query": "Hampi, Karnataka", "place_name": "Hampi", "source_field": "title", "evidence_quote": "Hampi Ruins", "confidence": 0.99},'
            '{"query": "Hampi, Karnataka", "place_name": "Hampi", "source_field": "thumbnail_ocr", "evidence_quote": "HAMPI", "confidence": 0.99},'
            '{"query": "Badami, Karnataka", "place_name": "Badami", "source_field": "thumbnail_ocr", "evidence_quote": "BADAMI", "confidence": 0.99}'
            "]}",
            "gemini:mock-free",
        )

    # Note: PlaceEntityExtractor grounds Badami strictly against source texts; include BADAMI on thumb OCR too
    img_both = Image.open(io.BytesIO(_make_sharp_png_bytes(ocr_text="HAMPI BADAMI")))
    img_both.load()

    analyzed = await MediaAnalyzerService(entity_extractor=PlaceEntityExtractor(complete_fn=mock_llm)).analyze_media(
        frames=[thumb_frame],
        frame_images={0: img_both},
        caption_observation=AsrObservation(
            job_id="cap-1",
            full_transcript="Walking around Hampi",
            segments=[AsrSegment(start_time=2.0, end_time=4.0, transcript="Walking around Hampi")],
        ),
        source_metadata={"title": "Hampi Ruins Heritage Guide", "thumbnail_status": "analyzed"},
    )

    assert analyzed.models_used["ocr"] == "local-fixture"

    class FakeGeocoder:
        async def search(self, query: str) -> list[dict[str, Any]]:
            if "hampi" in query:
                return [
                    {
                        "name": "Hampi",
                        "display_name": "Hampi, Vijayanagara, Karnataka, India",
                        "lat": "15.335",
                        "lon": "76.46",
                        "osm_type": "node",
                        "osm_id": 1001,
                        "address": {"village": "Hampi", "state": "Karnataka", "country": "India"},
                    }
                ]
            if "badami" in query:
                return [
                    {
                        "name": "Badami",
                        "display_name": "Badami, Bagalkote, Karnataka, India",
                        "lat": "15.915",
                        "lon": "75.676",
                        "osm_type": "node",
                        "osm_id": 1002,
                        "address": {"town": "Badami", "state": "Karnataka", "country": "India"},
                    }
                ]
            return []

    # Even with manual multi-signal PlaceEntityExtractor output covering both thumbnail_ocr and metadata/title,
    # YouTube clues must NEVER combine to mark a place verified!
    analyzed_multi = analyzed.model_copy(
        update={
            "source_metadata": {
                **analyzed.source_metadata,
                "extracted_places": [
                    {
                        "query": "Hampi, Karnataka",
                        "place_name": "Hampi",
                        "source_field": "title",
                        "evidence_quote": "Hampi Ruins Heritage Guide",
                        "confidence": 0.75,
                        "clue_type": "metadata",
                        "mention_order": 0,
                    },
                    {
                        "query": "Hampi, Karnataka",
                        "place_name": "Hampi",
                        "source_field": "thumbnail_ocr",
                        "evidence_quote": "HAMPI BADAMI",
                        "confidence": 0.75,
                        "clue_type": "thumbnail_ocr",
                        "mention_order": 1,
                    },
                    {
                        "query": "Hampi, Karnataka",
                        "place_name": "Hampi",
                        "source_field": "transcript",
                        "evidence_quote": "Walking around Hampi",
                        "confidence": 0.75,
                        "clue_type": "text_asr",
                        "mention_order": 2,
                    },
                ],
            }
        }
    )

    graph = await LocationGraphBuilder(FakeGeocoder()).build_graph(analyzed_multi)
    assert graph.verified_locations == []
    assert len(graph.ambiguous_locations) == 1
    candidate = graph.ambiguous_locations[0]
    assert candidate.confidence <= 0.75
    assert candidate.evidence["clue_provenance"] == ["caption", "thumbnail_ocr", "title"]
    assert candidate.evidence["verification_modalities"] == ["text_audio"]
