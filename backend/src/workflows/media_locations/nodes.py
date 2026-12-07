"""Execution nodes for direct-media extraction, analysis, and verification."""

from __future__ import annotations

from typing import Any

from PIL import Image

from contracts.media import (
    AsrObservation,
    ExtractedFrame,
    LocationVerificationStatus,
    MediaExtractionRequest,
    MediaExtractionResult,
    MediaExtractionStatus,
    VerifiedPlace,
)
from functions.media_analyzer.service import MediaAnalyzerService
from functions.media_analyzer.youtube import (
    classify_recoverable_youtube_caption_error,
    download_youtube_thumbnail_frame,
    fetch_youtube_captions,
    fetch_youtube_media_content,
    fetch_youtube_oembed,
    youtube_video_id,
)
from functions.media_extractor.download import download_direct_media
from functions.media_extractor.service import MediaExtractorService
from functions.media_extractor.upload import MAX_UPLOAD_BYTES, consume_staged_upload

from .state import MediaLocationState


async def extract_media_node(state: MediaLocationState) -> dict[str, Any]:
    """Download an allowlisted media file and extract timestamped frames/audio."""
    media_bytes, filename = await download_direct_media(state["url"])
    result = await MediaExtractorService().extract_media(
        media_bytes,
        filename_hint=filename,
        request=MediaExtractionRequest(
            source_url=state["url"],
            max_size_bytes=50 * 1024 * 1024,
        ),
    )
    if result.status != MediaExtractionStatus.SUCCESS:
        raise RuntimeError(
            result.error_message or f"Media extraction failed: {result.status.value}"
        )
    return {"extraction_result": result, "attempt_count": state.get("attempt_count", 0) + 1}


async def analyze_media_node(
    state: MediaLocationState,
    *,
    transient_frames: list[ExtractedFrame] | None = None,
    transient_frame_images: dict[int, Image.Image] | None = None,
) -> dict[str, Any]:
    """Analyze the extracted image frames and audio without fabricating clues."""
    extraction = state.get("extraction_result")
    caption_observation = state.get("caption_observation")
    media_metadata = state.get("media_metadata")
    frames = list(transient_frames or (extraction.selected_frames if extraction else []))
    if extraction is None and caption_observation is None and not media_metadata and not frames:
        raise RuntimeError("Media extraction must succeed before analysis.")

    extra_kwargs: dict[str, Any] = {}
    if media_metadata:
        extra_kwargs["source_metadata"] = media_metadata
    if transient_frame_images:
        extra_kwargs["frame_images"] = transient_frame_images
    analyzed = await MediaAnalyzerService().analyze_media(
        frames=frames,
        audio=extraction.audio if extraction else None,
        audio_bytes=(extraction.audio.audio_bytes if extraction and extraction.audio else None),
        caption_observation=caption_observation,
        job_id=str(extraction.job_id) if extraction else None,
        **extra_kwargs,
    )
    return {"analyzed": analyzed}


async def verify_candidates_node(state: MediaLocationState) -> dict[str, Any]:
    """Resolve observed clues and return only independently corroborated places."""
    analyzed = state.get("analyzed")
    if analyzed is None:
        raise RuntimeError("Media analysis must complete before location verification.")
    graph = await MediaAnalyzerService().build_location_graph(analyzed)
    return {
        "location_graph": graph,
        "verified_places": [
            VerifiedPlace(
                primary_name=candidate.name,
                locality=candidate.locality or candidate.state or "India",
                latitude=candidate.latitude,
                longitude=candidate.longitude,
                confidence=candidate.confidence,
                verification_status=LocationVerificationStatus.VERIFIED,
                corroborating_evidence=candidate.matched_clues,
                candidates_reviewed=[candidate],
            )
            for candidate in graph.verified_locations
        ],
    }


async def process_media_node(state: MediaLocationState) -> dict[str, Any]:
    """Keep transient media bytes within one checkpointed graph node."""
    transient_frames: list[ExtractedFrame] = []
    transient_frame_images: dict[int, Image.Image] = {}
    caption_observation: AsrObservation | None = None
    media_metadata: dict[str, Any] | None = None
    extraction_result: MediaExtractionResult | None = None

    uploaded_media_id = state.get("uploaded_media_id")
    if uploaded_media_id:
        media_bytes, staged_filename = consume_staged_upload(str(uploaded_media_id))
        filename_hint = str(state.get("uploaded_filename") or staged_filename or "upload.mp4")
        result = await MediaExtractorService().extract_media(
            media_bytes,
            filename_hint=filename_hint,
            request=MediaExtractionRequest(
                source_url=state.get("url") or f"upload://{filename_hint}",
                max_size_bytes=MAX_UPLOAD_BYTES,
            ),
        )
        if result.status != MediaExtractionStatus.SUCCESS:
            raise RuntimeError(
                result.error_message or f"Media extraction failed: {result.status.value}"
            )
        media_metadata = {"source_provider": "direct_upload"}
        extraction_result = result
        attempt_count = state.get("attempt_count", 0) + 1
    elif youtube_video_id(state["url"]) is not None:
        caption_meta: dict[str, Any] = {}
        caption_exc: Exception | None = None
        caption_failure: tuple[str, str] | None = None
        try:
            yt_content = await fetch_youtube_media_content(
                state["url"],
                free_caption_fetcher=fetch_youtube_captions,
            )
            caption_observation = yt_content.observation
            caption_meta = dict(yt_content.metadata or {})
        except Exception as exc:
            classified = classify_recoverable_youtube_caption_error(exc)
            if classified is None:
                raise
            caption_exc = exc
            caption_failure = classified

        oembed_meta: dict[str, str] = {}
        oembed_error: str | None = None
        try:
            oembed_meta = await fetch_youtube_oembed(state["url"])
        except (ValueError, RuntimeError) as exc:
            oembed_error = str(exc).strip()[:240]

        if caption_observation is None and not caption_meta and not oembed_meta:
            if caption_exc is not None:
                raise caption_exc
            raise RuntimeError(
                oembed_error or "YouTube captions and oEmbed metadata are both unavailable."
            )

        merged_metadata: dict[str, Any] = dict(oembed_meta)
        for key, value in caption_meta.items():
            if value is not None and (not isinstance(value, str) or value.strip()):
                merged_metadata[key] = value

        if caption_failure is not None:
            merged_metadata["caption_status"] = caption_failure[0]
            merged_metadata["caption_error"] = caption_failure[1]
        elif caption_observation is not None:
            merged_metadata["caption_status"] = "ok"
        else:
            merged_metadata["caption_status"] = "no_captions"

        if oembed_error is not None:
            merged_metadata["oembed_status"] = "failed"
            merged_metadata["oembed_error"] = oembed_error
        elif oembed_meta:
            merged_metadata["oembed_status"] = "ok"

        thumb_url = merged_metadata.get("thumbnail_url")
        if isinstance(thumb_url, str) and thumb_url.strip():
            try:
                thumb_frame, thumb_img = await download_youtube_thumbnail_frame(thumb_url.strip())
                transient_frames = [thumb_frame]
                transient_frame_images = {thumb_frame.frame_index: thumb_img}
                merged_metadata["thumbnail_status"] = "analyzed"
            except (ValueError, RuntimeError) as exc:
                merged_metadata["thumbnail_status"] = "failed"
                merged_metadata["thumbnail_error"] = str(exc).strip()[:240]

        media_metadata = merged_metadata or None
        extraction_result = None
        attempt_count = state.get("attempt_count", 0) + 1
    else:
        extraction = await extract_media_node(state)
        extraction_result = extraction["extraction_result"]
        attempt_count = extraction["attempt_count"]

    next_state: MediaLocationState = {
        "url": state["url"],
        "extraction_result": extraction_result,
        "caption_observation": caption_observation,
        "media_metadata": media_metadata,
        "analyzed": None,
        "location_graph": None,
        "verified_places": [],
        "attempt_count": attempt_count,
    }
    analysis = await analyze_media_node(
        next_state,
        transient_frames=transient_frames or None,
        transient_frame_images=transient_frame_images or None,
    )
    next_state["analyzed"] = analysis["analyzed"]
    verification = await verify_candidates_node(next_state)
    next_state["location_graph"] = verification["location_graph"]
    next_state["verified_places"] = verification["verified_places"]
    return {
        "extraction_result": next_state["extraction_result"],
        "caption_observation": next_state["caption_observation"],
        "media_metadata": next_state["media_metadata"],
        "analyzed": next_state["analyzed"],
        "location_graph": next_state["location_graph"],
        "verified_places": next_state["verified_places"],
        "attempt_count": next_state["attempt_count"],
    }
