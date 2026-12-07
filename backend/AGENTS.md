# Backend

## Overview

FastAPI modular monolith and asynchronous background workers for SWENA on the `Marjukur` branch. Handles explicit product composition (`media`, `travel`, `route`), durable workflow orchestration, evidence collection and browser escalation, remote LAYA decision routing, media extraction and analysis, OR Tools route optimization, deterministic financial calculations, and official merchant handoffs.

## Key files

| File | Owns |
|---|---|
| `main.py` | Top level application entrypoint for local development |
| `src/functions/api/app.py` | FastAPI application instance, CORS middleware, and router registration |
| `src/functions/api/handler.py` | ASGI entrypoint exporting `handler = app` for deployment adapters |
| `src/functions/api/routes/` | Public API routers (`auth.py`, `trips.py`, `jobs.py`, `discovery.py`, `optimization.py`, `exports.py`, `benchmarks.py`, `support.py`, `health.py`, `v1/media.py`) |
| `src/functions/api/service.py` | Idempotent job acceptance, explicit product composition, and trip context loading |
| `src/functions/api/schemas.py` | Public API request and response schemas |
| `src/middleware/auth.py` | RS256 OAuth 2.1 / OIDC JWKS validation and local-only `LOCAL_AUTH_BYPASS` |
| `src/middleware/rate_limit.py` | Process-local sliding-window public request rate limiter |
| `src/config/config.py` | Environment configuration and startup validation using Pydantic Settings |
| `src/contracts/money.py` | Strict Decimal money representation, budget lines, and zero coercion rules |
| `src/contracts/routing.py` | Typed route optimization domain contracts, matrices, legs, and restrictions |
| `src/contracts/media.py` | Typed media discovery, observation, clue, and candidate location contracts |
| `src/contracts/decision.py` | Internal decision domain models, action enums, envelope payloads, and port interfaces |
| `src/functions/optimizer/` | OR Tools routing/scheduling solver (`solver.py`), OSRM & Google Routes API v2 adapters (`routing.py`), `constraints.py`, `costs.py`, `service.py`, and `handler.py` (`/api/v1/optimizer/route`) |
| `src/workflows/route_optimizer/` | LangGraph route optimizer workflow (`geocode` -> `routing_matrix` -> `constraints` -> `solver` -> `validation`) |
| `src/functions/media_extractor/` | Bounded media downloads (`download.py`), FFmpeg frame/audio extraction (`frames.py`, `audio.py`), direct upload staging (`upload.py`), `service.py`, `handler.py`, and `template.yaml` (SAM stack for `MediaExtractorFunction` & `MediaAnalyzerFunction`) |
| `src/functions/media_analyzer/` | YouTube public captions, oEmbed metadata & single-thumbnail OCR (`youtube.py`), local free RapidOCR & faster-whisper (`local.py`), entity extraction (`entity_extractor.py`), media-to-trip bridge (`planner_bridge.py`), AWS Textract OCR & async Transcribe (`aws.py`, `ocr.py`, `transcription.py`), `scene_filter.py`, Nominatim geocoding (`geocoding.py`), `graph.py`, `service.py`, and `lambda_handler.py` |
| `src/workflows/media_locations/` | Checkpoint-safe LangGraph workflow for direct media location analysis |
| `src/functions/evidence_collector/` | Evidence collection, immutable observation snapshots, fixture adapters, and SQS consumer |
| `src/functions/evidence_collector/scrape.py` | Scrapling adapter for web evidence retrieval |
| `src/functions/evidence_collector/packaging.py` | Standalone Lambda packaging, dependency inclusive artifact builder, and clean environment verification |
| `src/functions/orchestrator/execution/` | Orchestrator execution engine, worker fencing, outbox relay, lease recovery, and reconciliation |
| `src/functions/orchestrator/places/` | Canonical places persistence, PostGIS geometry models, schemas, and spatial lookup |
| `src/functions/orchestrator/evidence/` | Claim models, schemas, claim evidence junction, and verification policies |
| `src/functions/browser/` | Browser escalation worker, Playwright adapter, live SSRF network controls, Scrapling parser, and fenced persistence |
| `src/functions/browser/consumer.py` | SQS consumer Lambda handler with partial batch failure reporting and deadline timeouts |
| `src/functions/browser/packaging.py` | Standalone Lambda packaging, Node runtime preservation, 185 MB function budget, and clean environment verification |
| `src/functions/decision_router/` | Remote LAYA decision router client adapter, TypeSafe Jev wire schemas, sanitization, and offline fixtures |
| `src/functions/orchestrator/decision/` | Decision policy validator, database models, canonical replay digests, and idempotent repository |
| `src/functions/lambda_packaging.py` | Shared Linux `x86_64` Lambda dependency installer using Docker `python:3.12-slim` on Windows |

## Commands

```bash
# Install dependencies (including dev tools)
uv sync --dev

# Run backend development server
uv run python main.py
# or:
uv run uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# Run tests
uv run pytest -v

# Run linter and type checker
uv run ruff check . && uv run mypy src

# Run database migrations
uv run alembic upgrade head

# Package isolated evidence collector Lambda
uv run python -m functions.evidence_collector.packaging

# Package isolated browser worker Lambda
uv run python -m functions.browser.packaging

# Build media extractor & analyzer SAM stack (requires build/ffmpeg/ffmpeg-layer)
sam build --use-container --template-file src/functions/media_extractor/template.yaml
```

## Conventions

- Use Python 3.12 with `uv` as the package manager.
- Money values must use `Decimal` and the `Money` value object. Never use floating point numbers for currency.
- Unknown expenses such as unquoted tolls must stay explicit unknowns with an unknown reason. Never coerce unknown costs to zero.
- PostgreSQL with PostGIS is the single source of truth for trips, versions, and jobs.
- Validate incoming Bearer tokens as RS256 JWTs using SWYRA Auth JWKS (`AUTH_ISSUER`, `JWKS_URL`, `CLIENT_ID`, requiring `exp`, `iat`, `sub`). Reject client-supplied owner identifiers. `LOCAL_AUTH_BYPASS=true` is strictly rejected unless `ENVIRONMENT=local`.
- Public job acceptance endpoints (`POST /api/v1/trips/{trip_id}/plans`, `POST /api/v1/discovery/media`, `POST /api/v1/optimization/routes`) require an `Idempotency-Key` header and execute only the explicitly selected `products` (`media`, `travel`, `route` in order).
- Route solving uses OR Tools for stop sequencing; `ROUTING_PROVIDER` defaults to `osrm` (`OSRM_BASE_URL`) and supports `google` (Google Routes API v2 `computeRouteMatrix` and `computeRoutes` with `GOOGLE_MAPS_API_KEY`, chunked to stay within per-request element limits).
- Media discovery supports public YouTube watch URLs via captions (with optional `TRANSCRIPT_API_KEY` fallback), free oEmbed metadata, and optional single-thumbnail OCR (`i.ytimg.com`), plus direct image/audio/video URLs from exact hostnames in `MEDIA_ALLOWED_HOSTS` (rejecting redirects, non-public DNS targets, non-media content types, and payloads over 50 MiB) and direct uploads via `POST /api/v1/discovery/media/upload` (50 MiB cap). `MEDIA_ANALYSIS_PROVIDER` supports `mock`, `free` (local RapidOCR & faster-whisper via `uv sync --extra media-local`, plus `ffmpeg`/`ffprobe` on `PATH` for video/audio), and `aws` (Textract + async Transcribe via `AWS_MEDIA_BUCKET`). `MEDIA_GEOCODER_PROVIDER` supports `none` and `nominatim` (1 req/s rate limit with `NOMINATIM_USER_AGENT`).
- `Settings` enforces fail-fast validation when `ENVIRONMENT=production`, requiring `MEDIA_ALLOWED_HOSTS`, `MEDIA_ANALYSIS_PROVIDER=aws`, `AWS_MEDIA_BUCKET`, `MEDIA_GEOCODER_PROVIDER=nominatim`, `NOMINATIM_USER_AGENT`, and `GOOGLE_MAPS_API_KEY` (when `ROUTING_PROVIDER=google`).
- Orchestrator operations enforce parent first lock ordering (executions then tasks) and savepoint transaction isolation on fencing mutations.
- Source observations in PostgreSQL are write once and immutable, keyed by `(execution_id, canonical_url, content_hash)` with zero in place mutations.
- Evidence collection and worker fencing commit atomically in transaction 4; any failure rolls back staged observations cleanly.
- Canonical places persist reviewed public identity with PostGIS Point geometry and GiST spatial indexes.
- Claims link to source observations through claim evidence and preserve contradictory assertions as conflicted without overwriting.
- Offline tests use explicit fixture adapter injection; production runtime path constructs live SerpApi and Scrapling adapters with missing credentials producing explicit unavailable records.
- On Windows, building Linux `x86_64` Lambda artifacts (`functions.evidence_collector.packaging`, `functions.browser.packaging`) uses `src/functions/lambda_packaging.py` and requires Docker Desktop with Linux containers enabled.
- Evidence collector packages independently into an isolated Lambda artifact under 50 MB compressed and 250 MB uncompressed, excluding orchestrator, optimizer, and heavy third party libraries.
- Browser worker packages independently into an isolated Lambda artifact preserving Node runtime under 185 MB function unpacked, 70 MB compressed intended for S3 deployment bucket staging, and 250 MB combined with external Sparticuz Chromium layer (64.50 MB); layer Brotli archives decompress to `/tmp/chromium` at startup via bundled Node runtime.
- Media extractor and AWS-backed media analyzer deploy via `src/functions/media_extractor/template.yaml` (`MediaExtractorFunction` with the `build/ffmpeg/ffmpeg-layer` FFmpeg layer, plus `MediaAnalyzerFunction` with a private encrypted S3 bucket for temporary Transcribe objects).
- Orchestrator modules must not import evidence collector business code; task dispatch routes via dedicated SQS queues.
- Browser escalation worker handles evidence extraction and rendering only; booking, payment, and transaction automation remain deferred.
- Browser navigation enforces pre navigation DNS screening, `SecureEgressProxy` socket connection binding to validated IP literals defeating DNS rebinding, in flight route interception against private and metadata IPs, Service Worker blocking, and WebSocket elimination.
- Remote LAYA model is served from Kaggle through Cloudflare tunnel.
- Decision router imports only `contracts.decision`, `config.config`, standard library, `httpx`, and `pydantic`, with zero database models or orchestrator dependencies.
- Remote LAYA decision client enforces cumulative retry deadlines, exponential backoff for 5xx errors, immediate failure on 4xx responses, and context PII sanitization.
- Decision policy validator enforces four point revalidation for result reuse (matching phase, context version, policy version, active eligible choices) and deterministic fallback on errors, timeouts, or low confidence (< 0.700).
- Evidence routing validates required destination identity, canonical coordinates within 100 km, and substantive persisted sources; database query failures fail closed without falling back to unpersisted task outputs, and stale state flags cannot override authoritative validation.
- LangGraph evidence routing node records chronological decision envelopes in `laya_decisions` table and executes between candidate discovery and dynamic evidence escalation.
- Trip planner workflow compiles with an interrupt before `await_evidence_results`, resuming back to `route_evidence_decision` once completed task results or persisted source observations arrive.

## Gotchas

- The startup command in root `../start.sh` references `travel.runtime.fastapi.app:app`, which does not exist in `src`. Run `uv run python main.py` or `functions.api.app:app` instead.
- `GET /api/v1/media/location/{job_id}` and `GET /api/v1/media/candidates/{job_id}/explain` currently return HTTP `501` until media result persistence is implemented; poll `GET /api/v1/jobs/{job_id}` instead.
- Both `src/middleware/rate_limit.py` and the Nominatim geocoder cache/1 req/s rate limiter are process-local and not shared across replicas.
- Budget summaries marked complete require all line items to have known amounts. A single unknown item marks the whole budget incomplete.
- Do not import worker implementations across different function folders.
