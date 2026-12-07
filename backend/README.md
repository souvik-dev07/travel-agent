# Travel Planning Platform — Backend

Python 3.12 modular backend built around FastAPI, LangGraph workflows, PostgreSQL/PostGIS persistence, and SAM-packaged serverless workers.

## Structure

```text
main.py                       # Top-level local FastAPI entrypoint
src/
  config/                     # Pydantic Settings, async DB engine/session, AWS helpers
  contracts/                  # Pure Pydantic domain contracts (trips, jobs, evidence, browser, decision, media, routing, money, artifacts)
  middleware/                 # RS256 JWKS auth dependency & process-local rate limiter
  workflows/
    media_locations/          # LangGraph workflow for direct media location analysis
    route_optimizer/          # LangGraph workflow for multi-stop route optimization
  functions/
    api/                      # FastAPI app, ASGI handler, routes/, repositories, services, schemas
    orchestrator/             # Durable execution engine, outbox relay, worker fencing, places, evidence, decision, trip_planner graph
    evidence_collector/       # SerpAPI & Scrapling evidence worker, SQS consumer, SAM packaging
    browser/                  # Playwright browser escalation worker, SSRF egress controls, SQS consumer, SAM packaging
    decision_router/          # Remote LAYA HTTP client, wire schemas, sanitization, fixtures
    optimizer/                # OR-Tools solver, OSRM & Google Routes v2 adapters, constraints, costs, /api/v1/optimizer/route
    media_extractor/          # Bounded media downloads, FFmpeg frame/audio extraction, SAM template
    media_analyzer/           # YouTube captions, AWS Textract OCR, async AWS Transcribe, Nominatim geocoding
    lambda_packaging.py       # Docker-backed Linux x86_64 Lambda dependency builder for Windows
infrastructure/migrations/    # Alembic + PostGIS schema migrations
tests/
  unit/                       # Fast unit tests and contract/policy suites
  integration/                # Async PostgreSQL, PostGIS, and worker lifecycle tests
  e2e/                        # Public API composition and route Phase 8 E2E tests
```

## Setup & Commands

```bash
# Sync runtime and dev dependencies
uv sync --dev

# Run local FastAPI server
uv run python main.py
# or:
uv run uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# Run tests
uv run pytest -v

# Run linting & type checks
uv run ruff check .
uv run mypy src

# Run database migrations
uv run alembic upgrade head
```

## Public API and Composition

The public API accepts durable jobs through the transactional outbox. Submit an
`Idempotency-Key` header to each job-acceptance endpoint:

```text
POST /api/v1/trips
GET  /api/v1/trips/{trip_id}
POST /api/v1/trips/{trip_id}/brief
POST /api/v1/trips/{trip_id}/plans
POST /api/v1/discovery/media
POST /api/v1/optimization/routes
GET  /api/v1/jobs/{job_id}
POST /api/v1/jobs/{job_id}/cancel
GET  /api/v1/jobs/{job_id}/events
```

Additional registered API routes include `GET /health`, `GET /api/v1/auth/me`,
`POST /api/v1/trips/{trip_id}/exports`, `GET /api/v1/artifacts/{artifact_id}`,
`GET /api/v1/artifacts/{artifact_id}/download`, `GET /api/v1/benchmarks`,
`POST /api/v1/support/inquiries`, and `POST /api/v1/optimizer/route`.
`GET /api/v1/media/location/{job_id}` and `GET /api/v1/media/candidates/{job_id}/explain`
are wired in `src/functions/api/routes/v1/media.py` and currently return HTTP `501`
pending media result persistence (poll `GET /api/v1/jobs/{job_id}` instead).

Job requests select products explicitly with `products` (`media`, `travel`,
`route`) in that order. Unselected products are not run. Travel and job access
are scoped to the verified token subject; client-supplied trip owners are not
accepted. Bearer tokens must be RS256-signed and pass JWKS, issuer, audience,
subject, issued-at, and expiry validation.

For local development only, `LOCAL_AUTH_BYPASS=true` allows requests without a
token and maps them to one fixed local development user. The backend rejects
this setting unless `ENVIRONMENT=local`. To use it through the frontend proxy,
set the same flag in the frontend development environment. The dashboard warns
when this mode is active. Never enable it on a shared or publicly reachable
backend; leave it unset (or false) for staging and production.

Set `CORS_ALLOWED_ORIGINS` to a JSON array of trusted browser origins. The
included request limiter is process-local; configure an API Gateway/WAF or
shared rate-limit service for distributed production enforcement. The public
API `handler` (`src/functions/api/handler.py`) is an ASGI application entrypoint
and requires an ASGI-capable deployment adapter.

## Media and routing providers

Media discovery accepts public YouTube watch URLs through captions first using
`youtube-transcript-api`; it does not download YouTube video. When the free
caption lookup succeeds, no external transcript API is called. If
`youtube-transcript-api` is blocked or cannot retrieve captions and
`TRANSCRIPT_API_KEY` is configured on the server, the backend optionally falls
back to TranscriptAPI (`TRANSCRIPT_API_BASE_URL`, credit-based: zero-credit
`/api/v2/youtube/info` preflight, `/api/v2/youtube/transcript` at 1 credit, and
`/api/v2/youtube/video/metadata` at 1 credit only on `404/no_captions`). Leave
`TRANSCRIPT_API_KEY` blank to keep YouTube discovery strictly free. Caption,
title, and description text alone are text-only evidence and produce
unverified location candidates; independent visual/OCR corroboration is still
required before a place is marked verified. Direct image/audio/video file URLs
remain supported separately.
Configure `MEDIA_ALLOWED_HOSTS` as a JSON list of exact trusted hostnames for
those direct downloads (for example, `i.ytimg.com` allows direct thumbnail
image files only, not YouTube video-frame extraction, and normal Instagram post
pages are HTML and are not scraped or supported as direct media). Downloads
reject redirects, non-public DNS results, non-media content types, and files
over 50 MiB. The local runtime also needs FFmpeg for direct video/audio
containers; still images do not require it.

For local offline OCR and audio transcription without paid AWS services, set
`MEDIA_ANALYSIS_PROVIDER=free` and install the optional dependencies with
`uv sync --extra media-local` (`rapidocr-onnxruntime` and `faster-whisper`, or
`uv sync --all-extras` to preserve dev/browser packages).
YouTube caption discovery continues to work in `"free"` mode without those
extras. Direct file uploads (`POST /api/v1/discovery/media/upload`, 50 MiB limit
with automatic temp-file cleanup) support downloaded clips, audio, and images
from YouTube, Instagram, or Facebook; video and audio containers require
`ffmpeg` and `ffprobe` on `PATH`, while still-image uploads do not require
FFmpeg. If external LLM extractors (Gemini/OpenRouter/NIM) fail or rate-limit,
locally extracted OCR/transcript clues are preserved with a degraded extraction
status rather than switching to AWS.
For deployed AWS analysis, set `MEDIA_ANALYSIS_PROVIDER=aws`, configure
`AWS_MEDIA_BUCKET`, and grant the backend's IAM role the required Textract,
Transcribe, and S3 permissions (`aws` fails explicitly without credentials and
never falls back silently to `free` or `mock`). AWS Transcribe needs to read
the uploaded audio and write its transcript to that bucket. Set a short S3
lifecycle policy for the `media-analysis/` prefix because media artifacts may
contain personal data.
Local `mock` mode never fabricates transcript text or verified places.

Route optimization supports `ROUTING_PROVIDER=osrm` (the default, calling
`OSRM_BASE_URL` for driving/foot matrices and route geometries) and
`ROUTING_PROVIDER=google`. Google routing requires `GOOGLE_MAPS_API_KEY` with
the Google Routes API v2 (`computeRouteMatrix` and `computeRoutes`) enabled for
the associated project. Matrix calls are chunked to stay within the provider's
per-request element limit; billing and quota limits are owned by the configured
Google Cloud project.

To resolve observed media clues with public OpenStreetMap Nominatim, set
`MEDIA_GEOCODER_PROVIDER=nominatim` and provide an identifying
`NOMINATIM_USER_AGENT` with a real project contact address.
`NOMINATIM_COUNTRY_CODES` defaults to `in` for India-first lookups; set it to
an empty string (`""`) to omit the `countrycodes` query parameter for
worldwide lookups. The adapter limits requests to one per second and caches
results in process memory. That cache and limiter are not shared across
replicas; use a single controlled service or provide a shared-cache/rate-limit
layer before production use of the public Nominatim service.

YouTube URLs retrieve public captions via `youtube-transcript-api` first (with
optional `TRANSCRIPT_API_KEY` fallback) and also fetch free YouTube oEmbed
metadata (`title`, `author_name`, `thumbnail_url`) with no API key so captionless
videos can still surface title and thumbnail clues. When exact `"i.ytimg.com"`
is present in `MEDIA_ALLOWED_HOSTS`, at most one HTTPS thumbnail per video is
downloaded under the standard SSRF/size/content-type/image-decoding guards and
passed as a single `ExtractedFrame(frame_source="thumbnail")` to OCR; thumbnail
OCR, title metadata, and captions share the dependent text/audio modality so
they cannot self-corroborate into a `"verified"` place without independent
video-frame OCR or visual evidence.

Integrated media-to-trip planning accepts `POST /api/v1/discovery/media` with
`products: ["media", "travel"]` (and optionally `"route"`) plus either an owned
`trip_id` or a destination-less `trip_seed` (`origin_name`, coordinates, dates,
travelers, and transport mode). When media discovery yields unambiguous stops
without independent OCR/visual corroboration, planning proceeds using those
chronologically ordered stops marked `destination_source="media_inferred"`
(never promoted to `"verified"`). If the free-capable LLM place extractor is
unconfigured or temporarily rate-limited, a deterministic named-landmark and
city phrase extractor still proposes geocodable candidates without hallucinating.
When candidates are missing, conflicting, or overly ambiguous, execution pauses
as `PARTIAL` with `planning_state="needs_destination_selection"` and granular
diagnostic reasons (`no_captions`, `no_place_clues`, `geocoder_unconfigured`,
`no_geocoder_match`, `conflicting_candidates`, `ambiguous_candidates`) so the
user can pick candidates or enter stops manually.

Production settings (`ENVIRONMENT=production`) reject the local provider defaults
and require `MEDIA_ALLOWED_HOSTS`, `MEDIA_ANALYSIS_PROVIDER=aws`,
`AWS_MEDIA_BUCKET`, `MEDIA_GEOCODER_PROVIDER=nominatim`, `NOMINATIM_USER_AGENT`,
and `GOOGLE_MAPS_API_KEY` (when `ROUTING_PROVIDER=google`). These checks do not
prove that external credentials, IAM permissions, provider quotas, or DNS
allowlist entries are valid; verify those in the target environment.

The composition E2E tests mock product graph boundaries to verify product
selection and ordering. They are contract tests, not proof of live product
flows. AWS cold-start, memory, latency, distributed rate limiting, full
failure-injection, and free-tier measurements remain deployment gates.

## Lambda Packaging

On Windows, Docker Desktop must be running with Linux containers enabled to build
the Linux-compatible evidence collector and browser Lambda artifacts:

```bash
uv run python -m functions.evidence_collector.packaging
uv run python -m functions.browser.packaging
```

The browser packaging command downloads the pinned Sparticuz Chromium layer into
`build/layers` when it is missing, then verifies its SHA256 before extracting or
using it. The generated `build` artifacts are local and are not committed.

The media extractor SAM template is
`src/functions/media_extractor/template.yaml`. It expects the static x86_64
layer at `build/ffmpeg/ffmpeg-layer` and attaches it to the
`MediaExtractorFunction`. Deploy it with:

```bash
sam build --template-file src/functions/media_extractor/template.yaml
sam deploy --guided
```

The layer must contain executable `bin/ffmpeg` and `bin/ffprobe` files.

The same SAM template also deploys `MediaAnalyzerFunction`, a separate
AWS-backed Phase 10 worker. It provisions a private, encrypted S3 bucket for
temporary Transcribe input/output and grants only the analyzer role's
Textract, Transcribe, and `media-analysis/*` S3 permissions. Build and deploy
the complete stack with:

```bash
sam build --use-container --template-file src/functions/media_extractor/template.yaml
sam deploy --guided --template-file .aws-sam/build/template.yaml
```

The analyzer event may include `frame_images_b64` and `audio_bytes_b64`.
Transcribe temporary objects are deleted after completion, failure, or timeout.
The target AWS account must have Textract and Transcribe enabled; an AWS
`SubscriptionRequiredException` is an account-service activation issue, not a
missing application permission.
