"""Server-side staging and validation for directly uploaded media clips and images."""

from __future__ import annotations

import re
import tempfile
import uuid
from pathlib import Path

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MiB

ALLOWED_UPLOAD_EXTENSIONS = frozenset(
    {
        ".mp4",
        ".mov",
        ".m4v",
        ".webm",
        ".mkv",
        ".avi",
        ".jpg",
        ".jpeg",
        ".png",
        ".webp",
        ".wav",
        ".mp3",
        ".m4a",
    }
)

_MIME_TO_EXT: dict[str, str] = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
    "video/x-msvideo": ".avi",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
}

_BLOCKED_CONTENT_TYPES = frozenset(
    {
        "text/html",
        "application/xhtml+xml",
        "image/svg+xml",
        "application/javascript",
        "text/javascript",
        "application/xml",
        "text/xml",
        "text/plain",
    }
)

_BLOCKED_PREFIXES = (b"<!doctype", b"<html", b"<svg", b"<?xml", b"<script")


class UploadTooLargeError(ValueError):
    """Raised when an uploaded media file exceeds MAX_UPLOAD_BYTES."""


def get_upload_staging_dir() -> Path:
    """Return the shared server-side temp directory for staged media uploads."""
    root = Path(tempfile.gettempdir()) / "swena_media_uploads"
    root.mkdir(parents=True, exist_ok=True)
    return root


def sanitize_upload_filename(
    raw_filename: str | None,
    content_type: str | None = None,
) -> tuple[str, str]:
    """Validate MIME/extension and return (safe_display_name, normalized_extension)."""
    normalized_mime = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized_mime in _BLOCKED_CONTENT_TYPES:
        raise ValueError(f"Unsupported upload content type: {normalized_mime}")
    if normalized_mime and not (
        normalized_mime.startswith(("video/", "image/", "audio/"))
        or normalized_mime == "application/octet-stream"
    ):
        raise ValueError(f"Unsupported upload content type: {normalized_mime}")

    basename = Path(str(raw_filename or "").replace("\\", "/")).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", basename).strip("._")
    ext = Path(cleaned).suffix.lower() if cleaned else ""
    if not ext and normalized_mime in _MIME_TO_EXT:
        ext = _MIME_TO_EXT[normalized_mime]
        cleaned = f"{cleaned or 'upload'}{ext}"

    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise ValueError(
            "Unsupported media file type. Upload MP4, MOV, WebM, MKV, JPG, PNG, WebP, WAV, MP3, or M4A."
        )

    stem = Path(cleaned).stem or "upload"
    max_stem = max(1, 120 - len(ext))
    safe_display = f"{stem[:max_stem]}{ext}"
    return safe_display, ext


def _validate_upload_id(upload_id: str) -> str:
    parsed = uuid.UUID(str(upload_id).strip())
    return str(parsed)


def stage_uploaded_media(
    raw_bytes: bytes,
    *,
    filename: str | None,
    content_type: str | None = None,
    staging_dir: Path | None = None,
) -> tuple[str, str]:
    """Validate and stage uploaded media bytes to a server-controlled temp file."""
    if not raw_bytes:
        raise ValueError("Uploaded media file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise UploadTooLargeError(
            f"Uploaded file size ({len(raw_bytes)} bytes) exceeds the 50 MiB limit."
        )

    head = raw_bytes[:256].lstrip().lower()
    if head.startswith(_BLOCKED_PREFIXES):
        raise ValueError("Uploaded file payload appears to be HTML/SVG/XML, not media.")

    safe_display, ext = sanitize_upload_filename(filename, content_type=content_type)
    root = (staging_dir or get_upload_staging_dir()).resolve()
    root.mkdir(parents=True, exist_ok=True)

    upload_id = str(uuid.uuid4())
    target = (root / f"{upload_id}{ext}").resolve()
    if not target.is_relative_to(root):
        raise ValueError("Invalid staged upload path.")
    target.write_bytes(raw_bytes)
    return upload_id, safe_display


def delete_staged_upload(upload_id: str, *, staging_dir: Path | None = None) -> None:
    """Remove a staged upload file if it exists."""
    valid_id = _validate_upload_id(upload_id)
    root = (staging_dir or get_upload_staging_dir()).resolve()
    for candidate in root.glob(f"{valid_id}.*"):
        resolved = candidate.resolve()
        if resolved.is_relative_to(root) and resolved.is_file():
            resolved.unlink(missing_ok=True)


def consume_staged_upload(
    upload_id: str,
    *,
    staging_dir: Path | None = None,
) -> tuple[bytes, str]:
    """Read staged upload bytes once and remove the temp file immediately."""
    valid_id = _validate_upload_id(upload_id)
    root = (staging_dir or get_upload_staging_dir()).resolve()
    matches = [
        candidate.resolve()
        for candidate in root.glob(f"{valid_id}.*")
        if candidate.is_file() and candidate.resolve().is_relative_to(root)
    ]
    if not matches:
        raise FileNotFoundError(
            f"Staged uploaded media '{valid_id}' is no longer available; please re-upload and retry."
        )

    target = matches[0]
    try:
        return target.read_bytes(), target.name
    finally:
        for candidate in matches:
            candidate.unlink(missing_ok=True)
