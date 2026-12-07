import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSampleRouteOptimizationPayload,
  convertJobRouteToMap,
  createRouteJobPoller,
  formatApiError,
  interpretRouteJobResponse,
  isTerminalRouteJobStatus,
  pollRouteJobOnce,
  submitRouteJob,
} from "./routeOptimizationSubmission.ts";

function sampleBackendRoute(overrides = {}) {
  return {
    stops: [
      {
        position: 0,
        name: "Bengaluru MG Road Origin",
        latitude: 12.9716,
        longitude: 77.5946,
        arrival_time: "2026-12-04T09:00:00+05:30",
        departure_time: "2026-12-04T09:30:00+05:30",
        stay_duration_minutes: 30,
        stop_type: "ORIGIN",
      },
      {
        position: 1,
        name: "Mysuru Palace Heritage",
        latitude: 12.3051,
        longitude: 76.6551,
        arrival_time: "2026-12-04T12:30:00+05:30",
        departure_time: "2026-12-04T13:30:00+05:30",
        stay_duration_minutes: 60,
        stop_type: "DESTINATION",
      },
    ],
    legs: [
      {
        from_stop: "Bengaluru MG Road Origin",
        to_stop: "Mysuru Palace Heritage",
        duration_minutes: 180,
        distance_km: 145.4,
      },
    ],
    total_travel_minutes: 180,
    total_fuel_cost_inr: 993.56,
    is_valid: true,
    is_optimal: true,
    validation_message: "",
    geometry_geojson: {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [77.5946, 12.9716],
          [77.12, 12.61],
          [76.6551, 12.3051],
        ],
      },
      properties: { provider: "osrm", routing_basis: "osrmroute" },
    },
    routing_provider: "osrmroute",
    ...overrides,
  };
}

test("buildSampleRouteOptimizationPayload matches backend RouteOptimizationRequest contract", () => {
  const payload = buildSampleRouteOptimizationPayload("2026-12-04T03:10:00.000Z");

  assert.deepEqual(payload.products, ["route"]);
  assert.equal("owner_id" in payload, false);
  assert.equal("transport_mode" in payload, false);
  assert.equal("stops" in payload, false);

  const req = payload.route_request;
  assert.ok(req);
  assert.equal(typeof req.origin_name, "string");
  assert.equal(typeof req.origin_lat, "number");
  assert.equal(typeof req.origin_lng, "number");
  assert.equal("owner_id" in req, false);
  assert.equal("transport_mode" in req, false);
  assert.equal("stops" in req, false);

  assert.ok(Array.isArray(req.destinations) && req.destinations.length > 0);
  for (const dest of req.destinations) {
    assert.equal(typeof dest.name, "string");
    assert.equal(typeof dest.lat, "number");
    assert.equal(typeof dest.lng, "number");
    if (dest.stay_minutes !== undefined) {
      assert.equal(typeof dest.stay_minutes, "number");
    }
  }

  assert.match(req.start_datetime, /(Z|[+-]\d{2}:\d{2})$/);
});

test("formatApiError formats FastAPI validation error arrays without [object Object]", () => {
  const detail = [
    {
      type: "missing",
      loc: ["body", "route_request", "origin_name"],
      msg: "Field required",
    },
    {
      type: "extra_forbidden",
      loc: ["body", "route_request", "transport_mode"],
      msg: "Extra inputs are not permitted",
    },
  ];

  const formatted = formatApiError(detail, "Route submission failed: HTTP 422");
  assert.equal(
    formatted,
    "route_request.origin_name: Field required; route_request.transport_mode: Extra inputs are not permitted",
  );
  assert.equal(formatted.includes("[object Object]"), false);
});

test("formatApiError handles single object, string, and fallback details safely", () => {
  assert.equal(
    formatApiError({ msg: "Invalid route payload" }, "Fallback"),
    "Invalid route payload",
  );
  assert.equal(formatApiError("Direct error text", "Fallback"), "Direct error text");
  assert.equal(formatApiError({}, "Fallback"), "Fallback");
  assert.equal(formatApiError(null, "Fallback"), "Fallback");
});

test("submitRouteJob + pollRouteJobOnce use proxy endpoints and convert SUCCEEDED job.result.route to GeoJSON", async () => {
  const requestedUrls = [];
  let pollCount = 0;

  const fakeFetch = async (url, init = {}) => {
    requestedUrls.push(String(url));
    if (url === "/api/optimization/routes") {
      assert.equal(init.method, "POST");
      assert.ok(init.headers["Idempotency-Key"]);
      return new Response(
        JSON.stringify({
          job_id: "11111111-2222-3333-4444-555555555555",
          status: "CREATED",
          status_url: "/api/v1/jobs/11111111-2222-3333-4444-555555555555",
        }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url === "/api/jobs/11111111-2222-3333-4444-555555555555") {
      pollCount += 1;
      if (pollCount === 1) {
        return new Response(
          JSON.stringify({
            job_id: "11111111-2222-3333-4444-555555555555",
            status: "RUNNING",
            retry_after_seconds: 3,
            result: null,
            error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          job_id: "11111111-2222-3333-4444-555555555555",
          status: "SUCCEEDED",
          result_available: true,
          result: { route: sampleBackendRoute() },
          error: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    throw new Error(`Unexpected URL requested: ${url}`);
  };

  const jobId = await submitRouteJob(buildSampleRouteOptimizationPayload(), fakeFetch);
  const firstPoll = await pollRouteJobOnce(jobId, fakeFetch);
  assert.equal(firstPoll.kind, "active");
  assert.equal(firstPoll.status, "RUNNING");
  assert.equal(firstPoll.retryAfterSeconds, 3);

  const secondPoll = await pollRouteJobOnce(jobId, fakeFetch);
  assert.equal(secondPoll.kind, "succeeded");
  assert.equal(secondPoll.hasRoadGeometry, true);
  assert.equal(secondPoll.geometryNotice, null);

  const map = secondPoll.mapGeoJson;
  assert.equal(map.type, "FeatureCollection");
  assert.equal(map.properties.route_id, null);
  assert.equal(map.properties.status, "OPTIMAL");
  assert.equal(map.properties.total_distance_m, 145400);
  assert.equal(map.properties.total_travel_seconds, 10800);
  assert.equal(map.properties.fuel_cost, "993.56");

  const stopFeatures = map.features.filter((f) => f.properties.feature_type === "stop");
  const legFeatures = map.features.filter((f) => f.properties.feature_type === "leg");
  assert.equal(stopFeatures.length, 2);
  assert.equal(legFeatures.length, 1);
  assert.deepEqual(legFeatures[0].geometry.coordinates, [
    [77.5946, 12.9716],
    [77.12, 12.61],
    [76.6551, 12.3051],
  ]);

  // Ensure unsupported endpoints are NEVER called
  for (const url of requestedUrls) {
    assert.equal(/\/by-job|\/map|\/versions|\/replans|\/api\/v1\//.test(url), false);
  }
});

test("convertJobRouteToMap renders stops without fabricating road lines when geometry is missing or invalid", () => {
  const missingResult = convertJobRouteToMap(sampleBackendRoute({ geometry_geojson: null }));
  assert.equal(missingResult.ok, true);
  assert.equal(missingResult.hasRoadGeometry, false);
  assert.match(missingResult.geometryNotice, /not returned/i);
  assert.equal(
    missingResult.mapGeoJson.features.filter((f) => f.properties.feature_type === "stop").length,
    2,
  );
  assert.equal(
    missingResult.mapGeoJson.features.filter((f) => f.properties.feature_type === "leg").length,
    0,
  );
  assert.equal(missingResult.mapGeoJson.properties.route_id, null);

  const invalidCases = [
    { type: "Feature", geometry: { type: "LineString", coordinates: [[77.5946, 12.9716]] } },
    { type: "Feature", geometry: { type: "LineString", coordinates: [[77.5, Number.NaN], [76.6, 12.3]] } },
    { type: "Feature", geometry: { type: "LineString", coordinates: [[999, 12.9], [76.6, 12.3]] } },
    { type: "Feature", geometry: { type: "Point", coordinates: [77.5946, 12.9716] } },
    "bad-geometry",
  ];

  for (const invalidGeom of invalidCases) {
    const res = convertJobRouteToMap(sampleBackendRoute({ geometry_geojson: invalidGeom }));
    assert.equal(res.ok, true);
    assert.equal(res.hasRoadGeometry, false);
    assert.match(res.geometryNotice, /invalid and omitted/i);
    assert.equal(
      res.mapGeoJson.features.filter((f) => f.properties.feature_type === "leg").length,
      0,
    );
  }
});

test("interpretRouteJobResponse fails explicitly when SUCCEEDED job has missing or empty route result", () => {
  const cases = [
    { job_id: "j1", status: "SUCCEEDED", result: null, error: null },
    { job_id: "j1", status: "SUCCEEDED", result: {}, error: null },
    { job_id: "j1", status: "SUCCEEDED", result: { route: { stops: [] } }, error: null },
    { job_id: "j1", status: "SUCCEEDED", result: { route: { stops: [{ name: "" }] } }, error: null },
  ];

  for (const payload of cases) {
    const out = interpretRouteJobResponse(payload);
    assert.equal(out.kind, "failed");
    assert.ok(out.error.length > 0);
  }
});

test("interpretRouteJobResponse & pollRouteJobOnce handle failed, cancelled, active, and non-retryable HTTP errors", async () => {
  for (const activeStatus of ["CREATED", "PENDING", "RUNNING", "WAITING_TASKS", "WAITING_USER"]) {
    const res = interpretRouteJobResponse({
      job_id: "j-active",
      status: activeStatus,
      retry_after_seconds: 5,
      error: null,
    });
    assert.equal(res.kind, "active");
    assert.equal(res.status, activeStatus);
    assert.equal(res.retryAfterSeconds, 5);
  }

  const failedRes = interpretRouteJobResponse({
    job_id: "j-fail",
    status: "FAILED",
    error: { code: "EXECUTION_FAILED", message: "OSRM route solver timed out." },
  });
  assert.deepEqual(failedRes, {
    kind: "failed",
    status: "FAILED",
    error: "OSRM route solver timed out.",
  });

  const cancelledRes = interpretRouteJobResponse({
    job_id: "j-cancel",
    status: "CANCELLED",
    error: null,
  });
  assert.equal(cancelledRes.kind, "failed");
  assert.equal(cancelledRes.status, "CANCELLED");

  const partialOk = interpretRouteJobResponse({
    job_id: "j-partial",
    status: "PARTIAL",
    result: { route: sampleBackendRoute({ is_optimal: false }) },
    error: null,
  });
  assert.equal(partialOk.kind, "succeeded");
  assert.equal(partialOk.mapGeoJson.properties.status, "FEASIBLE");

  const notFoundAttempt = await pollRouteJobOnce("j-missing", async () => {
    return new Response(JSON.stringify({ detail: "Job j-missing not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  });
  assert.deepEqual(notFoundAttempt, {
    kind: "http_error",
    statusCode: 404,
    nonRetryable: true,
    error: "Job j-missing not found",
  });
});

test("isTerminalRouteJobStatus identifies all terminal states so Retry submits a fresh job", () => {
  for (const terminal of ["SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"]) {
    assert.equal(isTerminalRouteJobStatus(terminal), true);
  }
  for (const nonTerminal of ["IDLE", "CREATED", "PENDING", "RUNNING", "WAITING_TASKS", "WAITING_USER"]) {
    assert.equal(isTerminalRouteJobStatus(nonTerminal), false);
  }
});

test("interpretRouteJobResponse matches full backend JobStatusResponse shape without result_ref", () => {
  const fullJobStatusResponse = {
    job_id: "99999999-aaaa-4bbb-8ccc-111111111111",
    status: "SUCCEEDED",
    context_version: 2,
    progress: { tasks_total: 1, tasks_completed: 1, tasks_failed: 0, workflow: "API_COMPOSITION" },
    missing_inputs: [],
    warnings: [],
    error: null,
    result_available: true,
    result: {
      route: sampleBackendRoute({ is_valid: false, is_optimal: false, validation_message: "Window missed." }),
    },
    retry_after_seconds: 0,
    timeline: [],
    next_cursor: null,
  };

  const out = interpretRouteJobResponse(fullJobStatusResponse);
  assert.equal(out.kind, "succeeded");
  assert.equal(out.mapGeoJson.properties.status, "INFEASIBLE");
  assert.deepEqual(out.mapGeoJson.properties.diagnostics, ["Window missed."]);
  assert.equal(out.mapGeoJson.properties.route_id, null);

  const partialEmpty = interpretRouteJobResponse({
    ...fullJobStatusResponse,
    status: "PARTIAL",
    result: { route: { stops: [{ name: "Invalid", latitude: 200, longitude: 77 }] } },
  });
  assert.equal(partialEmpty.kind, "failed");
  assert.equal(partialEmpty.status, "PARTIAL");
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("createRouteJobPoller prevents duplicate polling loops when Strict Mode replays setup -> cleanup -> setup for the same jobId", async () => {
  const requests = [];
  const scheduledTimers = new Map();
  let nextTimerId = 1;
  const events = [];

  const poller = createRouteJobPoller({
    onStart: (id) => events.push(["start", id]),
    onStatus: (status) => events.push(["status", status]),
    onPollingChange: (polling) => events.push(["polling", polling]),
    onSucceeded: (id) => events.push(["succeeded", id]),
    onFailed: (status, msg) => events.push(["failed", status, msg]),
    pollOnce: (jobId, signal) => {
      const deferred = createDeferred();
      requests.push({ jobId, signal, deferred });
      return deferred.promise;
    },
    setTimeoutFn: (callback, delayMs) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, { callback, delayMs });
      return id;
    },
    clearTimeoutFn: (id) => {
      scheduledTimers.delete(id);
    },
    onErrorLog: (msg) => events.push(["log", msg]),
  });

  // 1. Strict Mode first effect setup starts polling job-strict-1
  poller.start("job-strict-1");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);

  // 2. Strict Mode simulated cleanup aborts in-flight request 1 and stops polling
  poller.stop();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(poller.getActiveJobId(), null);

  // 3. Strict Mode second setup recovers the SAME jobId
  poller.start("job-strict-1");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].signal.aborted, false);
  assert.equal(scheduledTimers.size, 0);

  // 4. Stale request 1 resolves late (even ignoring AbortSignal and returning SUCCEEDED or RUNNING)
  requests[0].deferred.resolve({
    kind: "active",
    status: "PARTIAL",
    retryAfterSeconds: 2,
  });
  await Promise.resolve();
  await Promise.resolve();

  // Stale request 1 must NOT schedule a duplicate timer or overwrite active status
  assert.equal(scheduledTimers.size, 0);
  assert.equal(
    events.some(([kind, val]) => kind === "status" && val === "PARTIAL"),
    false,
  );

  // 5. Active request 2 resolves as RUNNING -> schedules exactly 1 timer
  requests[1].deferred.resolve({
    kind: "active",
    status: "RUNNING",
    retryAfterSeconds: 3,
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(scheduledTimers.size, 1);
  const [[timerId, timerEntry]] = [...scheduledTimers.entries()];
  assert.equal(timerEntry.delayMs, 3000);

  // 6. Fire that single scheduled timer -> sends request 3 and completes cleanly
  scheduledTimers.delete(timerId);
  timerEntry.callback();
  assert.equal(requests.length, 3);

  const succeededOutcome = interpretRouteJobResponse({
    job_id: "job-strict-1",
    status: "SUCCEEDED",
    result: { route: sampleBackendRoute() },
    error: null,
  });
  requests[2].deferred.resolve(succeededOutcome);
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(scheduledTimers.size, 0);
  assert.equal(poller.getActiveJobId(), null);
  assert.deepEqual(
    events.filter(([kind]) => kind === "succeeded"),
    [["succeeded", "job-strict-1"]],
  );
  assert.equal(
    events.some(([kind]) => kind === "log" || kind === "failed"),
    false,
  );
});

test("createRouteJobPoller drops stale rejections and queued retry timers after stop() or job replacement", async () => {
  const requests = [];
  const scheduledTimers = new Map();
  let nextTimerId = 1;
  const logged = [];
  const failures = [];

  const poller = createRouteJobPoller({
    pollOnce: (jobId, signal) => {
      const deferred = createDeferred();
      requests.push({ jobId, signal, deferred });
      return deferred.promise;
    },
    setTimeoutFn: (callback, delayMs) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, { callback, delayMs });
      return id;
    },
    clearTimeoutFn: (id) => {
      scheduledTimers.delete(id);
    },
    onFailed: (status, msg) => failures.push([status, msg]),
    onErrorLog: (msg) => logged.push(msg),
  });

  poller.start("job-old");
  const reqOld = requests[0];

  // Replace with a new job while reqOld is still in flight
  poller.start("job-new");
  assert.equal(reqOld.signal.aborted, true);
  assert.equal(requests.length, 2);

  // Stale request rejects after replacement -> must not log error, fail, or schedule retry
  reqOld.deferred.reject(new Error("late network failure from old run"));
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(logged.length, 0);
  assert.equal(failures.length, 0);
  assert.equal(scheduledTimers.size, 0);

  // Active request fails transiently -> queues 1 retry timer, then stop() clears it
  requests[1].deferred.reject(new Error("transient 503"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(logged.length, 1);
  assert.equal(scheduledTimers.size, 1);
  const queuedCallback = [...scheduledTimers.values()][0].callback;

  poller.stop();
  assert.equal(scheduledTimers.size, 0);

  // Even if an uncancelled external timer callback fired later, generation guard blocks it
  queuedCallback();
  assert.equal(requests.length, 2);
});
