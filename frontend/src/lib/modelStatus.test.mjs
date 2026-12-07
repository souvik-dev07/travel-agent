import assert from "node:assert/strict";
import test from "node:test";

import {
  buildModelStatusDisplay,
  formatCompletedModelUsed,
  sanitizeItineraryModelStatus,
} from "./modelStatus.ts";

test("selected Gemini and OpenRouter statuses format cleanly for the dashboard header", () => {
  const geminiStatus = sanitizeItineraryModelStatus({
    status: "selected",
    provider: "gemini",
    model: "gemini-2.5-flash",
    is_dynamic_alias: false,
    scope: "api_and_local_worker",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
  });
  const geminiDisplay = buildModelStatusDisplay({
    apiStatus: "connected",
    modelStatus: geminiStatus,
  });
  assert.equal(geminiDisplay.state, "selected");
  assert.equal(geminiDisplay.badgeText, "Google AI Studio · gemini-2.5-flash");
  assert.equal(geminiDisplay.scopeTag, null);
  assert.equal(geminiDisplay.completedRunLabel, null);

  const openrouterStatus = sanitizeItineraryModelStatus({
    status: "selected",
    provider: "openrouter",
    model: "qwen/qwen3-next:free",
    is_dynamic_alias: false,
    scope: "api_process_only",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
  });
  const openrouterDisplay = buildModelStatusDisplay({
    apiStatus: "connected",
    modelStatus: openrouterStatus,
  });
  assert.equal(openrouterDisplay.state, "selected");
  assert.equal(openrouterDisplay.badgeText, "OpenRouter · qwen/qwen3-next:free");
  assert.equal(openrouterDisplay.scopeTag, "API");
  assert.match(openrouterDisplay.tooltip, /background worker containers select their own runtime model/i);
});

test("degraded, checking, and unavailable endpoints never show a candidate model", () => {
  // Even if malformed response includes candidate model while degraded, sanitizer strips it
  const degradedSanitized = sanitizeItineraryModelStatus({
    status: "degraded",
    provider: "gemini",
    model: "gemini-bad-candidate",
    is_dynamic_alias: false,
    scope: "api_and_local_worker",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
  });
  assert.deepEqual(degradedSanitized, {
    status: "degraded",
    provider: null,
    model: null,
    is_dynamic_alias: false,
    scope: "api_and_local_worker",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
  });

  const degradedDisplay = buildModelStatusDisplay({
    apiStatus: "connected",
    modelStatus: degradedSanitized,
  });
  assert.equal(degradedDisplay.state, "degraded");
  assert.equal(degradedDisplay.badgeText, "Model Degraded");
  assert.equal(degradedDisplay.badgeText.includes("gemini-bad-candidate"), false);

  const checkingDisplay = buildModelStatusDisplay({
    apiStatus: "checking",
    modelStatus: null,
  });
  assert.equal(checkingDisplay.state, "checking");
  assert.equal(checkingDisplay.badgeText, "Checking model...");

  const offlineDisplay = buildModelStatusDisplay({
    apiStatus: "offline",
    modelStatus: null,
  });
  assert.equal(offlineDisplay.state, "unavailable");
  assert.equal(offlineDisplay.badgeText, "Model Unavailable");
});

test("completed itinerary model_used is displayed separately from startup selection", () => {
  const startup = sanitizeItineraryModelStatus({
    status: "selected",
    provider: "openrouter",
    model: "openrouter/free",
    is_dynamic_alias: true,
    scope: "api_process_only",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
  });

  const display = buildModelStatusDisplay({
    apiStatus: "connected",
    modelStatus: startup,
    completedModelUsed: "openrouter:qwen/qwen3-coder:free",
  });

  assert.equal(display.badgeText, "OpenRouter · openrouter/free");
  assert.equal(display.completedRunLabel, "Last run: OpenRouter · qwen/qwen3-coder:free");
  assert.equal(formatCompletedModelUsed("gemini-2.5-flash"), "Google AI Studio · gemini-2.5-flash");
  assert.equal(
    formatCompletedModelUsed("nvidia_nim:meta/llama-3.3-70b-instruct"),
    "NVIDIA NIM · meta/llama-3.3-70b-instruct"
  );
});

test("NVIDIA NIM selected status formats cleanly and never exposes credentials", () => {
  const nimStatus = sanitizeItineraryModelStatus({
    status: "selected",
    provider: "nvidia_nim",
    model: "meta/llama-3.3-70b-instruct",
    is_dynamic_alias: false,
    scope: "api_and_local_worker",
    credentials_configured: true,
    last_checked_at: "2026-12-04T12:15:00Z",
    api_key: "test-nim-secret-do-not-render",
  });
  assert.ok(nimStatus);
  assert.equal("api_key" in nimStatus, false);

  const nimDisplay = buildModelStatusDisplay({
    apiStatus: "connected",
    modelStatus: nimStatus,
    completedModelUsed: "nvidia_nim:meta/llama-3.3-70b-instruct",
  });
  assert.equal(nimDisplay.state, "selected");
  assert.equal(nimDisplay.badgeText, "NVIDIA NIM · meta/llama-3.3-70b-instruct");
  assert.equal(nimDisplay.completedRunLabel, "Last run: NVIDIA NIM · meta/llama-3.3-70b-instruct");
  assert.equal(JSON.stringify(nimDisplay).includes("test-nim-secret-do-not-render"), false);
});

test("sanitizeItineraryModelStatus strips unexpected credential or error fields", () => {
  const secretKey = "AIzaSySecretCredentialValue123";
  const secretErr = "Traceback secret bearer or-secret-token";
  const sanitized = sanitizeItineraryModelStatus({
    status: "selected",
    provider: "gemini",
    model: "gemini-2.5-flash",
    is_dynamic_alias: false,
    scope: "api_and_local_worker",
    credentials_configured: true,
    last_checked_at: "2026-12-04T11:30:00Z",
    api_key: secretKey,
    masked_key: "AIza...123",
    error: secretErr,
    config_fingerprint: "deadbeef1234",
  });

  assert.ok(sanitized);
  assert.deepEqual(Object.keys(sanitized).sort(), [
    "credentials_configured",
    "is_dynamic_alias",
    "last_checked_at",
    "model",
    "provider",
    "scope",
    "status",
  ]);
  const serialized = JSON.stringify({
    sanitized,
    display: buildModelStatusDisplay({ apiStatus: "connected", modelStatus: sanitized }),
  });
  assert.equal(serialized.includes(secretKey), false);
  assert.equal(serialized.includes(secretErr), false);
  assert.equal(serialized.includes("AIza"), false);
  assert.equal(serialized.includes("deadbeef1234"), false);
});
