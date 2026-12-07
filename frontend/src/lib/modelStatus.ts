export type ItineraryModelState = "checking" | "selected" | "degraded" | "unavailable";
export type ItineraryModelProvider = "gemini" | "openrouter" | "nvidia_nim";
export type ItineraryModelScope = "api_and_local_worker" | "api_process_only";

export interface ItineraryModelStatus {
  status: ItineraryModelState;
  provider: ItineraryModelProvider | null;
  model: string | null;
  is_dynamic_alias: boolean;
  scope: ItineraryModelScope;
  credentials_configured: boolean;
  last_checked_at: string | null;
}

export interface ModelStatusDisplay {
  state: ItineraryModelState;
  badgeText: string;
  scopeTag: string | null;
  tooltip: string;
  completedRunLabel: string | null;
}

const VALID_STATES = new Set<ItineraryModelState>(["checking", "selected", "degraded", "unavailable"]);
const VALID_PROVIDERS = new Set<ItineraryModelProvider>(["gemini", "openrouter", "nvidia_nim"]);
const VALID_SCOPES = new Set<ItineraryModelScope>(["api_and_local_worker", "api_process_only"]);
const SAFE_MODEL_ID_PATTERN = /^[a-zA-Z0-9._:/-]{1,120}$/;

function sanitizeModelId(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_MODEL_ID_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) {
    return null;
  }
  return Number.isNaN(Date.parse(trimmed)) ? null : trimmed;
}

export function sanitizeItineraryModelStatus(raw: unknown): ItineraryModelStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const rawStatus = record.status;
  if (typeof rawStatus !== "string" || !VALID_STATES.has(rawStatus as ItineraryModelState)) {
    return null;
  }
  const status = rawStatus as ItineraryModelState;

  const rawScope = record.scope;
  const scope: ItineraryModelScope =
    typeof rawScope === "string" && VALID_SCOPES.has(rawScope as ItineraryModelScope)
      ? (rawScope as ItineraryModelScope)
      : "api_process_only";

  const credentialsConfigured = Boolean(record.credentials_configured);
  const lastCheckedAt = sanitizeTimestamp(record.last_checked_at);

  let provider: ItineraryModelProvider | null = null;
  let model: string | null = null;
  let isDynamicAlias = false;

  if (status === "selected") {
    const rawProvider = record.provider;
    if (
      typeof rawProvider === "string" &&
      VALID_PROVIDERS.has(rawProvider as ItineraryModelProvider)
    ) {
      provider = rawProvider as ItineraryModelProvider;
    }
    model = sanitizeModelId(record.model);
    if (!provider || !model) {
      return {
        status: credentialsConfigured ? "degraded" : "unavailable",
        provider: null,
        model: null,
        is_dynamic_alias: false,
        scope,
        credentials_configured: credentialsConfigured,
        last_checked_at: lastCheckedAt,
      };
    }
    isDynamicAlias = Boolean(record.is_dynamic_alias);
  }

  return {
    status,
    provider,
    model,
    is_dynamic_alias: isDynamicAlias,
    scope,
    credentials_configured: credentialsConfigured,
    last_checked_at: lastCheckedAt,
  };
}

export function formatProviderLabel(provider: ItineraryModelProvider | null): string {
  if (provider === "gemini") {
    return "Google AI Studio";
  }
  if (provider === "openrouter") {
    return "OpenRouter";
  }
  if (provider === "nvidia_nim") {
    return "NVIDIA NIM";
  }
  return "Unavailable";
}

export function formatCompletedModelUsed(modelUsed: string | null | undefined): string | null {
  const safe = sanitizeModelId(modelUsed);
  if (!safe) {
    return null;
  }
  const lower = safe.toLowerCase();
  if (lower.startsWith("openrouter:")) {
    const inner = safe.slice("openrouter:".length).trim();
    return inner ? `OpenRouter · ${inner}` : "OpenRouter";
  }
  if (lower.startsWith("nvidia_nim:")) {
    const inner = safe.slice("nvidia_nim:".length).trim();
    return inner ? `NVIDIA NIM · ${inner}` : "NVIDIA NIM";
  }
  return `Google AI Studio · ${safe}`;
}

export function buildModelStatusDisplay(params: {
  apiStatus: "offline" | "connected" | "checking";
  modelStatus: ItineraryModelStatus | null;
  completedModelUsed?: string | null;
}): ModelStatusDisplay {
  const completedLabel = formatCompletedModelUsed(params.completedModelUsed);
  const completedRunLabel = completedLabel ? `Last run: ${completedLabel}` : null;

  if (params.apiStatus === "checking" && params.modelStatus === null) {
    return {
      state: "checking",
      badgeText: "Checking model...",
      scopeTag: null,
      tooltip: "Checking itinerary synthesis model selection status.",
      completedRunLabel,
    };
  }

  if (params.apiStatus === "offline" || params.modelStatus === null) {
    return {
      state: "unavailable",
      badgeText: "Model Unavailable",
      scopeTag: null,
      tooltip: "Model selection status is unavailable because the backend health endpoint could not be reached.",
      completedRunLabel,
    };
  }

  const ms = params.modelStatus;
  const scopeTag = ms.scope === "api_process_only" ? "API" : null;
  const scopeNote =
    ms.scope === "api_and_local_worker"
      ? "Reported by this API process and its in-process local worker."
      : "Reported by the API process; background worker containers select their own runtime model.";
  const checkedNote = ms.last_checked_at ? ` Last checked: ${ms.last_checked_at}.` : "";

  if (ms.status === "selected" && ms.provider && ms.model) {
    const providerLabel = formatProviderLabel(ms.provider);
    const aliasHint = ms.is_dynamic_alias ? " (dynamic router)" : "";
    return {
      state: "selected",
      badgeText: `${providerLabel} · ${ms.model}`,
      scopeTag,
      tooltip: `Selected model: ${providerLabel} · ${ms.model}${aliasHint}. ${scopeNote}${checkedNote}`,
      completedRunLabel,
    };
  }

  if (ms.status === "checking") {
    return {
      state: "checking",
      badgeText: "Checking model...",
      scopeTag,
      tooltip: `Startup model probe is currently running. ${scopeNote}`,
      completedRunLabel,
    };
  }

  if (ms.status === "degraded") {
    return {
      state: "degraded",
      badgeText: "Model Degraded",
      scopeTag,
      tooltip: `No active synthesis model selected after startup/runtime failure; runtime failover will retry when triggered. ${scopeNote}${checkedNote}`,
      completedRunLabel,
    };
  }

  return {
    state: "unavailable",
    badgeText: "Model Unavailable",
    scopeTag,
    tooltip: ms.credentials_configured
      ? `No synthesis model has been selected yet. ${scopeNote}`
      : `Synthesis credentials are not configured on the backend. ${scopeNote}`,
    completedRunLabel,
  };
}
