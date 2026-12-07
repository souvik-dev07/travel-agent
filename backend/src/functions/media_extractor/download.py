"""Bounded direct-media downloads with an explicit hostname allowlist."""

from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
from urllib.parse import unquote, urlsplit

import httpx

from config.config import get_settings

ALLOWED_MEDIA_TYPES = ("image/", "video/", "audio/")


async def _resolve_public_host(hostname: str) -> None:
    try:
        addresses = await asyncio.to_thread(
            socket.getaddrinfo,
            hostname,
            None,
            type=socket.SOCK_STREAM,
        )
    except OSError as exc:
        raise ValueError("Media host could not be resolved.") from exc

    if not addresses:
        raise ValueError("Media host did not resolve to an address.")
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if not ip.is_global:
            raise ValueError("Media host resolves to a non-public address.")


async def download_direct_media(
    url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    require_https: bool = False,
    expected_hosts: set[str] | frozenset[str] | None = None,
    allowed_media_types: tuple[str, ...] = ALLOWED_MEDIA_TYPES,
    max_bytes: int = 50 * 1024 * 1024,
) -> tuple[bytes, str]:
    """Fetch one public media resource from an explicitly permitted hostname."""
    settings = get_settings()
    parsed = urlsplit(url)
    allowed_schemes = {"https"} if require_https else {"http", "https"}
    allowed_ports = (None, 443) if require_https else (None, 80, 443)
    if (
        parsed.scheme not in allowed_schemes
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.port not in allowed_ports
    ):
        raise ValueError(
            "Media URL must use HTTPS without credentials."
            if require_https
            else "Media URL must be a public HTTP(S) URL without credentials."
        )

    hostname = parsed.hostname.rstrip(".").lower()
    if expected_hosts is not None:
        normalized_expected = {host.rstrip(".").lower() for host in expected_hosts}
        if hostname not in normalized_expected:
            raise ValueError("Media URL hostname does not match the expected provider host.")
    allowed_hosts = {host.rstrip(".").lower() for host in settings.MEDIA_ALLOWED_HOSTS}
    if not allowed_hosts:
        raise RuntimeError("MEDIA_ALLOWED_HOSTS must be configured before media downloads.")
    if hostname not in allowed_hosts:
        raise ValueError("Media URL hostname is not on the configured allowlist.")
    await _resolve_public_host(hostname)

    timeout = httpx.Timeout(settings.MEDIA_DOWNLOAD_TIMEOUT_SECONDS)
    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
            headers={"User-Agent": "SWENA-Travel-Agent/0.1"},
        ) as client:
            async with client.stream("GET", url) as response:
                if response.is_redirect:
                    raise ValueError(
                        "Media URL redirects are not supported; use its direct file URL."
                    )
                try:
                    response.raise_for_status()
                except httpx.HTTPStatusError as exc:
                    raise RuntimeError(
                        f"Media server returned HTTP {exc.response.status_code}."
                    ) from None
                content_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                if not content_type.startswith(allowed_media_types):
                    raise ValueError("URL response is not an allowed media content type.")

                content_length = response.headers.get("content-length")
                if content_length:
                    try:
                        parsed_length = int(content_length)
                    except ValueError as exc:
                        raise ValueError("Media response reported an invalid Content-Length header.") from exc
                    if parsed_length > max_bytes:
                        raise ValueError("Media download exceeds the configured size limit.")

                chunks: list[bytes] = []
                total_bytes = 0
                async for chunk in response.aiter_bytes():
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise ValueError("Media download exceeds the configured size limit.")
                    chunks.append(chunk)
    except httpx.RequestError:
        raise RuntimeError("Media server request failed.") from None

    if total_bytes == 0:
        raise ValueError("Media URL returned an empty file.")

    filename = unquote(parsed.path).replace("\\", "/").rsplit("/", 1)[-1] or "media"
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", filename)[:120].strip(".")
    filename = filename or "media"
    return b"".join(chunks), filename
