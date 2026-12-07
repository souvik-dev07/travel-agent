import type {
  GeoJsonFeature,
  OptimizationJobStatus,
  RouteMapGeoJsonResponse,
  RouteOptimizationRequestPayload,
  RouteStatus,
} from "@/types/routing";

const ACTIVE_JOB_STATUSES = new Set<OptimizationJobStatus>([
  "CREATED",
  "PENDING",
  "RUNNING",
  "WAITING_TASKS",
  "WAITING_USER",
]);

const RECOGNIZED_JOB_STATUSES = new Set<OptimizationJobStatus>([
  "CREATED",
  "PENDING",
  "RUNNING",
  "WAITING_TASKS",
  "WAITING_USER",
  "SUCCEEDED",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
]);

const NON_RETRYABLE_POLL_STATUS_CODES = new Set([400, 401, 403, 404, 422]);

const TERMINAL_JOB_STATUSES = new Set<string>(["SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"]);

/**
 * Returns true if the job status is terminal and cannot advance on further polling.
 */
export function isTerminalRouteJobStatus(status: string): boolean {
  return TERMINAL_JOB_STATUSES.has(status);
}

const MISSING_GEOMETRY_NOTICE =
  "Road polyline geometry was not returned by the routing provider; stops and metrics are displayed without a drawn road path.";
const INVALID_GEOMETRY_NOTICE =
  "Road geometry from the routing provider was invalid and omitted; stops and metrics are displayed without a drawn road path.";

export type RouteMapConversionResult =
  | {
      ok: true;
      mapGeoJson: RouteMapGeoJsonResponse;
      hasRoadGeometry: boolean;
      geometryNotice: string | null;
    }
  | {
      ok: false;
      error: string;
    };

export type RouteJobPollInterpretation =
  | {
      kind: "active";
      status: OptimizationJobStatus;
      retryAfterSeconds: number;
    }
  | {
      kind: "succeeded";
      status: OptimizationJobStatus;
      mapGeoJson: RouteMapGeoJsonResponse;
      hasRoadGeometry: boolean;
      geometryNotice: string | null;
    }
  | {
      kind: "failed";
      status: OptimizationJobStatus;
      error: string;
    };

export type RouteJobPollAttempt =
  | RouteJobPollInterpretation
  | {
      kind: "http_error";
      statusCode: number;
      nonRetryable: boolean;
      error: string;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Converts FastAPI/Pydantic HTTP error details (string, array of validation items,
 * or single detail object) into a readable single-line message.
 */
export function formatApiError(detail: unknown, fallback: string): string {
  if (typeof detail === "string" && detail.trim()) {
    return detail.trim();
  }

  if (Array.isArray(detail)) {
    const messages = detail.flatMap((item) => {
      if (typeof item === "string" && item.trim()) {
        return [item.trim()];
      }
      if (!item || typeof item !== "object") {
        return [];
      }

      const error = item as { loc?: unknown; msg?: unknown; message?: unknown };
      const message =
        typeof error.msg === "string" && error.msg.trim()
          ? error.msg.trim()
          : typeof error.message === "string" && error.message.trim()
            ? error.message.trim()
            : "Invalid value";
      const location = Array.isArray(error.loc)
        ? error.loc
            .filter((part) => part !== "body")
            .map((part) => String(part))
            .join(".")
        : "";
      return [location ? `${location}: ${message}` : message];
    });

    if (messages.length > 0) {
      return messages.join("; ");
    }
  }

  if (detail && typeof detail === "object") {
    const record = detail as { msg?: unknown; message?: unknown; detail?: unknown };
    if (typeof record.msg === "string" && record.msg.trim()) {
      return record.msg.trim();
    }
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
    if (typeof record.detail === "string" && record.detail.trim()) {
      return record.detail.trim();
    }
  }

  return fallback;
}

/**
 * Builds the default sample RouteOptimizationRequest matching backend
 * schemas.py (RouteOptimizationRequest -> nested RouteRequest).
 */
export function buildSampleRouteOptimizationPayload(
  startDatetime: string = new Date().toISOString(),
): RouteOptimizationRequestPayload {
  return {
    products: ["route"],
    route_request: {
      origin_name: "Bengaluru MG Road Origin",
      origin_lat: 12.9716,
      origin_lng: 77.5946,
      destinations: [
        {
          name: "Mysuru Palace Heritage",
          lat: 12.3051,
          lng: 76.6551,
          stay_minutes: 60,
        },
        {
          name: "Madikeri Coorg Viewpoint",
          lat: 12.4244,
          lng: 75.7382,
          stay_minutes: 120,
        },
      ],
      start_datetime: startDatetime,
    },
  };
}

function extractValidRoadLineCoordinates(rawGeometry: unknown): {
  coordinates: [number, number][] | null;
  presentButInvalid: boolean;
} {
  if (rawGeometry == null) {
    return { coordinates: null, presentButInvalid: false };
  }
  if (!isPlainObject(rawGeometry)) {
    return { coordinates: null, presentButInvalid: true };
  }

  const geometryObj =
    rawGeometry.type === "Feature" ? rawGeometry.geometry : rawGeometry;
  if (!isPlainObject(geometryObj) || geometryObj.type !== "LineString") {
    return { coordinates: null, presentButInvalid: true };
  }

  const rawCoords = geometryObj.coordinates;
  if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
    return { coordinates: null, presentButInvalid: true };
  }

  const parsed: [number, number][] = [];
  for (const pt of rawCoords) {
    if (!Array.isArray(pt) || pt.length < 2) {
      return { coordinates: null, presentButInvalid: true };
    }
    const lon = pt[0];
    const lat = pt[1];
    if (
      typeof lon !== "number" ||
      typeof lat !== "number" ||
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return { coordinates: null, presentButInvalid: true };
    }
    parsed.push([lon, lat]);
  }

  const first = parsed[0];
  const hasDistinctPoint = parsed.some(
    ([lon, lat]) => lon !== first[0] || lat !== first[1],
  );
  if (!hasDistinctPoint) {
    return { coordinates: null, presentButInvalid: true };
  }

  return { coordinates: parsed, presentButInvalid: false };
}

/**
 * Validates a backend optimized route checkpoint object and converts it into
 * the frontend CorridorMap GeoJSON FeatureCollection contract without fabricating
 * straight-line geometry or synthetic route IDs.
 */
export function convertJobRouteToMap(rawRoute: unknown): RouteMapConversionResult {
  if (!isPlainObject(rawRoute)) {
    return { ok: false, error: "Route result payload was malformed." };
  }

  const rawStops = rawRoute.stops;
  if (!Array.isArray(rawStops) || rawStops.length === 0) {
    return { ok: false, error: "Route optimization completed, but returned no valid stops." };
  }

  const features: GeoJsonFeature[] = [];
  const lons: number[] = [];
  const lats: number[] = [];
  const stopIds: string[] = [];

  for (let idx = 0; idx < rawStops.length; idx += 1) {
    const stop = rawStops[idx];
    if (!isPlainObject(stop)) {
      return { ok: false, error: "Route optimization returned a malformed stop entry." };
    }
    const name = typeof stop.name === "string" ? stop.name.trim() : "";
    const lat = stop.latitude;
    const lng = stop.longitude;
    if (
      !name ||
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return {
        ok: false,
        error: `Route stop at index ${idx} is missing a valid name or coordinates.`,
      };
    }

    const position =
      typeof stop.position === "number" && Number.isFinite(stop.position)
        ? stop.position
        : idx;
    const stopId = `stop-${position}`;
    const stopType =
      typeof stop.stop_type === "string" && stop.stop_type.trim()
        ? stop.stop_type.trim()
        : idx === 0
          ? "ORIGIN"
          : "DESTINATION";
    const stayMinutes =
      typeof stop.stay_duration_minutes === "number" &&
      Number.isFinite(stop.stay_duration_minutes) &&
      stop.stay_duration_minutes > 0
        ? stop.stay_duration_minutes
        : 0;

    lons.push(lng);
    lats.push(lat);
    stopIds.push(stopId);

    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: {
        feature_type: "stop",
        id: stopId,
        stop_order: position,
        name,
        stop_type: stopType,
        planned_arrival_at:
          typeof stop.arrival_time === "string" && stop.arrival_time ? stop.arrival_time : null,
        planned_departure_at:
          typeof stop.departure_time === "string" && stop.departure_time
            ? stop.departure_time
            : null,
        dwell_seconds: Math.round(stayMinutes * 60),
        wait_seconds: 0,
        is_skipped: false,
        skip_reason: null,
        "marker-color":
          stopType === "PARKING_HUB" ? "#d97706" : idx === 0 ? "#10b981" : "#3b82f6",
        "marker-symbol": String(position),
      },
    });
  }

  let totalDistanceKm = 0;
  let totalLegMinutes = 0;
  if (Array.isArray(rawRoute.legs)) {
    for (const leg of rawRoute.legs) {
      if (!isPlainObject(leg)) continue;
      if (
        typeof leg.distance_km === "number" &&
        Number.isFinite(leg.distance_km) &&
        leg.distance_km >= 0
      ) {
        totalDistanceKm += leg.distance_km;
      }
      if (
        typeof leg.duration_minutes === "number" &&
        Number.isFinite(leg.duration_minutes) &&
        leg.duration_minutes >= 0
      ) {
        totalLegMinutes += leg.duration_minutes;
      }
    }
  }

  const totalDistanceM = Math.round(totalDistanceKm * 1000);
  const rawTotalMinutes =
    typeof rawRoute.total_travel_minutes === "number" &&
    Number.isFinite(rawRoute.total_travel_minutes) &&
    rawRoute.total_travel_minutes >= 0
      ? rawRoute.total_travel_minutes
      : totalLegMinutes;
  const totalTravelSeconds = Math.round(rawTotalMinutes * 60);

  const { coordinates: roadCoords, presentButInvalid } = extractValidRoadLineCoordinates(
    rawRoute.geometry_geojson,
  );
  const hasRoadGeometry = roadCoords !== null;
  let geometryNotice: string | null = null;

  if (roadCoords) {
    for (const [lon, lat] of roadCoords) {
      lons.push(lon);
      lats.push(lat);
    }

    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: roadCoords },
      properties: {
        feature_type: "leg",
        leg_order: 0,
        from_stop_id: stopIds[0] ?? "stop-0",
        to_stop_id: stopIds[stopIds.length - 1] ?? "stop-1",
        transport_mode: "DRIVE",
        distance_m: totalDistanceM,
        travel_seconds: totalTravelSeconds,
        stroke: "#3b82f6",
        "stroke-width": 4,
        "stroke-dasharray": "none",
      },
    });
  } else {
    geometryNotice = presentButInvalid ? INVALID_GEOMETRY_NOTICE : MISSING_GEOMETRY_NOTICE;
  }

  const bbox: [number, number, number, number] | null =
    lons.length > 0 && lats.length > 0
      ? [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]
      : null;

  const status: RouteStatus =
    rawRoute.is_valid === false ? "INFEASIBLE" : rawRoute.is_optimal === true ? "OPTIMAL" : "FEASIBLE";
  const solverStatus = rawRoute.is_optimal === true ? "OPTIMAL" : status;
  const fuelCost =
    typeof rawRoute.total_fuel_cost_inr === "number" &&
    Number.isFinite(rawRoute.total_fuel_cost_inr) &&
    rawRoute.total_fuel_cost_inr >= 0
      ? rawRoute.total_fuel_cost_inr.toFixed(2)
      : null;
  const diagnostics =
    typeof rawRoute.validation_message === "string" && rawRoute.validation_message.trim()
      ? [rawRoute.validation_message.trim()]
      : [];
  const warnings = geometryNotice ? [geometryNotice] : [];

  return {
    ok: true,
    hasRoadGeometry,
    geometryNotice,
    mapGeoJson: {
      type: "FeatureCollection",
      bbox,
      features,
      properties: {
        route_id: null,
        route_version: 1,
        parent_route_id: null,
        status,
        solver_status: solverStatus,
        total_distance_m: totalDistanceM,
        total_travel_seconds: totalTravelSeconds,
        fuel_cost: fuelCost,
        warnings,
        diagnostics,
      },
    },
  };
}

/**
 * Validates and interprets the backend GET /api/v1/jobs/{job_id} response shape.
 */
export function interpretRouteJobResponse(rawJob: unknown): RouteJobPollInterpretation {
  if (!isPlainObject(rawJob)) {
    return {
      kind: "failed",
      status: "FAILED",
      error: "Received an invalid job status response from the server.",
    };
  }

  const rawStatus = rawJob.status;
  if (typeof rawStatus !== "string" || !RECOGNIZED_JOB_STATUSES.has(rawStatus as OptimizationJobStatus)) {
    return {
      kind: "failed",
      status: "FAILED",
      error: "Received an unrecognized job status from the server.",
    };
  }

  const status = rawStatus as OptimizationJobStatus;
  if (typeof rawJob.job_id !== "string" || !rawJob.job_id.trim()) {
    return {
      kind: "failed",
      status: "FAILED",
      error: "Job status response is missing job_id.",
    };
  }

  if (ACTIVE_JOB_STATUSES.has(status)) {
    const retryAfterSeconds =
      typeof rawJob.retry_after_seconds === "number" &&
      Number.isFinite(rawJob.retry_after_seconds) &&
      rawJob.retry_after_seconds > 0
        ? rawJob.retry_after_seconds
        : 2;
    return {
      kind: "active",
      status,
      retryAfterSeconds,
    };
  }

  if (status === "FAILED" || status === "CANCELLED") {
    const defaultError =
      status === "CANCELLED"
        ? "Route optimization job was cancelled."
        : "Route optimization job failed during solver execution.";
    const errorMsg = isPlainObject(rawJob.error)
      ? formatApiError(rawJob.error.message ?? rawJob.error, defaultError)
      : formatApiError(rawJob.error, defaultError);
    return {
      kind: "failed",
      status,
      error: errorMsg,
    };
  }

  const routeResult = isPlainObject(rawJob.result) ? rawJob.result.route : undefined;
  if (routeResult == null) {
    return {
      kind: "failed",
      status,
      error: "Route optimization completed, but no route result was returned by the job.",
    };
  }

  const converted = convertJobRouteToMap(routeResult);
  if (!converted.ok) {
    return {
      kind: "failed",
      status,
      error: converted.error,
    };
  }

  return {
    kind: "succeeded",
    status,
    mapGeoJson: converted.mapGeoJson,
    hasRoadGeometry: converted.hasRoadGeometry,
    geometryNotice: converted.geometryNotice,
  };
}

/**
 * Submits a route optimization request via the authenticated Next.js proxy.
 */
export async function submitRouteJob(
  payload: RouteOptimizationRequestPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const idempotencyKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `route-${Date.now()}`;

  const res = await fetchImpl("/api/optimization/routes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new Error(
      formatApiError(errData.detail, `Route submission failed: HTTP ${res.status}`),
    );
  }

  const data = (await res.json()) as { job_id?: unknown };
  if (typeof data.job_id !== "string" || !data.job_id.trim()) {
    throw new Error("Route submission response did not include a valid job_id.");
  }
  return data.job_id;
}

/**
 * Polls job status once via the authenticated Next.js /api/jobs/{jobId} proxy.
 */
export async function pollRouteJobOnce(
  jobId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RouteJobPollAttempt> {
  const res = await fetchImpl(`/api/jobs/${jobId}`, {
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
    ...(signal ? { signal } : {}),
  });

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { detail?: unknown };
    return {
      kind: "http_error",
      statusCode: res.status,
      nonRetryable: NON_RETRYABLE_POLL_STATUS_CODES.has(res.status),
      error: formatApiError(errData.detail, `Job status polling failed: HTTP ${res.status}`),
    };
  }

  const data: unknown = await res.json();
  return interpretRouteJobResponse(data);
}

export type PollerTimerHandle = ReturnType<typeof setTimeout>;

export interface RouteJobPollerCallbacks {
  onStart?: (jobId: string) => void;
  onStatus?: (status: OptimizationJobStatus) => void;
  onPollingChange?: (isPolling: boolean) => void;
  onSucceeded?: (
    jobId: string,
    outcome: Extract<RouteJobPollInterpretation, { kind: "succeeded" }>,
  ) => void;
  onFailed?: (
    status: OptimizationJobStatus,
    error: string,
    options: { clearStorage: boolean },
  ) => void;
  pollOnce?: (jobId: string, signal: AbortSignal) => Promise<RouteJobPollAttempt>;
  setTimeoutFn?: (callback: () => void, delayMs: number) => PollerTimerHandle;
  clearTimeoutFn?: (handle: PollerTimerHandle) => void;
  onErrorLog?: (message: string, err: unknown) => void;
}

export interface RouteJobPoller {
  start: (jobId: string) => void;
  stop: () => void;
  getActiveJobId: () => string | null;
}

/**
 * Manages single-flight route-job polling with a monotonic generation token and
 * request abortion so Strict Mode replays, job switches, and unmounts never
 * leave duplicate or stale polling loops alive.
 */
export function createRouteJobPoller(deps: RouteJobPollerCallbacks): RouteJobPoller {
  const pollOnce =
    deps.pollOnce ?? ((id: string, signal: AbortSignal) => pollRouteJobOnce(id, fetch, signal));
  const setTimeoutFn = deps.setTimeoutFn ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id: PollerTimerHandle) => clearTimeout(id));
  const onErrorLog = deps.onErrorLog ?? ((msg: string, err: unknown) => console.error(msg, err));

  let generation = 0;
  let activeJobId: string | null = null;
  let timeoutId: PollerTimerHandle | null = null;
  let activeAbortController: AbortController | null = null;
  let pollIntervalMs = 2000;
  let consecutiveErrors = 0;

  const isCurrent = (runGen: number, runJobId: string): boolean =>
    runGen === generation && activeJobId === runJobId;

  const clearTimer = () => {
    if (timeoutId !== null) {
      clearTimeoutFn(timeoutId);
      timeoutId = null;
    }
  };

  const abortInFlight = () => {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  };

  const invalidate = () => {
    generation += 1;
    activeJobId = null;
    clearTimer();
    abortInFlight();
  };

  const stop = () => {
    invalidate();
    deps.onPollingChange?.(false);
  };

  const pollLoop = async (runJobId: string, runGen: number): Promise<void> => {
    if (!isCurrent(runGen, runJobId)) return;

    const controller = new AbortController();
    activeAbortController = controller;

    try {
      const outcome = await pollOnce(runJobId, controller.signal);
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
      if (!isCurrent(runGen, runJobId)) return;

      if (outcome.kind === "http_error") {
        if (outcome.nonRetryable) {
          invalidate();
          deps.onPollingChange?.(false);
          deps.onFailed?.("FAILED", outcome.error, { clearStorage: true });
          return;
        }
        throw new Error(outcome.error);
      }

      consecutiveErrors = 0;
      deps.onStatus?.(outcome.status);

      if (outcome.kind === "succeeded") {
        invalidate();
        deps.onPollingChange?.(false);
        deps.onSucceeded?.(runJobId, outcome);
        return;
      }

      if (outcome.kind === "failed") {
        invalidate();
        deps.onPollingChange?.(false);
        deps.onFailed?.(outcome.status, outcome.error, { clearStorage: true });
        return;
      }

      const nextDelayMs = Math.max(2000, Math.min(outcome.retryAfterSeconds * 1000, 10000));
      pollIntervalMs = nextDelayMs;
      if (!isCurrent(runGen, runJobId)) return;
      timeoutId = setTimeoutFn(() => {
        timeoutId = null;
        if (!isCurrent(runGen, runJobId)) return;
        void pollLoop(runJobId, runGen);
      }, nextDelayMs);
    } catch (err) {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
      if (!isCurrent(runGen, runJobId)) return;

      consecutiveErrors += 1;
      onErrorLog(`Polling error encountered (failure ${consecutiveErrors}):`, err);

      if (consecutiveErrors >= 5) {
        const errorMsg =
          err instanceof Error && err.message
            ? err.message
            : "Network connection lost during route optimization polling. Please retry.";
        invalidate();
        deps.onPollingChange?.(false);
        deps.onFailed?.("FAILED", errorMsg, { clearStorage: false });
        return;
      }

      pollIntervalMs = Math.min(pollIntervalMs + 1000, 5000);
      if (!isCurrent(runGen, runJobId)) return;
      timeoutId = setTimeoutFn(() => {
        timeoutId = null;
        if (!isCurrent(runGen, runJobId)) return;
        void pollLoop(runJobId, runGen);
      }, pollIntervalMs);
    }
  };

  const start = (jobId: string) => {
    invalidate();
    generation += 1;
    const runGen = generation;
    activeJobId = jobId;
    consecutiveErrors = 0;
    pollIntervalMs = 2000;
    deps.onStart?.(jobId);
    deps.onPollingChange?.(true);
    void pollLoop(jobId, runGen);
  };

  return {
    start,
    stop,
    getActiveJobId: () => activeJobId,
  };
}
