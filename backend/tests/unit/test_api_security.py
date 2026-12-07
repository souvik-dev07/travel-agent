"""Unit tests for signed JWT validation and public API request limits."""

from __future__ import annotations

import logging
import time
import uuid
from types import SimpleNamespace
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient

from config.config import Settings, settings
from functions.api.app import create_app
from functions.api.routes import benchmarks as benchmarks_route
from functions.api.routes import exports as exports_route
from middleware import auth
from middleware.rate_limit import PublicRequestRateLimiter, public_request_rate_limiter


class FakeJwksClient:
    def __init__(self, key: Any) -> None:
        self.key = key

    def get_signing_key_from_jwt(self, token: str) -> SimpleNamespace:
        jwt.get_unverified_header(token)
        return SimpleNamespace(key=self.key)


def _token(private_key: Any, **claim_overrides: Any) -> str:
    now = int(time.time())
    claims = {
        "iss": settings.AUTH_ISSUER,
        "aud": settings.CLIENT_ID,
        "sub": str(uuid.uuid4()),
        "iat": now,
        "exp": now + 60,
        **claim_overrides,
    }
    return jwt.encode(claims, private_key, algorithm="RS256", headers={"kid": "test-key"})


@pytest.mark.asyncio
async def test_authentication_verifies_signature_issuer_audience_and_expiry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(auth, "_jwks_client", FakeJwksClient(private_key.public_key()))

    user = await auth.get_current_user(f"Bearer {_token(private_key, email='traveler@example.com')}")
    assert user.email == "traveler@example.com"

    invalid_tokens = [
        _token(private_key, iss="https://attacker.invalid"),
        _token(private_key, aud="another-client"),
        _token(private_key, exp=int(time.time()) - 1),
    ]
    for token in invalid_tokens:
        with pytest.raises(HTTPException) as exc_info:
            await auth.get_current_user(f"Bearer {token}")
        assert exc_info.value.status_code == 401


@pytest.mark.asyncio
async def test_authentication_rejects_unsigned_and_missing_tokens(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", False)
    with pytest.raises(HTTPException) as missing:
        await auth.get_current_user(None)
    assert missing.value.status_code == 401

    with pytest.raises(HTTPException) as invalid:
        await auth.get_current_user("Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyIn0.")
    assert invalid.value.status_code == 401


@pytest.mark.asyncio
async def test_local_auth_bypass_requires_explicit_local_setting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "ENVIRONMENT", "local")
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", True)

    user = await auth.get_current_user(None)

    assert user.email == "local-dev@swena.internal"
    assert user.claims["auth_mode"] == "local_bypass"
    from functions.api.routes.auth import get_authenticated_user

    identity = await get_authenticated_user(user)
    assert identity.auth_mode == "local_bypass"

    with pytest.raises(HTTPException) as invalid:
        await auth.get_current_user("Bearer invalid-token")
    assert invalid.value.status_code == 401


@pytest.mark.asyncio
async def test_local_auth_bypass_is_not_allowed_outside_local_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", True)

    with pytest.raises(HTTPException) as missing:
        await auth.get_current_user(None)
    assert missing.value.status_code == 401

    with pytest.raises(ValueError, match="only allowed when ENVIRONMENT=local"):
        Settings(_env_file=None, ENVIRONMENT="staging", LOCAL_AUTH_BYPASS=True)


@pytest.mark.asyncio
async def test_public_request_rate_limiter_returns_429_after_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "PUBLIC_RATE_LIMIT_REQUESTS", 1)
    limiter = PublicRequestRateLimiter()
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/discovery/media",
            "headers": [],
            "client": ("192.0.2.10", 12345),
            "query_string": b"",
            "server": ("testserver", 80),
            "scheme": "http",
            "http_version": "1.1",
        }
    )
    await limiter(request)
    with pytest.raises(HTTPException) as exc_info:
        await limiter(request)
    assert exc_info.value.status_code == 429


def test_benchmarks_route_requires_auth_and_blocks_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", False)
    public_request_rate_limiter._requests.clear()
    app = create_app()
    client = TestClient(app)

    unauth_resp = client.get("/api/v1/benchmarks")
    assert unauth_resp.status_code == 401

    app.dependency_overrides[auth.get_current_user] = lambda: auth.AuthenticatedUser(
        id=uuid.uuid4(),
        email="tester@example.com",
        claims={},
    )
    monkeypatch.setattr(benchmarks_route.settings, "ENVIRONMENT", "production")
    prod_resp = client.get("/api/v1/benchmarks")
    assert prod_resp.status_code == 403


def test_support_route_validates_inquiry_type_and_redacts_log_pii(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    public_request_rate_limiter._requests.clear()
    monkeypatch.setattr(settings, "PUBLIC_RATE_LIMIT_REQUESTS", 10)
    app = create_app()
    client = TestClient(app)

    too_long_resp = client.post(
        "/api/v1/support/inquiries",
        json={
            "name": "Ada Lovelace",
            "email": "ada@example.com",
            "inquiry_type": "x" * 81,
            "message": "Testing overly long inquiry type validation.",
        },
    )
    assert too_long_resp.status_code == 422

    with caplog.at_level(logging.INFO, logger="functions.api.routes.support"):
        ok_resp = client.post(
            "/api/v1/support/inquiries",
            json={
                "name": "Ada Lovelace",
                "email": "ada@example.com",
                "inquiry_type": "Custom\r\nHeader",
                "message": "Interested in booking a bespoke route across Kerala.",
            },
        )
    assert ok_resp.status_code == 201
    log_text = "\n".join(record.getMessage() for record in caplog.records)
    assert "Ada Lovelace" not in log_text
    assert "ada@example.com" not in log_text
    assert "\r" not in log_text
    assert "type='Custom  Header'" in log_text


def test_exports_routes_require_auth_and_attach_rate_limiter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth.settings, "LOCAL_AUTH_BYPASS", False)
    public_request_rate_limiter._requests.clear()
    assert any(dep.dependency is public_request_rate_limiter for dep in exports_route.router.dependencies)

    app = create_app()
    client = TestClient(app)

    trip_id = uuid.uuid4()
    artifact_id = uuid.uuid4()
    assert client.post(f"/api/v1/trips/{trip_id}/exports", json={"trip_version": 1}).status_code == 401
    assert client.get(f"/api/v1/artifacts/{artifact_id}").status_code == 401

    public_request_rate_limiter._requests.clear()
    monkeypatch.setattr(settings, "PUBLIC_RATE_LIMIT_REQUESTS", 1)
    assert client.get(f"/api/v1/artifacts/{artifact_id}").status_code == 401
    assert client.get(f"/api/v1/artifacts/{artifact_id}").status_code == 429
    public_request_rate_limiter._requests.clear()
