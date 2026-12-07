"""Phase 10 unit tests for multi-script OCR, async ASR, clue fusion, and uncertainty flags."""

from __future__ import annotations

import io
from typing import Any

import pytest
from PIL import Image

from config.config import Settings
from contracts.media import (
    AsrObservation,
    ExtractedAudio,
    ExtractedFrame,
    OcrObservation,
)
from functions.media_analyzer.ocr import OcrEngine, detect_languages_in_text
from functions.media_analyzer.transcription import AsrClient


@pytest.mark.parametrize(
    ("text", "expected_langs"),
    [
        ("Welcome to Hampi", ["en"]),
        ("हम्पी मन्दिर", ["hi"]),
        ("ಹಂಪಿ ದೇವಾಲಯ", ["kn"]),
        ("மதுரை கோவில்", ["ta"]),
        ("తిరుపతి", ["te"]),
        ("দার্জিলিং", ["bn"]),
        ("Coorg कॉफी Estate", ["en", "hi"]),
    ],
)
def test_ocr_detects_indian_scripts_and_mixed_languages(
    text: str,
    expected_langs: list[str],
) -> None:
    assert detect_languages_in_text(text) == expected_langs


@pytest.mark.asyncio
async def test_async_asr_client_lifecycle_and_transcribe_payload() -> None:
    client = AsrClient(is_mock=True)
    job_id = await client.start_transcription_job(
        media_uri="s3://bucket/sample.wav",
        language_code="hi-IN",
        mock_transcript="Mysuru Palace and Chamundi Hills",
    )
    obs = await client.get_transcription_job(job_id)
    assert obs.status == "COMPLETED"
    assert obs.primary_language == "hi-IN"
    assert obs.overall_confidence == 0.95
    assert len(obs.segments) == 5

    missing_obs = await client.get_transcription_job("nonexistent-job")
    assert missing_obs.status == "FAILED"
    assert missing_obs.overall_confidence == 0.0

    parsed = client.parse_transcribe_payload(
        {
            "results": {
                "transcripts": [{"transcript": "Hampi boulders"}],
                "items": [
                    {
                        "type": "pronunciation",
                        "start_time": "0.2",
                        "end_time": "0.7",
                        "alternatives": [{"content": "Hampi", "confidence": "0.91"}],
                    },
                    {"type": "punctuation", "alternatives": [{"content": ","}]},
                    {
                        "type": "pronunciation",
                        "start_time": "0.8",
                        "end_time": "1.3",
                        "alternatives": [{"content": "boulders", "confidence": "0.89"}],
                    },
                ],
            }
        },
        job_id="aws-job-1",
    )
    assert parsed.full_transcript == "Hampi boulders"
    assert parsed.overall_confidence == 0.9
    assert [seg.transcript for seg in parsed.segments] == ["Hampi", "boulders"]


def test_ocr_engine_skips_blurry_frames_and_extracts_embedded_metadata() -> None:
    engine = OcrEngine()
    img = Image.new("RGB", (32, 32), color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    blurry_frame = ExtractedFrame(
        frame_index=0,
        timestamp_seconds=0.0,
        width=32,
        height=32,
        image_hash="0" * 16,
        blur_score=10.0,
        brightness=128.0,
        is_blurry=True,
    )
    blurry_obs = engine.extract_text(img, blurry_frame)
    assert blurry_obs.detected_texts == []
    assert blurry_obs.mean_confidence == 0.0

    img.info["ocr_text"] = "हम्पी Hampi"
    sharp_frame = blurry_frame.model_copy(update={"is_blurry": False, "blur_score": 150.0})
    sharp_obs = engine.extract_text(img, sharp_frame)
    assert sharp_obs.detected_texts == ["हम्पी Hampi"]
    assert sharp_obs.languages == ["en", "hi"]
    assert len(sharp_obs.words) == 2


@pytest.mark.asyncio
async def test_media_analyzer_fuses_multiscript_clues_and_uncertainty_flags(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import functions.media_analyzer.service as analyzer_service

    monkeypatch.setattr(
        analyzer_service,
        "get_settings",
        lambda: Settings(_env_file=None, MEDIA_ANALYSIS_PROVIDER="mock"),
    )

    class StubOcr:
        def extract_text(self, _: Image.Image, frame: ExtractedFrame) -> OcrObservation:
            return OcrObservation(
                frame_timestamp=frame.timestamp_seconds,
                frame_index=frame.frame_index,
                detected_texts=["Mysuru मन्दिर"],
                languages=["en", "hi"],
                mean_confidence=0.45,  # triggers ocr_sparse (< 0.65)
            )

    class StubAsr:
        async def start_transcription_job(self, **_: Any) -> str:
            return "stub-asr-1"

        async def get_transcription_job(self, job_id: str) -> AsrObservation:
            return AsrObservation(
                job_id=job_id,
                status="COMPLETED",
                full_transcript="Visiting Mysuru Palace",
                primary_language="en-IN",
                overall_confidence=0.55,  # triggers asr_low_confidence (< 0.70)
            )

    sharp_img = Image.new("RGB", (32, 32), color="white")
    frames = [
        ExtractedFrame(
            frame_index=0,
            timestamp_seconds=1.0,
            width=32,
            height=32,
            image_hash="1" * 16,
            blur_score=100.0,
            brightness=120.0,
            is_blurry=False,
        ),
        ExtractedFrame(
            frame_index=1,
            timestamp_seconds=12.0,
            width=32,
            height=32,
            image_hash="2" * 16,
            blur_score=5.0,
            brightness=120.0,
            is_blurry=True,
        ),
        ExtractedFrame(
            frame_index=2,
            timestamp_seconds=25.0,  # > audio.duration_seconds (5s) + 5s -> duration_mismatch
            width=32,
            height=32,
            image_hash="3" * 16,
            blur_score=5.0,
            brightness=120.0,
            is_blurry=True,  # 2/3 blurry -> visual_ambiguous
        ),
    ]
    audio = ExtractedAudio(duration_seconds=5.0, channels=1, sample_rate=16000)

    service = analyzer_service.MediaAnalyzerService(ocr_engine=StubOcr(), asr_client=StubAsr())
    analyzed = await service.analyze_media(
        frames=frames,
        audio=audio,
        frame_images={0: sharp_img, 1: sharp_img, 2: sharp_img},
    )

    assert analyzed.uncertainty.ocr_sparse is True
    assert analyzed.uncertainty.asr_low_confidence is True
    assert analyzed.uncertainty.visual_ambiguous is True
    assert analyzed.uncertainty.duration_mismatch is True
    assert analyzed.fused_clues.script_languages == ["en", "hi"]
    assert "Mysuru" in analyzed.fused_clues.landmarks_identified
    assert "Mysuru" in analyzed.fused_clues.audio_keywords
