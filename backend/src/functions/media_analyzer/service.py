"""Media Analyzer service fusing OCR observations, ASR audio clues, and scene metadata.

Conforms to Phase 10:
- Evaluates OCR script languages (English, Hindi, Kannada, Tamil, etc.).
- Integrates asynchronous ASR speech-to-text transcripts.
- Fuses multi-modal observations into structured location clues (MediaClue).
- Returns a complete MediaAnalyzed contract for downstream Phase 11 processing.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from typing import Any

from PIL import Image

from config.config import get_settings
from contracts.media import (
    AsrObservation,
    ExtractedAudio,
    ExtractedFrame,
    FusedMediaClues,
    MediaAnalyzed,
    MediaClue,
    MediaLocationGraph,  # <-- FIXED: Added missing import
    OcrObservation,
    UncertaintyFlags,
)
from functions.media_analyzer.graph import (
    LocationGraphBuilder,  # <-- FIXED: Moved local import down
)
from functions.media_analyzer.ocr import OcrEngine, map_ocr_to_clues
from functions.media_analyzer.scene_filter import select_informative_keyframes
from functions.media_analyzer.transcription import AsrClient, map_asr_to_clues

logger = logging.getLogger(__name__)

# Heuristic patterns for common Indian geographical and landmark tokens
LANDMARK_PATTERNS = [
    re.compile(r"\b(?:temple|mandir|masjid|church|cathedral|gurudwara)\b", re.IGNORECASE),
    re.compile(r"\b(?:fort|palace|mahal|qila|haveli)\b", re.IGNORECASE),
    re.compile(r"\b(?:falls|waterfalls|lake|river|ghat|valley|peak|pass)\b", re.IGNORECASE),
    re.compile(r"\b(?:sanctuary|national park|tiger reserve|zoo|beach)\b", re.IGNORECASE),
]

GENERIC_LANDMARK_TYPES = frozenset(
    {
        "temple",
        "mandir",
        "masjid",
        "church",
        "cathedral",
        "gurudwara",
        "fort",
        "palace",
        "mahal",
        "qila",
        "haveli",
        "falls",
        "waterfalls",
        "lake",
        "river",
        "ghat",
        "valley",
        "peak",
        "pass",
        "sanctuary",
        "national park",
        "tiger reserve",
        "zoo",
        "beach",
        "hill",
        "hills",
        "monastery",
        "caves",
        "island",
    }
)

_PHRASE_NOISE_WORDS = frozenset(
    {
        "the",
        "a",
        "an",
        "this",
        "that",
        "these",
        "those",
        "my",
        "our",
        "your",
        "their",
        "his",
        "her",
        "to",
        "at",
        "in",
        "on",
        "of",
        "for",
        "from",
        "near",
        "by",
        "with",
        "and",
        "or",
        "then",
        "after",
        "before",
        "visit",
        "visiting",
        "visited",
        "explore",
        "exploring",
        "explored",
        "welcome",
        "reach",
        "reached",
        "go",
        "going",
        "went",
        "head",
        "headed",
        "heading",
        "walk",
        "walking",
        "drive",
        "drove",
        "see",
        "saw",
        "best",
        "top",
        "first",
        "last",
        "next",
        "popular",
        "famous",
        "beautiful",
        "stunning",
        "amazing",
        "hidden",
        "local",
        "nearby",
        "nearest",
        "is",
        "are",
        "was",
        "were",
    }
)

_SUFFIX_LANDMARK_RE = re.compile(
    r"\b([A-Za-z][a-zA-Z]{2,}(?:\s+[A-Za-z][a-zA-Z]{2,}){0,2})\s+"
    r"(beach|fort|palace|mahal|qila|temple|mandir|waterfalls|falls|lake|ghat|valley|pass|peak|hills?|monastery|caves|island|national\s+park|sanctuary)\b",
    re.IGNORECASE,
)
_PREFIX_LANDMARK_RE = re.compile(
    r"\b(fort|lake|mount|cape)\s+([A-Za-z][a-zA-Z]{2,}(?:\s+[A-Za-z][a-zA-Z]{2,})?)\b",
    re.IGNORECASE,
)

INDIAN_GEOGRAPHIC_TOKENS = {
    "delhi",
    "new delhi",
    "agra",
    "jaipur",
    "jodhpur",
    "udaipur",
    "pushkar",
    "jaisalmer",
    "bengaluru",
    "bangalore",
    "mysuru",
    "mysore",
    "coorg",
    "madikeri",
    "wayanad",
    "ooty",
    "munnar",
    "kochi",
    "alleppey",
    "thekkady",
    "goa",
    "alibaug",
    "ratnagiri",
    "mumbai",
    "pune",
    "varanasi",
    "kashi",
    "prayagraj",
    "allahabad",
    "ayodhya",
    "lucknow",
    "rishikesh",
    "haridwar",
    "shimla",
    "manali",
    "kasol",
    "dharamshala",
    "srinagar",
    "gulmarg",
    "pahalgam",
    "leh",
    "ladakh",
    "kolkata",
    "darjeeling",
    "gangtok",
    "shillong",
    "guwahati",
    "puri",
    "hampi",
    "gokarna",
    "chennai",
    "madurai",
    "mahabalipuram",
    "pondicherry",
    "hyderabad",
}


def _normalize_match_text(value: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", value.casefold()).split())


def _find_first_mention_seconds(
    asr_obs: AsrObservation | None,
    *terms: str,
) -> float | None:
    if asr_obs is None or not asr_obs.segments:
        return None
    normalized_terms = [
        norm for term in terms if term and (norm := _normalize_match_text(term))
    ]
    if not normalized_terms:
        return None
    for segment in sorted(asr_obs.segments, key=lambda seg: float(seg.start_time)):
        seg_text = _normalize_match_text(segment.transcript or "")
        if not seg_text:
            continue
        if any(term in seg_text for term in normalized_terms):
            return round(float(segment.start_time), 1)
    return None


class MediaAnalyzerService:
    """Service that orchestrates OCR, ASR, and multimodal clue fusion."""

    def __init__(
        self,
        ocr_engine: Any | None = None,
        asr_client: Any | None = None,
        local_analyzer: Any | None = None,
        entity_extractor: Any | None = None,
    ) -> None:
        self._settings = get_settings()
        self._provider = self._settings.MEDIA_ANALYSIS_PROVIDER
        self._aws_analyzer: Any | None = None
        self._local_analyzer: Any | None = None
        self._entity_extractor: Any | None = entity_extractor
        if self._provider == "aws":
            from functions.media_analyzer.aws import AwsMediaAnalyzer

            self._aws_analyzer = AwsMediaAnalyzer()
            self.ocr_engine: Any = ocr_engine or self._aws_analyzer
        elif self._provider == "free":
            from functions.media_analyzer.local import LocalFreeMediaAnalyzer

            self._local_analyzer = local_analyzer or LocalFreeMediaAnalyzer()
            self.ocr_engine = ocr_engine or self._local_analyzer
        elif self._provider == "mock":
            self.ocr_engine = ocr_engine or OcrEngine()
        else:
            raise ValueError(
                f"Unsupported MEDIA_ANALYSIS_PROVIDER {self._provider!r}. "
                "Supported providers are 'mock', 'free', and 'aws'."
            )
        self.asr_client: Any = asr_client or AsrClient()

    async def analyze_media(
        self,
        frames: list[ExtractedFrame],
        audio: ExtractedAudio | None = None,
        frame_images: dict[int, Image.Image] | None = None,
        audio_bytes: bytes | None = None,
        mock_transcript: str | None = None,
        caption_observation: AsrObservation | None = None,
        job_id: str | None = None,
        source_metadata: dict[str, Any] | None = None,
        entity_extractor: Any | None = None,
    ) -> MediaAnalyzed:
        """Runs scene filtering, OCR, ASR, and fuses clues into a unified MediaAnalyzed contract."""
        start_time = time.perf_counter()
        frame_map = frame_images or {}
        active_job_id = job_id or str(uuid.uuid4())

        # 1. Select top informative keyframes
        keyframes = select_informative_keyframes(frames, max_keyframes=8)
        thumbnail_frame_indices = {
            kf.frame_index for kf in keyframes if kf.frame_source == "thumbnail"
        }

        # 2. Run OCR across keyframes
        ocr_observations: list[OcrObservation] = []
        thumbnail_ocr_status: str | None = None
        for kf in keyframes:
            img = frame_map.get(kf.frame_index)
            if img is None and kf.file_path:
                try:
                    img = Image.open(kf.file_path)
                except Exception as e:
                    logger.debug("Failed loading frame image from %s: %s", kf.file_path, e)
            if img is None and kf.image_bytes is not None:
                try:
                    import io

                    img = Image.open(io.BytesIO(kf.image_bytes))
                except Exception as e:
                    logger.warning("Failed decoding extracted frame %s: %s", kf.frame_index, e)
            if img is None:
                continue

            if self._provider in ("aws", "free"):
                try:
                    obs = await asyncio.to_thread(self.ocr_engine.extract_text, img, kf)
                except RuntimeError as exc:
                    if (
                        kf.frame_source == "thumbnail"
                        and self._provider == "free"
                        and "rapidocr-onnxruntime" in str(exc)
                        and (caption_observation is not None or bool(source_metadata))
                    ):
                        thumbnail_ocr_status = "unavailable_missing_rapidocr"
                        continue
                    raise
            else:
                obs = self.ocr_engine.extract_text(img, kf)
            if obs.detected_texts:
                ocr_observations.append(obs)

        # 3. Run ASR on audio if present
        asr_observation: AsrObservation | None = None
        if caption_observation is not None:
            asr_observation = caption_observation
        elif self._provider == "aws" and (audio is not None or audio_bytes is not None):
            if self._aws_analyzer is None:
                raise RuntimeError("AWS media analyzer was not initialized.")
            actual_audio_bytes = audio_bytes or (audio.audio_bytes if audio else None)
            if actual_audio_bytes is None:
                raise RuntimeError("Extracted audio bytes are required for AWS Transcribe.")
            asr_observation = await self._aws_analyzer.transcribe_audio(
                actual_audio_bytes,
                job_id=active_job_id,
            )
        elif self._provider == "free" and (audio is not None or audio_bytes is not None):
            if self._local_analyzer is None:
                raise RuntimeError("Local free media analyzer was not initialized.")
            actual_audio_bytes = audio_bytes or (audio.audio_bytes if audio else None)
            if actual_audio_bytes is None:
                raise RuntimeError("Extracted audio bytes are required for local free ASR.")
            asr_observation = await self._local_analyzer.transcribe_audio(
                actual_audio_bytes,
                job_id=active_job_id,
            )
        elif self._provider == "mock" and (
            audio is not None or audio_bytes is not None or mock_transcript is not None
        ):
            job_id = await self.asr_client.start_transcription_job(
                media_uri="in_memory_audio",
                mock_transcript=mock_transcript,
            )
            asr_observation = await self.asr_client.get_transcription_job(job_id)

        normalized_metadata: dict[str, Any] = {}
        if isinstance(source_metadata, dict):
            for key in (
                "video_id",
                "title",
                "description",
                "author_name",
                "author_url",
                "thumbnail_url",
                "source_provider",
                "language",
                "oembed_status",
                "oembed_error",
                "thumbnail_status",
                "thumbnail_error",
                "caption_status",
                "caption_error",
            ):
                val = source_metadata.get(key)
                if isinstance(val, str) and val.strip():
                    normalized_metadata[key] = val.strip()
        if thumbnail_ocr_status:
            normalized_metadata["thumbnail_ocr_status"] = thumbnail_ocr_status

        # 4. Multimodal Fusion: Map raw observations + metadata to structured MediaClue objects
        fused_clues = self._fuse_observations(
            ocr_observations,
            asr_observation,
            source_metadata=normalized_metadata or None,
            thumbnail_frame_indices=thumbnail_frame_indices,
        )

        # 4.5. Place-entity extraction (uses free-capable configured LLM when active)
        active_extractor = entity_extractor or self._entity_extractor
        if active_extractor is None and self._provider != "mock":
            from functions.media_analyzer.entity_extractor import PlaceEntityExtractor

            active_extractor = PlaceEntityExtractor(settings=self._settings)

        extractor_provider_label: str | None = None
        if active_extractor is not None:
            transcript_text = asr_observation.full_transcript if asr_observation else ""
            frame_ocr_texts: list[str] = []
            thumb_ocr_texts: list[str] = []
            for obs in ocr_observations:
                target_list = (
                    thumb_ocr_texts
                    if obs.frame_index in thumbnail_frame_indices
                    else frame_ocr_texts
                )
                for text in obs.detected_texts:
                    cleaned = text.strip()
                    if cleaned and cleaned not in target_list:
                        target_list.append(cleaned)

            extract_kwargs: dict[str, Any] = {
                "title": normalized_metadata.get("title"),
                "description": normalized_metadata.get("description"),
                "transcript": transcript_text,
                "ocr_texts": frame_ocr_texts,
            }
            if thumb_ocr_texts:
                extract_kwargs["thumbnail_ocr_texts"] = thumb_ocr_texts
            extraction_res = await active_extractor.extract_places(**extract_kwargs)
            normalized_metadata["entity_extraction_status"] = extraction_res.status
            if extraction_res.limitation_note:
                normalized_metadata["entity_extraction_limitation"] = (
                    extraction_res.limitation_note
                )
            if extraction_res.provider_used:
                extractor_provider_label = extraction_res.provider_used
            if extraction_res.places:
                extracted_payload: list[dict[str, Any]] = []
                for idx, place in enumerate(extraction_res.places):
                    first_mention_seconds = (
                        _find_first_mention_seconds(
                            asr_observation,
                            place.evidence_quote or "",
                            place.place_name or "",
                            place.query or "",
                        )
                        if place.source_field == "transcript"
                        else None
                    )
                    entry_payload: dict[str, Any] = {
                        "query": place.query,
                        "place_name": place.place_name,
                        "source_field": place.source_field,
                        "evidence_quote": place.evidence_quote,
                        "confidence": place.confidence,
                        "mention_order": idx,
                        "clue_type": (
                            "text_ocr"
                            if place.source_field == "ocr"
                            else "thumbnail_ocr"
                            if place.source_field == "thumbnail_ocr"
                            else "text_asr"
                            if place.source_field == "transcript"
                            else "metadata"
                        ),
                    }
                    if first_mention_seconds is not None:
                        entry_payload["first_mention_seconds"] = first_mention_seconds
                    extracted_payload.append(entry_payload)
                normalized_metadata["extracted_places"] = extracted_payload

        # 5. Compute Uncertainty Flags against all extracted frames + audio
        uncertainty = self._compute_uncertainty(
            ocr_observations,
            asr_observation,
            keyframes=frames,
            audio=audio,
        )

        runtime_ms = int((time.perf_counter() - start_time) * 1000)

        ocr_model_label = (
            "aws-textract"
            if self._provider == "aws"
            else "local-rapidocr"
            if self._provider == "free"
            else "local-fixture"
        )
        if caption_observation is not None:
            asr_model_label = (
                "transcriptapi"
                if normalized_metadata.get("source_provider") == "transcriptapi"
                else "youtube-captions"
            )
        elif self._provider == "aws":
            asr_model_label = "aws-transcribe"
        elif self._provider == "free":
            asr_model_label = "local-faster-whisper"
        else:
            asr_model_label = "local-fixture"

        models_used = {
            "ocr": ocr_model_label,
            "asr": asr_model_label,
        }
        if extractor_provider_label:
            models_used["entity_extractor"] = extractor_provider_label

        return MediaAnalyzed(
            job_id=active_job_id,
            status="COMPLETED",
            asr_segments=asr_observation.segments if asr_observation else [],
            full_transcript=asr_observation.full_transcript if asr_observation else "",
            primary_language=(
                asr_observation.primary_language
                if asr_observation
                else str(normalized_metadata.get("language") or "en-IN")
            ),
            overall_confidence=(
                asr_observation.overall_confidence
                if asr_observation
                else (0.75 if normalized_metadata else 1.0)
            ),
            ocr_results=ocr_observations,
            fused_clues=fused_clues,
            uncertainty=uncertainty,
            processing_time_ms=runtime_ms,
            models_used=models_used,
            source_metadata=normalized_metadata,
        )

    async def build_location_graph(self, analyzed: MediaAnalyzed) -> MediaLocationGraph:
        """Runs the geospatial fusion engine on the analyzed media clues."""
        builder = LocationGraphBuilder()
        return await builder.build_graph(analyzed)

    def _fuse_observations(
        self,
        ocr_obs: list[OcrObservation],
        asr_obs: AsrObservation | None,
        *,
        source_metadata: dict[str, Any] | None = None,
        thumbnail_frame_indices: set[int] | None = None,
    ) -> FusedMediaClues:
        """Extracts and normalizes geographic names, signage, and landmarks from OCR & ASR."""
        signage_texts: list[str] = []
        audio_keywords: list[str] = []
        landmarks: list[str] = []
        languages: set[str] = set()
        clues: list[MediaClue] = []
        thumb_indices = thumbnail_frame_indices or set()

        # Harvest OCR clues and map them to structured MediaClue objects
        for obs in ocr_obs:
            for lang in obs.languages:
                languages.add(lang)
            for text in obs.detected_texts:
                clean_t = text.strip()
                if clean_t and clean_t not in signage_texts:
                    signage_texts.append(clean_t)
                self._check_for_landmarks_and_geo(clean_t, landmarks)

            # Map OCR observation to structured clues with thumbnail vs video-frame provenance
            clues.extend(
                map_ocr_to_clues(
                    obs,
                    is_thumbnail=obs.frame_index in thumb_indices,
                )
            )

        # Harvest ASR audio clues and map them to structured MediaClue objects
        if asr_obs and asr_obs.full_transcript:
            clean_transcript = asr_obs.full_transcript.strip()
            self._check_for_landmarks_and_geo(clean_transcript, landmarks)

            words = clean_transcript.split()
            for w in words:
                cleaned_word = re.sub(r"[^\w\s]", "", w).strip().lower()
                if cleaned_word in INDIAN_GEOGRAPHIC_TOKENS:
                    if cleaned_word.capitalize() not in audio_keywords:
                        audio_keywords.append(cleaned_word.capitalize())

            # Map ASR observation to structured clues
            clues.extend(map_asr_to_clues(asr_obs))

        if isinstance(source_metadata, dict):
            meta_lang = str(source_metadata.get("language") or "en")
            for meta_key, max_len in (("title", 300), ("description", 1000)):
                raw_meta_text = source_metadata.get(meta_key)
                if isinstance(raw_meta_text, str) and raw_meta_text.strip():
                    clean_meta = " ".join(raw_meta_text.split())[:max_len]
                    self._check_for_landmarks_and_geo(clean_meta, landmarks)
                    clues.append(
                        MediaClue(
                            clue_type="metadata",
                            text_content=clean_meta,
                            confidence=0.75,
                            language=meta_lang,
                            provenance=meta_key,
                        )
                    )

        return FusedMediaClues(
            clues=clues,
            signage_texts=signage_texts,
            audio_keywords=audio_keywords,
            landmarks_identified=list(dict.fromkeys(landmarks)),
            script_languages=sorted(list(languages)),
            temporal_context=None,
        )

    def _compute_uncertainty(
        self,
        ocr_obs: list[OcrObservation],
        asr_obs: AsrObservation | None,
        *,
        keyframes: list[ExtractedFrame] | None = None,
        audio: ExtractedAudio | None = None,
    ) -> UncertaintyFlags:
        """Evaluates confidence thresholds to flag ambiguous or sparse observations."""
        mean_ocr_conf = (
            sum(obs.mean_confidence for obs in ocr_obs) / len(ocr_obs)
            if ocr_obs
            else 0.0
        )
        ocr_sparse = not ocr_obs or mean_ocr_conf < 0.65
        asr_low_confidence = (
            not asr_obs
            or not asr_obs.full_transcript.strip()
            or asr_obs.overall_confidence < 0.70
        )
        frames_list = keyframes or []
        blurry_count = sum(1 for f in frames_list if f.is_blurry)
        visual_ambiguous = bool(frames_list) and blurry_count > (len(frames_list) / 2.0)
        duration_mismatch = bool(
            audio is not None
            and audio.duration_seconds > 0
            and frames_list
            and max(f.timestamp_seconds for f in frames_list) > audio.duration_seconds + 5.0
        )
        return UncertaintyFlags(
            ocr_sparse=ocr_sparse,
            asr_low_confidence=asr_low_confidence,
            visual_ambiguous=visual_ambiguous,
            duration_mismatch=duration_mismatch,
        )

    def _check_for_landmarks_and_geo(self, text: str, landmarks: list[str]) -> None:
        """Helper to scan text for named landmark phrases, cities, and landmark keywords."""
        for match in _SUFFIX_LANDMARK_RE.finditer(text):
            raw_prefix_words = match.group(1).split()
            suffix = " ".join(match.group(2).split())
            kept_prefix: list[str] = []
            for word in reversed(raw_prefix_words):
                if word.casefold() in _PHRASE_NOISE_WORDS:
                    break
                kept_prefix.append(word)
                if len(kept_prefix) >= 2:
                    break
            if kept_prefix:
                phrase = " ".join(
                    part.capitalize()
                    for part in [*reversed(kept_prefix), *suffix.split()]
                )
                if phrase not in landmarks:
                    landmarks.append(phrase)

        for match in _PREFIX_LANDMARK_RE.finditer(text):
            prefix = match.group(1)
            raw_suffix_words = match.group(2).split()
            kept_suffix: list[str] = []
            for word in raw_suffix_words:
                if word.casefold() in _PHRASE_NOISE_WORDS:
                    break
                kept_suffix.append(word)
                if len(kept_suffix) >= 2:
                    break
            if kept_suffix:
                phrase = " ".join(
                    part.capitalize() for part in [prefix, *kept_suffix]
                )
                if phrase not in landmarks:
                    landmarks.append(phrase)

        lower = text.lower()
        for token in INDIAN_GEOGRAPHIC_TOKENS:
            pattern = re.compile(rf"\b{re.escape(token)}\b", re.IGNORECASE)
            if pattern.search(lower):
                capitalized = " ".join(part.capitalize() for part in token.split())
                if capitalized not in landmarks:
                    landmarks.append(capitalized)

        for pat in LANDMARK_PATTERNS:
            matches = pat.findall(lower)
            for m in matches:
                cap_m = m.capitalize()
                if cap_m not in landmarks:
                    landmarks.append(cap_m)
