"""Public YouTube captions retrieval with optional credit-conscious TranscriptAPI fallback."""

from __future__ import annotations

import asyncio
import io
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
from PIL import Image, UnidentifiedImageError
from youtube_transcript_api import (
    IpBlocked,
    NoTranscriptFound,
    RequestBlocked,
    TranscriptsDisabled,
    VideoUnavailable,
    YouTubeTranscriptApi,
)

from config.config import get_settings
from contracts.media import AsrObservation, AsrSegment, ExtractedFrame
from functions.media_extractor.download import download_direct_media
from functions.media_extractor.frames import process_image_frame

logger = logging.getLogger(__name__)

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"}
YOUTUBE_OEMBED_URL = "https://www.youtube.com/oembed"
YOUTUBE_THUMBNAIL_HOSTS: frozenset[str] = frozenset({"i.ytimg.com"})
VIDEO_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{11}$")
MAX_CAPTION_CHARS = 50_000
MAX_CAPTION_SEGMENTS = 3_000
MAX_DESCRIPTION_CHARS = 8_000
MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024
MAX_THUMBNAIL_PIXELS = 25_000_000
_CACHE_TTL_SECONDS = 300.0
_CACHE_MAX_ENTRIES = 500
_RETRYABLE_STATUS_CODES = frozenset({408, 429, 503})
_MAX_TRANSCRIPT_API_RETRIES = 2


@dataclass(frozen=True)
class YouTubeMediaContent:
    """In-memory YouTube caption observation paired with plain JSON-safe metadata."""

    observation: AsrObservation | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


_YOUTUBE_CONTENT_CACHE: dict[str, tuple[float, YouTubeMediaContent]] = {}


def clear_youtube_content_cache() -> None:
    """Clear the per-process YouTube content cache (primarily for isolated tests)."""
    _YOUTUBE_CONTENT_CACHE.clear()


def _redact_secret(text: str, secret: str) -> str:
    if secret and secret in text:
        return text.replace(secret, "[REDACTED]")
    return text


def youtube_video_id(url: str) -> str | None:
    """Return a valid video ID for supported YouTube URLs, or None for other hosts."""
    parsed = urlsplit(url)
    if not parsed.hostname or parsed.hostname.lower().rstrip(".") not in YOUTUBE_HOSTS:
        return None
    if (
        parsed.scheme not in {"http", "https"}
        or parsed.username is not None
        or parsed.password is not None
        or parsed.port not in (None, 80, 443)
    ):
        raise ValueError("YouTube URL must be a public HTTP(S) URL without credentials.")

    host = parsed.hostname.lower().rstrip(".")
    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/", 1)[0]
    elif parsed.path == "/watch":
        video_id = parse_qs(parsed.query).get("v", [""])[0]
    else:
        path_parts = parsed.path.strip("/").split("/")
        video_id = (
            path_parts[1]
            if len(path_parts) == 2
            and path_parts[0]
            in {
                "embed",
                "live",
                "shorts",
            }
            else ""
        )

    if not VIDEO_ID_PATTERN.fullmatch(video_id):
        raise ValueError("Enter a valid YouTube video URL.")
    return video_id


async def fetch_youtube_captions(url: str) -> AsrObservation:
    """Fetch bounded public captions via youtube-transcript-api without downloading video."""
    video_id = youtube_video_id(url)
    if video_id is None:
        raise ValueError("A supported YouTube video URL is required.")

    api = YouTubeTranscriptApi()
    try:
        transcript_list = await asyncio.to_thread(api.list, video_id)
        transcripts = list(transcript_list)
        if not transcripts:
            raise ValueError("This YouTube video has no publicly accessible captions.")

        transcript = next(
            (item for item in transcripts if item.language_code.casefold().startswith("en")),
            transcripts[0],
        )
        fetched = await asyncio.to_thread(transcript.fetch)
    except (TranscriptsDisabled, NoTranscriptFound):
        raise ValueError("This YouTube video has no publicly accessible captions.") from None
    except (VideoUnavailable, RequestBlocked, IpBlocked):
        raise RuntimeError(
            "YouTube captions could not be accessed from this server. Try again later or enter destinations manually."
        ) from None

    segments: list[AsrSegment] = []
    collected_text: list[str] = []
    total_chars = 0
    for snippet in fetched:
        if len(segments) >= MAX_CAPTION_SEGMENTS or total_chars >= MAX_CAPTION_CHARS:
            break
        text = " ".join(snippet.text.split())
        if not text:
            continue
        remaining_chars = MAX_CAPTION_CHARS - total_chars
        text = text[:remaining_chars]
        start_time = max(0.0, float(snippet.start))
        duration = max(0.0, float(snippet.duration))
        segments.append(
            AsrSegment(
                start_time=start_time,
                end_time=start_time + duration,
                transcript=text,
                confidence=0.75,
                language=transcript.language_code,
            )
        )
        collected_text.append(text)
        total_chars += len(text)

    if not segments:
        raise ValueError("This YouTube video has no readable public captions.")

    return AsrObservation(
        job_id=f"youtube-captions-{uuid.uuid4()}",
        full_transcript=" ".join(collected_text),
        segments=segments,
        primary_language=transcript.language_code,
        overall_confidence=0.75,
    )


def _classify_free_caption_failure(exc: Exception) -> str | None:
    """Return 'no_captions' or 'blocked' for recognized free-path failures, else None."""
    if isinstance(exc, (TranscriptsDisabled, NoTranscriptFound)):
        return "no_captions"
    if isinstance(exc, (IpBlocked, RequestBlocked, VideoUnavailable)):
        return "blocked"
    msg = str(exc)
    if isinstance(exc, ValueError) and (
        msg.startswith("This YouTube video has no publicly accessible captions.")
        or msg.startswith("This YouTube video has no readable public captions.")
    ):
        return "no_captions"
    if isinstance(exc, RuntimeError) and msg.startswith(
        "YouTube captions could not be accessed from this server."
    ):
        return "blocked"
    return None


def classify_recoverable_youtube_caption_error(exc: Exception) -> tuple[str, str] | None:
    """Identify missing/blocked caption errors where oEmbed metadata can still proceed."""
    kind = _classify_free_caption_failure(exc)
    if kind == "no_captions":
        return ("no_captions", "This YouTube video has no publicly accessible captions.")
    if kind == "blocked":
        return ("captions_blocked", "YouTube captions could not be accessed from this server.")
    return None


async def fetch_youtube_oembed(
    url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, str]:
    """Fetch public YouTube oEmbed metadata using a validated video ID and fixed endpoint."""
    video_id = youtube_video_id(url)
    if video_id is None:
        raise ValueError("A supported YouTube video URL is required.")

    canonical_watch_url = f"https://www.youtube.com/watch?v={video_id}"
    settings = get_settings()
    timeout = httpx.Timeout(min(10.0, float(settings.MEDIA_DOWNLOAD_TIMEOUT_SECONDS)))

    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
            headers={
                "User-Agent": "SWENA-Travel-Agent/0.1",
                "Accept": "application/json",
            },
        ) as client:
            response = await client.get(
                YOUTUBE_OEMBED_URL,
                params={"url": canonical_watch_url, "format": "json"},
            )
    except httpx.RequestError as exc:
        raise RuntimeError(
            f"YouTube oEmbed request failed ({type(exc).__name__})."
        ) from None

    if response.is_redirect:
        raise RuntimeError("YouTube oEmbed redirected unexpectedly.")
    if response.status_code in {400, 401, 403, 404}:
        raise ValueError("YouTube oEmbed metadata is unavailable for this video.")
    if response.status_code >= 400:
        raise RuntimeError(f"YouTube oEmbed request failed with HTTP {response.status_code}.")

    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError("YouTube oEmbed returned malformed JSON.") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("YouTube oEmbed returned a malformed payload.")

    field_limits = {
        "title": 500,
        "author_name": 200,
        "author_url": 500,
        "thumbnail_url": 1000,
    }
    metadata: dict[str, str] = {
        "video_id": video_id,
        "source_provider": "youtube_oembed",
    }
    for key, limit in field_limits.items():
        if key not in payload or payload[key] is None:
            continue
        raw_val = payload[key]
        if not isinstance(raw_val, str):
            raise RuntimeError("YouTube oEmbed returned malformed metadata fields.")
        cleaned = " ".join(raw_val.split()) if key in {"title", "author_name"} else raw_val.strip()
        if cleaned:
            metadata[key] = cleaned[:limit]

    if "title" not in metadata and "thumbnail_url" not in metadata:
        raise RuntimeError("YouTube oEmbed returned no usable metadata.")
    return metadata


async def download_youtube_thumbnail_frame(
    thumbnail_url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[ExtractedFrame, Image.Image]:
    """Safely download and decode one YouTube thumbnail into a single ExtractedFrame."""
    image_bytes, _ = await download_direct_media(
        thumbnail_url,
        transport=transport,
        require_https=True,
        expected_hosts=YOUTUBE_THUMBNAIL_HOSTS,
        allowed_media_types=("image/",),
        max_bytes=MAX_THUMBNAIL_BYTES,
    )

    try:
        with Image.open(io.BytesIO(image_bytes)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(image_bytes)) as opened:
            width, height = opened.size
            if width <= 0 or height <= 0 or (width * height) > MAX_THUMBNAIL_PIXELS:
                raise ValueError("Thumbnail dimensions exceed the safe image limit.")
            opened.load()
            preserved_info = {
                k: v
                for k, v in opened.info.items()
                if isinstance(k, str) and isinstance(v, str)
            }
            rgb_img = opened.convert("RGB")
            rgb_img.info.update(preserved_info)
    except ValueError:
        raise
    except (UnidentifiedImageError, Exception) as exc:
        raise ValueError("Thumbnail response is not a valid image.") from exc

    frame = process_image_frame(
        rgb_img,
        timestamp_seconds=0.0,
        frame_index=0,
        blur_threshold=40.0,
        image_bytes=None,
        frame_source="thumbnail",
    )
    return frame, rgb_img


def _parse_retry_after_seconds(header_value: str | None) -> float:
    """Parse numeric or HTTP-date Retry-After header values into a bounded wait in seconds."""
    if not header_value:
        return 1.0
    cleaned = header_value.strip()
    if not cleaned:
        return 1.0
    try:
        return max(0.0, min(30.0, float(cleaned)))
    except ValueError:
        pass
    try:
        parsed_dt = parsedate_to_datetime(cleaned)
        if parsed_dt.tzinfo is None:
            parsed_dt = parsed_dt.replace(tzinfo=UTC)
        delta = (parsed_dt - datetime.now(UTC)).total_seconds()
        return max(0.0, min(30.0, delta))
    except (TypeError, ValueError):
        return 1.0


def _validated_transcript_api_base_url(raw_base: str) -> str:
    base = (raw_base or "").strip().rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme != "https" or not parsed.hostname:
        raise RuntimeError("TRANSCRIPT_API_BASE_URL must be a valid HTTPS URL.")
    return base


def _parse_json_object(response: httpx.Response, *, context: str) -> dict[str, Any]:
    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError(f"TranscriptAPI returned malformed {context} JSON.") from exc
    if not isinstance(payload, dict):
        raise RuntimeError(f"TranscriptAPI returned malformed {context} payload.")
    return payload


def _extract_error_code(response: httpx.Response) -> str | None:
    try:
        payload = response.json()
    except ValueError:
        return None
    if isinstance(payload, dict):
        code = payload.get("code")
        if isinstance(code, str) and code.strip():
            return code.strip()
    return None


def _raise_for_non_404_transcriptapi_status(status_code: int) -> None:
    if status_code == 401:
        raise RuntimeError("TranscriptAPI authentication failed; verify TRANSCRIPT_API_KEY.")
    if status_code == 402:
        raise RuntimeError(
            "TranscriptAPI credits are exhausted or no active paid plan is available."
        )
    if status_code == 422:
        raise ValueError("Enter a valid YouTube video URL.")
    if status_code >= 400:
        raise RuntimeError(f"TranscriptAPI request failed with HTTP {status_code}.")


def _raise_for_youtube_404_code(code: str | None) -> None:
    if code == "no_captions":
        raise ValueError("This YouTube video has no publicly accessible captions.")
    if code == "age_restricted":
        raise ValueError(
            "This YouTube video is age-restricted and its captions cannot be accessed."
        )
    if code == "live_not_started":
        raise ValueError("This YouTube live stream has not started yet.")
    raise ValueError("This YouTube video is unavailable.")


def _extract_basic_metadata(raw_meta: Any, *, video_id: str) -> dict[str, Any]:
    meta: dict[str, Any] = {"video_id": video_id}
    if not isinstance(raw_meta, dict):
        return meta
    for key in ("title", "author_name", "author_url", "thumbnail_url"):
        val = raw_meta.get(key)
        if isinstance(val, str) and val.strip():
            meta[key] = val.strip()
    return meta


async def _transcript_api_get(
    client: httpx.AsyncClient,
    *,
    base_url: str,
    path: str,
    params: dict[str, str],
    api_key: str,
    deadline: float,
    sleep_fn: Callable[[float], Awaitable[None]],
) -> httpx.Response:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "User-Agent": "SWENA-Travel-Agent/0.1",
        "Accept": "application/json",
    }
    url = f"{base_url}{path}"
    last_exc: Exception | None = None

    for attempt in range(_MAX_TRANSCRIPT_API_RETRIES + 1):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            response = await client.get(
                url,
                params=params,
                headers=headers,
                timeout=min(10.0, max(0.5, remaining)),
            )
        except httpx.RequestError as exc:
            safe_msg = _redact_secret(str(exc), api_key)
            last_exc = RuntimeError(f"TranscriptAPI request failed ({type(exc).__name__}): {safe_msg}")
            if attempt >= _MAX_TRANSCRIPT_API_RETRIES:
                raise last_exc from None
            delay = min(0.5 * (2**attempt), max(0.0, deadline - time.monotonic()))
            if delay > 0:
                await sleep_fn(delay)
            continue

        if response.status_code not in _RETRYABLE_STATUS_CODES:
            return response

        if attempt >= _MAX_TRANSCRIPT_API_RETRIES:
            return response

        if response.status_code == 429:
            delay = _parse_retry_after_seconds(response.headers.get("Retry-After"))
        else:
            delay = 0.5 * (2**attempt)

        remaining_after = deadline - time.monotonic()
        if remaining_after <= 0:
            return response
        bounded_delay = min(delay, remaining_after)
        if bounded_delay > 0:
            await sleep_fn(bounded_delay)

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("TranscriptAPI request timed out within the allowed retry budget.")


async def _fetch_transcriptapi_video_metadata(
    client: httpx.AsyncClient,
    *,
    base_url: str,
    video_id: str,
    api_key: str,
    deadline: float,
    sleep_fn: Callable[[float], Awaitable[None]],
) -> YouTubeMediaContent:
    response = await _transcript_api_get(
        client,
        base_url=base_url,
        path="/api/v2/youtube/video/metadata",
        params={"video_url": video_id},
        api_key=api_key,
        deadline=deadline,
        sleep_fn=sleep_fn,
    )
    if response.status_code == 404:
        _raise_for_youtube_404_code(_extract_error_code(response))
    if response.status_code >= 400:
        _raise_for_non_404_transcriptapi_status(response.status_code)

    payload = _parse_json_object(response, context="video metadata")
    metadata: dict[str, Any] = {
        "video_id": video_id,
        "source_provider": "transcriptapi_metadata",
    }
    title = payload.get("title")
    if isinstance(title, str) and title.strip():
        metadata["title"] = title.strip()[:500]
    description = payload.get("description")
    if isinstance(description, str) and description.strip():
        metadata["description"] = description.strip()[:MAX_DESCRIPTION_CHARS]

    channel = payload.get("channel")
    if isinstance(channel, dict) and isinstance(channel.get("name"), str) and channel["name"].strip():
        metadata["author_name"] = channel["name"].strip()
    elif isinstance(payload.get("author_name"), str) and payload["author_name"].strip():
        metadata["author_name"] = payload["author_name"].strip()

    thumbnails = payload.get("thumbnails")
    if isinstance(thumbnails, list) and thumbnails:
        first_thumb = thumbnails[-1]
        if isinstance(first_thumb, dict) and isinstance(first_thumb.get("url"), str):
            metadata["thumbnail_url"] = first_thumb["url"].strip()
    elif isinstance(payload.get("thumbnail_url"), str) and payload["thumbnail_url"].strip():
        metadata["thumbnail_url"] = payload["thumbnail_url"].strip()

    if "title" not in metadata and "description" not in metadata:
        raise RuntimeError("TranscriptAPI returned a malformed metadata response.")

    return YouTubeMediaContent(observation=None, metadata=metadata)


async def fetch_youtube_media_content(
    url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    sleep_fn: Callable[[float], Awaitable[None]] | None = None,
    free_caption_fetcher: Callable[[str], Awaitable[AsrObservation]] | None = None,
    use_cache: bool = True,
) -> YouTubeMediaContent:
    """Retrieve YouTube captions free-first, falling back to TranscriptAPI only on failure."""
    video_id = youtube_video_id(url)
    if video_id is None:
        raise ValueError("A supported YouTube video URL is required.")

    if use_cache:
        cached = _YOUTUBE_CONTENT_CACHE.get(video_id)
        if cached and cached[0] > time.monotonic():
            return cached[1]

    def _store_cache(result: YouTubeMediaContent) -> YouTubeMediaContent:
        if use_cache:
            if len(_YOUTUBE_CONTENT_CACHE) >= _CACHE_MAX_ENTRIES:
                now = time.monotonic()
                expired = [k for k, (exp, _) in _YOUTUBE_CONTENT_CACHE.items() if exp <= now]
                for key in expired:
                    _YOUTUBE_CONTENT_CACHE.pop(key, None)
                if len(_YOUTUBE_CONTENT_CACHE) >= _CACHE_MAX_ENTRIES:
                    _YOUTUBE_CONTENT_CACHE.pop(next(iter(_YOUTUBE_CONTENT_CACHE)))
            _YOUTUBE_CONTENT_CACHE[video_id] = (time.monotonic() + _CACHE_TTL_SECONDS, result)
        return result

    caption_fetcher = free_caption_fetcher or fetch_youtube_captions
    try:
        free_obs = await caption_fetcher(url)
        return _store_cache(
            YouTubeMediaContent(
                observation=free_obs,
                metadata={
                    "video_id": video_id,
                    "source_provider": "youtube_transcript_api",
                    "language": free_obs.primary_language,
                },
            )
        )
    except Exception as exc:
        failure_kind = _classify_free_caption_failure(exc)
        if failure_kind is None:
            raise
        free_exc = exc

    settings = get_settings()
    api_key = (settings.TRANSCRIPT_API_KEY or "").strip()
    if not api_key:
        raise free_exc

    base_url = _validated_transcript_api_base_url(settings.TRANSCRIPT_API_BASE_URL)
    sleeper = sleep_fn or asyncio.sleep
    deadline = time.monotonic() + float(settings.MEDIA_DOWNLOAD_TIMEOUT_SECONDS)

    async with httpx.AsyncClient(
        timeout=min(10.0, float(settings.MEDIA_DOWNLOAD_TIMEOUT_SECONDS)),
        trust_env=False,
        transport=transport,
    ) as client:
        # Step 1: Zero-credit /info preflight within TranscriptAPI fallback lane
        info_resp = await _transcript_api_get(
            client,
            base_url=base_url,
            path="/api/v2/youtube/info",
            params={"video_url": video_id},
            api_key=api_key,
            deadline=deadline,
            sleep_fn=sleeper,
        )
        preflight_meta: dict[str, Any] = {"video_id": video_id}
        if info_resp.status_code == 404:
            code = _extract_error_code(info_resp)
            if code == "no_captions":
                result = await _fetch_transcriptapi_video_metadata(
                    client,
                    base_url=base_url,
                    video_id=video_id,
                    api_key=api_key,
                    deadline=deadline,
                    sleep_fn=sleeper,
                )
                return _store_cache(result)
            _raise_for_youtube_404_code(code)
        elif info_resp.status_code >= 400:
            _raise_for_non_404_transcriptapi_status(info_resp.status_code)
        else:
            info_payload = _parse_json_object(info_resp, context="video info")
            preflight_meta = _extract_basic_metadata(
                info_payload.get("metadata"),
                video_id=video_id,
            )
            avail = info_payload.get("available_languages")
            if isinstance(avail, list) and len(avail) == 0:
                # Zero-credit signal that no caption tracks exist -> skip paid /transcript call
                result = await _fetch_transcriptapi_video_metadata(
                    client,
                    base_url=base_url,
                    video_id=video_id,
                    api_key=api_key,
                    deadline=deadline,
                    sleep_fn=sleeper,
                )
                for k, v in preflight_meta.items():
                    result.metadata.setdefault(k, v)
                return _store_cache(result)

        # Step 2: Paid (1 credit) transcript endpoint
        tr_resp = await _transcript_api_get(
            client,
            base_url=base_url,
            path="/api/v2/youtube/transcript",
            params={
                "video_url": video_id,
                "format": "json",
                "include_timestamp": "true",
                "send_metadata": "true",
            },
            api_key=api_key,
            deadline=deadline,
            sleep_fn=sleeper,
        )
        if tr_resp.status_code == 404:
            code = _extract_error_code(tr_resp)
            if code == "no_captions":
                result = await _fetch_transcriptapi_video_metadata(
                    client,
                    base_url=base_url,
                    video_id=video_id,
                    api_key=api_key,
                    deadline=deadline,
                    sleep_fn=sleeper,
                )
                for k, v in preflight_meta.items():
                    result.metadata.setdefault(k, v)
                return _store_cache(result)
            _raise_for_youtube_404_code(code)
        if tr_resp.status_code >= 400:
            _raise_for_non_404_transcriptapi_status(tr_resp.status_code)

        tr_payload = _parse_json_object(tr_resp, context="transcript")
        raw_segments = tr_payload.get("transcript")
        if not isinstance(raw_segments, list) or not raw_segments:
            raise RuntimeError("TranscriptAPI returned a malformed transcript response.")

        raw_lang = tr_payload.get("language")
        if not isinstance(raw_lang, str) or not raw_lang.strip():
            raise RuntimeError("TranscriptAPI returned a malformed transcript response.")
        language_code = raw_lang.strip()

        segments: list[AsrSegment] = []
        collected_text: list[str] = []
        total_chars = 0
        for item in raw_segments:
            if not isinstance(item, dict):
                raise RuntimeError("TranscriptAPI returned a malformed transcript response.")
            raw_text = item.get("text")
            if not isinstance(raw_text, str):
                raise RuntimeError("TranscriptAPI returned a malformed transcript response.")
            try:
                start_time = max(0.0, float(item["start"]))
                duration = max(0.0, float(item["duration"]))
            except (KeyError, TypeError, ValueError) as exc:
                raise RuntimeError(
                    "TranscriptAPI returned a malformed transcript response."
                ) from exc

            if len(segments) >= MAX_CAPTION_SEGMENTS or total_chars >= MAX_CAPTION_CHARS:
                continue
            cleaned_text = " ".join(raw_text.split())
            if not cleaned_text:
                continue
            cleaned_text = cleaned_text[: MAX_CAPTION_CHARS - total_chars]
            segments.append(
                AsrSegment(
                    start_time=start_time,
                    end_time=start_time + duration,
                    transcript=cleaned_text,
                    confidence=0.75,
                    language=language_code,
                )
            )
            collected_text.append(cleaned_text)
            total_chars += len(cleaned_text)

        if not segments:
            raise RuntimeError("TranscriptAPI returned a malformed transcript response.")

        observation = AsrObservation(
            job_id=f"transcriptapi-{uuid.uuid4()}",
            full_transcript=" ".join(collected_text),
            segments=segments,
            primary_language=language_code,
            overall_confidence=0.75,
        )
        merged_meta = dict(preflight_meta)
        merged_meta.update(
            _extract_basic_metadata(tr_payload.get("metadata"), video_id=video_id)
        )
        merged_meta["source_provider"] = "transcriptapi"
        merged_meta["language"] = language_code
        return _store_cache(YouTubeMediaContent(observation=observation, metadata=merged_meta))
