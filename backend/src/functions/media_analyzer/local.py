"""Local/offline free media analysis adapters (RapidOCR and faster-whisper)."""

from __future__ import annotations

import asyncio
import math
import os
import tempfile
from typing import Any

from PIL import Image

from contracts.media import (
    AsrObservation,
    AsrSegment,
    ExtractedFrame,
    OcrObservation,
    OcrWord,
)
from functions.media_analyzer.ocr import detect_languages_in_text


def _normalize_quad_box(
    box: Any,
    width: int,
    height: int,
) -> list[float]:
    """Convert polygon corner coordinates into clamped normalized [ymin, xmin, ymax, xmax]."""
    if width <= 0 or height <= 0 or not isinstance(box, (list, tuple)) or not box:
        return [0.0, 0.0, 0.0, 0.0]

    xs: list[float] = []
    ys: list[float] = []
    for pt in box:
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            xs.append(float(pt[0]))
            ys.append(float(pt[1]))
    if not xs or not ys:
        return [0.0, 0.0, 0.0, 0.0]

    def _clamp01(val: float) -> float:
        return round(max(0.0, min(1.0, val)), 4)

    return [
        _clamp01(min(ys) / height),
        _clamp01(min(xs) / width),
        _clamp01(max(ys) / height),
        _clamp01(max(xs) / width),
    ]


class LocalFreeMediaAnalyzer:
    """Local offline OCR and speech transcription using open-source models (no paid cloud calls)."""

    def __init__(
        self,
        *,
        ocr_backend: Any | None = None,
        asr_backend: Any | None = None,
        whisper_model_size: str = "base",
    ) -> None:
        self._ocr_backend = ocr_backend
        self._asr_backend = asr_backend
        self._whisper_model_size = whisper_model_size

    def _get_ocr_backend(self) -> Any:
        if self._ocr_backend is not None:
            return self._ocr_backend
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as exc:
            raise RuntimeError(
                "Local free OCR requires the optional 'rapidocr-onnxruntime' package "
                "(install with: uv sync --extra media-local)."
            ) from exc
        self._ocr_backend = RapidOCR()
        return self._ocr_backend

    def _get_asr_backend(self) -> Any:
        if self._asr_backend is not None:
            return self._asr_backend
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "Local free ASR requires the optional 'faster-whisper' package "
                "(install with: uv sync --extra media-local)."
            ) from exc
        self._asr_backend = WhisperModel(
            self._whisper_model_size,
            device="cpu",
            compute_type="int8",
        )
        return self._asr_backend

    def extract_text(self, image: Image.Image, frame: ExtractedFrame) -> OcrObservation:
        """Run real local OCR on an image frame without reading mock metadata."""
        if frame.is_blurry:
            return OcrObservation(
                frame_timestamp=frame.timestamp_seconds,
                frame_index=frame.frame_index,
                detected_texts=[],
                words=[],
                languages=[],
                mean_confidence=0.0,
            )

        backend = self._get_ocr_backend()
        import numpy as np

        rgb = image.convert("RGB")
        width, height = rgb.size
        raw_output = backend(np.asarray(rgb))
        entries = raw_output[0] if isinstance(raw_output, tuple) and raw_output else raw_output
        items = list(entries) if entries else []

        lines: list[str] = []
        words: list[OcrWord] = []
        for item in items:
            if not isinstance(item, (list, tuple)) or len(item) < 2:
                continue
            box = item[0]
            text = str(item[1] or "").strip()
            if not text:
                continue
            raw_score = item[2] if len(item) >= 3 and item[2] is not None else 0.85
            conf = max(0.0, min(1.0, float(raw_score)))
            norm_box = _normalize_quad_box(box, width, height)
            lines.append(text)
            for token in text.split():
                token_langs = detect_languages_in_text(token)
                words.append(
                    OcrWord(
                        text=token,
                        confidence=round(conf, 2),
                        language=token_langs[0],
                        bounding_box=norm_box,
                    )
                )

        joined = " ".join(lines)
        mean_conf = sum(w.confidence for w in words) / len(words) if words else 0.0
        return OcrObservation(
            frame_timestamp=frame.timestamp_seconds,
            frame_index=frame.frame_index,
            detected_texts=lines,
            words=words,
            languages=detect_languages_in_text(joined) if joined else [],
            mean_confidence=round(mean_conf, 2),
        )

    async def transcribe_audio(
        self,
        audio_bytes: bytes,
        *,
        job_id: str,
        language_code: str = "en-IN",
    ) -> AsrObservation:
        """Run real local speech-to-text on extracted WAV audio bytes."""
        if not audio_bytes:
            raise ValueError("Audio bytes are required for local free ASR.")

        backend = self._get_asr_backend()
        lang_hint = language_code.split("-", 1)[0].strip().lower() or None

        def _run_transcribe() -> AsrObservation:
            tmp_path: str | None = None
            try:
                with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                    tmp.write(audio_bytes)
                    tmp_path = tmp.name

                raw_segments, info = backend.transcribe(tmp_path, language=lang_hint)
                segments: list[AsrSegment] = []
                texts: list[str] = []
                detected_lang = str(getattr(info, "language", "") or language_code)

                for seg in raw_segments:
                    text = str(getattr(seg, "text", "") or "").strip()
                    if not text:
                        continue
                    start_t = max(0.0, float(getattr(seg, "start", 0.0)))
                    end_t = max(start_t, float(getattr(seg, "end", start_t)))
                    explicit_conf = getattr(seg, "confidence", None)
                    if explicit_conf is not None:
                        conf = max(0.0, min(1.0, float(explicit_conf)))
                    else:
                        avg_logprob = getattr(seg, "avg_logprob", None)
                        if avg_logprob is not None:
                            conf = max(
                                0.0,
                                min(1.0, math.exp(max(-10.0, min(0.0, float(avg_logprob))))),
                            )
                        else:
                            conf = 0.85

                    segments.append(
                        AsrSegment(
                            start_time=round(start_t, 2),
                            end_time=round(end_t, 2),
                            transcript=text,
                            confidence=round(conf, 2),
                            language=detected_lang,
                        )
                    )
                    texts.append(text)

                overall = (
                    sum(s.confidence for s in segments) / len(segments) if segments else 0.0
                )
                return AsrObservation(
                    job_id=job_id,
                    status="COMPLETED",
                    full_transcript=" ".join(texts),
                    segments=segments,
                    primary_language=detected_lang,
                    overall_confidence=round(overall, 2),
                )
            finally:
                if tmp_path and os.path.exists(tmp_path):
                    os.unlink(tmp_path)

        return await asyncio.to_thread(_run_transcribe)
