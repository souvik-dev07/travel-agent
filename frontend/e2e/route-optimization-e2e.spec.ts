import { test, expect } from "@playwright/test";

/**
 * End-to-end browser test suite for Route Optimization submission and job-result
 * loading via Next.js proxies (/api/optimization/routes -> /api/jobs/{jobId}).
 */

const SAMPLE_TRIP_ID = "00000000-0000-0000-0000-000000000001";

function jobStatusPayload(
  jobId: string,
  status: string,
  extra: {
    result_available?: boolean;
    result?: Record<string, unknown> | null;
    error?: { code?: string; message?: string } | null;
    retry_after_seconds?: number;
  } = {},
) {
  return {
    job_id: jobId,
    status,
    context_version: 1,
    progress: { tasks_total: 1, tasks_completed: status === "SUCCEEDED" ? 1 : 0, tasks_failed: 0, workflow: "API_COMPOSITION" },
    missing_inputs: [],
    warnings: [],
    error: extra.error ?? null,
    result_available: extra.result_available ?? false,
    result: extra.result ?? null,
    retry_after_seconds: extra.retry_after_seconds ?? 2,
    timeline: [],
    next_cursor: null,
  };
}

test.describe("Route Optimization and CorridorMap E2E", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/optimization/routes", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({
            job_id: "test-job-e2e-001",
            status: "CREATED",
            status_url: "/api/v1/jobs/test-job-e2e-001",
          }),
        });
        return;
      }
      await route.continue();
    });
  });

  test("1. Renders Route Optimizer layout, breadcrumb link, and page elements", async ({
    page,
  }) => {
    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route`);

    await expect(page.locator("h1")).toContainText("Route Optimizer & Geospatial Map");
    const backLink = page.getByRole("link", { name: "Back to Trip Details" });
    await expect(backLink).toBeVisible();
    await expect(backLink).toHaveAttribute("href", `/trips/${SAMPLE_TRIP_ID}`);

    await expect(page.getByRole("heading", { name: "Trip Execution Metrics" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mid-Trip Replan & Versions" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mid-Trip Replanning Disabled" })).toBeDisabled();
    await expect(page.locator("#version-select")).toHaveCount(0);
  });

  test("2. Polls proxy /api/jobs/{jobId} and renders real result.route without calling unsupported endpoints", async ({
    page,
  }) => {
    const unsupportedCalls: string[] = [];
    await page.route(/\/api\/v1\/optimization\/routes\/|\/by-job/, async (route) => {
      unsupportedCalls.push(route.request().url());
      await route.abort();
    });

    let pollCount = 0;
    await page.route("**/api/jobs/test-active-job-999", async (route) => {
      pollCount += 1;
      if (pollCount === 1) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(jobStatusPayload("test-active-job-999", "RUNNING")),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            jobStatusPayload("test-active-job-999", "SUCCEEDED", {
              result_available: true,
              retry_after_seconds: 0,
              result: {
                route: {
                  stops: [
                    {
                      position: 0,
                      name: "Bengaluru MG Road Origin",
                      latitude: 12.9716,
                      longitude: 77.5946,
                      arrival_time: "2026-10-27T08:00:00Z",
                      departure_time: "2026-10-27T08:30:00Z",
                      stay_duration_minutes: 30,
                      stop_type: "ORIGIN",
                    },
                    {
                      position: 1,
                      name: "Mysuru Palace Heritage",
                      latitude: 12.3051,
                      longitude: 76.6551,
                      arrival_time: "2026-10-27T11:30:00Z",
                      departure_time: "2026-10-27T12:30:00Z",
                      stay_duration_minutes: 60,
                      stop_type: "DESTINATION",
                    },
                  ],
                  legs: [
                    {
                      from_stop: "Bengaluru MG Road Origin",
                      to_stop: "Mysuru Palace Heritage",
                      duration_minutes: 155,
                      distance_km: 142.5,
                    },
                  ],
                  total_travel_minutes: 155,
                  total_fuel_cost_inr: 1250,
                  is_valid: true,
                  is_optimal: true,
                  geometry_geojson: {
                    type: "Feature",
                    geometry: {
                      type: "LineString",
                      coordinates: [
                        [77.5946, 12.9716],
                        [77.1, 12.7],
                        [76.6551, 12.3051],
                      ],
                    },
                  },
                },
              },
            }),
          ),
        });
      }
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route?job_id=test-active-job-999`);

    await expect(page.locator("text=Solving Vehicle Routing Problem with Time Windows...")).toBeVisible();
    await expect(page.getByTestId("route-status-badge")).toContainText("OPTIMAL", { timeout: 10000 });
    await expect(page.locator("text=142.5 km").first()).toBeVisible();
    await expect(page.locator("text=2h 35m").first()).toBeVisible();
    await expect(page.locator("text=₹1250.00").first()).toBeVisible();
    await expect(page.locator("text=0. Bengaluru MG Road Origin").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Mid-Trip Replanning Disabled" })).toBeDisabled();
    expect(unsupportedCalls).toEqual([]);
  });

  test("3. Renders stop info and honest warning when road geometry is missing", async ({
    page,
  }) => {
    await page.route("**/api/jobs/test-no-geom-job", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          jobStatusPayload("test-no-geom-job", "PARTIAL", {
            result_available: true,
            retry_after_seconds: 0,
            result: {
              route: {
                stops: [
                  {
                    position: 0,
                    name: "Bengaluru MG Road Origin",
                    latitude: 12.9716,
                    longitude: 77.5946,
                    stay_duration_minutes: 30,
                    stop_type: "ORIGIN",
                  },
                  {
                    position: 1,
                    name: "Mysuru Palace Heritage",
                    latitude: 12.3051,
                    longitude: 76.6551,
                    stay_duration_minutes: 60,
                    stop_type: "DESTINATION",
                  },
                ],
                legs: [{ from_stop: "A", to_stop: "B", duration_minutes: 150, distance_km: 140 }],
                total_travel_minutes: 150,
                is_valid: true,
                is_optimal: false,
                geometry_geojson: null,
              },
            },
          }),
        ),
      });
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route?job_id=test-no-geom-job`);

    await expect(page.locator("text=Road Geometry Unavailable")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("route-status-badge")).toContainText("FEASIBLE");
    await expect(page.locator("text=0. Bengaluru MG Road Origin").first()).toBeVisible();
    await expect(page.locator(".custom-geojson-stop-marker")).toHaveCount(2);
  });

  test("4. Surfaces explicit error when SUCCEEDED job returns missing route result or job FAILS", async ({
    page,
  }) => {
    await page.route("**/api/jobs/test-empty-route-job", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          jobStatusPayload("test-empty-route-job", "SUCCEEDED", {
            result_available: true,
            retry_after_seconds: 0,
            result: {},
          }),
        ),
      });
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route?job_id=test-empty-route-job`);
    await expect(page.locator("text=Optimization Error")).toBeVisible({ timeout: 10000 });
    await expect(
      page.locator("text=Route optimization completed, but no route result was returned by the job."),
    ).toBeVisible();

    await page.route("**/api/jobs/test-failed-job", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          jobStatusPayload("test-failed-job", "FAILED", {
            retry_after_seconds: 0,
            error: { code: "EXECUTION_FAILED", message: "OSRM routing upstream unavailable" },
          }),
        ),
      });
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route?job_id=test-failed-job`);
    await expect(page.locator("text=Optimization Error")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("text=OSRM routing upstream unavailable")).toBeVisible();
  });

  test("5. Clean browser execution without uncaught page errors or exceptions", async ({
    page,
  }) => {
    const errorLogs: string[] = [];
    page.on("pageerror", (err) => errorLogs.push(err.message));

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route`);
    await page.waitForTimeout(500);

    expect(errorLogs).toEqual([]);
  });

  test("6. Sends authenticated proxy submission matching RouteOptimizationRequest schema", async ({
    page,
  }) => {
    let capturedBody: Record<string, unknown> | undefined;
    let capturedIdempotencyKey: string | undefined;

    await page.route("**/api/optimization/routes", async (route) => {
      if (route.request().method() === "POST") {
        capturedBody = route.request().postDataJSON() as Record<string, unknown>;
        capturedIdempotencyKey = route.request().headers()["idempotency-key"];
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({
            job_id: "test-job-submit-001",
            status: "CREATED",
            status_url: "/api/v1/jobs/test-job-submit-001",
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.route("**/api/jobs/test-job-submit-001", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(jobStatusPayload("test-job-submit-001", "RUNNING")),
      });
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route`);
    await page.getByRole("button", { name: "Generate Optimal Route" }).click();

    await expect(page.locator("text=test-job-submit-001")).toBeVisible();
    expect(capturedIdempotencyKey).toBeTruthy();
    if (!capturedBody) {
      throw new Error("Expected route optimization submission payload to be captured");
    }
    expect(capturedBody.products).toEqual(["route"]);
    expect("owner_id" in capturedBody).toBe(false);
    expect("transport_mode" in capturedBody).toBe(false);
    expect("stops" in capturedBody).toBe(false);

    const routeReq = capturedBody.route_request as Record<string, unknown>;
    expect(routeReq).toBeTruthy();
    expect(typeof routeReq.origin_name).toBe("string");
    expect(typeof routeReq.origin_lat).toBe("number");
    expect(typeof routeReq.origin_lng).toBe("number");
    expect(Array.isArray(routeReq.destinations)).toBe(true);
    expect(String(routeReq.start_datetime)).toMatch(/(Z|[+-]\d{2}:\d{2})$/);
    expect("owner_id" in routeReq).toBe(false);
    expect("transport_mode" in routeReq).toBe(false);
    expect("stops" in routeReq).toBe(false);
  });

  test("7. Formats FastAPI 422 validation error arrays cleanly instead of [object Object]", async ({
    page,
  }) => {
    await page.route("**/api/optimization/routes", async (route) => {
      await route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          detail: [
            {
              loc: ["body", "route_request", "origin_name"],
              msg: "Field required",
              type: "missing",
            },
            {
              loc: ["body", "route_request", "start_datetime"],
              msg: "start_datetime must include a timezone",
              type: "value_error",
            },
          ],
        }),
      });
    });

    await page.goto(`/trips/${SAMPLE_TRIP_ID}/route`);
    await page.getByRole("button", { name: "Generate Optimal Route" }).click();

    await expect(page.locator("text=Optimization Error")).toBeVisible();
    await expect(page.locator("body")).toContainText("route_request.origin_name: Field required");
    await expect(page.locator("body")).toContainText(
      "route_request.start_datetime: start_datetime must include a timezone",
    );
    await expect(page.locator("body")).not.toContainText("[object Object]");
  });
});
