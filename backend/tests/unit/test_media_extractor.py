"""Phase 9 unit tests for MediaExtractorService, blur/dHash dedupe, caps, and local FFmpeg."""

from __future__ import annotations

import asyncio
import shutil
import subprocess
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from contracts.media import MediaExtractionRequest, MediaExtractionStatus
from functions.media_extractor.audio import create_mock_audio_track
from functions.media_extractor.frames import (
    compute_blur_score,
    compute_dhash,
    filter_and_deduplicate_frames,
    process_image_frame,
)
from functions.media_extractor.service import MediaExtractorService


def _make_sharp_image(seed_shift: int = 0) -> Image.Image:
    img = Image.new("RGB", (96, 96), color="white")
    draw = ImageDraw.Draw(img)
    for x in range(4 + seed_shift, 92, 12):
        draw.rectangle([x, 8, x + 5, 88], fill="black")
    for y in range(8, 92, 16):
        draw.line([0, y, 96, y], fill="red", width=2)
    return img


def test_blur_scoring_and_dhash_deduplication() -> None:
    sharp = _make_sharp_image(seed_shift=0)
    blurry = Image.new("RGB", (96, 96), color=(128, 128, 128))
    distinct = Image.new("RGB", (96, 96), color="black")
    ImageDraw.Draw(distinct).polygon([(10, 80), (48, 10), (86, 80)], fill="yellow")

    assert compute_blur_score(sharp) > 80.0
    assert compute_blur_score(blurry) < 5.0
    assert compute_dhash(sharp) == compute_dhash(sharp.copy())

    frames = [
        process_image_frame(sharp, timestamp_seconds=0.0, frame_index=0, blur_threshold=50.0),
        process_image_frame(sharp.copy(), timestamp_seconds=1.0, frame_index=1, blur_threshold=50.0),
        process_image_frame(blurry, timestamp_seconds=2.0, frame_index=2, blur_threshold=50.0),
        process_image_frame(distinct, timestamp_seconds=3.0, frame_index=3, blur_threshold=50.0),
    ]

    kept_flags = filter_and_deduplicate_frames(frames, dedupe_hamming_threshold=5, drop_blurry=False)
    assert len(kept_flags) == 4
    assert kept_flags[0].is_duplicate is False
    assert kept_flags[1].is_duplicate is True
    assert kept_flags[2].is_blurry is True
    assert kept_flags[3].is_duplicate is False

    dropped = filter_and_deduplicate_frames(frames, dedupe_hamming_threshold=5, drop_blurry=True)
    assert [f.frame_index for f in dropped] == [0, 3]


@pytest.mark.asyncio
async def test_media_extractor_size_duration_and_corrupt_caps() -> None:
    svc = MediaExtractorService()

    empty_res = await svc.extract_media(b"", filename_hint="empty.mp4")
    assert empty_res.status == MediaExtractionStatus.CORRUPT_MEDIA

    oversize_res = await svc.extract_media(
        b"x" * 200,
        filename_hint="big.jpg",
        request=MediaExtractionRequest(max_size_bytes=100),
    )
    assert oversize_res.status == MediaExtractionStatus.FILE_TOO_LARGE

    long_wav = create_mock_audio_track(duration_seconds=5.0, sample_rate=16000)
    dur_res = await svc.extract_media(
        long_wav,
        filename_hint="long.wav",
        request=MediaExtractionRequest(max_duration_seconds=2.0),
    )
    assert dur_res.status == MediaExtractionStatus.DURATION_EXCEEDED
    assert dur_res.duration_seconds == pytest.approx(5.0, abs=0.1)


@pytest.mark.asyncio
async def test_media_extractor_local_ffmpeg_timestamps_audio_and_duration_cap(
    tmp_path: Path,
) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    if not ffmpeg_bin or not ffprobe_bin:
        pytest.skip("Local ffmpeg/ffprobe not available")

    clip_path = tmp_path / "sample.mp4"
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=64x64:rate=5:duration=2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=16000:duration=2",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "mpeg4",
            "-c:a",
            "aac",
            "-shortest",
            str(clip_path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    clip_bytes = clip_path.read_bytes()

    svc = MediaExtractorService(ffmpeg_bin=ffmpeg_bin, ffprobe_bin=ffprobe_bin)
    res = await svc.extract_media(
        clip_bytes,
        filename_hint="sample.mp4",
        request=MediaExtractionRequest(sample_fps=1.0, max_frames=5, max_duration_seconds=10.0),
    )

    assert res.status == MediaExtractionStatus.SUCCESS
    assert res.runtime_ms > 0.0
    assert res.metadata is not None
    assert res.metadata.has_video is True
    assert res.metadata.has_audio is True
    assert res.duration_seconds == pytest.approx(2.0, abs=0.3)
    assert res.total_frames_extracted >= 1
    assert res.selected_frames
    assert res.selected_frames[0].timestamp_seconds >= 0.0
    assert res.audio is not None
    assert res.audio.sample_rate == 16000
    assert res.audio.channels == 1

    too_long = await svc.extract_media(
        clip_bytes,
        filename_hint="sample.mp4",
        request=MediaExtractionRequest(max_duration_seconds=1.0),
    )
    assert too_long.status == MediaExtractionStatus.DURATION_EXCEEDED


def test_media_extractor_ffmpeg_works_under_selector_event_loop(tmp_path: Path) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    if not ffmpeg_bin or not ffprobe_bin:
        pytest.skip("Local ffmpeg/ffprobe not available")

    clip_path = tmp_path / "selector_loop.mp4"
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=64x64:rate=5:duration=1",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=16000:duration=1",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "mpeg4",
            "-c:a",
            "aac",
            "-shortest",
            str(clip_path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    clip_bytes = clip_path.read_bytes()

    svc = MediaExtractorService(ffmpeg_bin=ffmpeg_bin, ffprobe_bin=ffprobe_bin)
    loop = asyncio.SelectorEventLoop()
    try:
        res = loop.run_until_complete(
            svc.extract_media(
                clip_bytes,
                filename_hint="selector_loop.mp4",
                request=MediaExtractionRequest(sample_fps=1.0, max_frames=3, max_duration_seconds=10.0),
            )
        )
    finally:
        loop.close()

    assert res.status == MediaExtractionStatus.SUCCESS
    assert res.selected_frames
    assert res.audio is not None
