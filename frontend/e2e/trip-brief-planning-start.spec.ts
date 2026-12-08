import { test, expect } from "@playwright/test";
import crypto from "crypto";

const TRUSTED_PRIVATE_KEY_PEM = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCRP/nc1wJf/Oe5
pG9HOS4tZglmk09/RcQyV++g3mpPOBT7RZWm76fVZc0aYbX0kDZexEUdEfZXAdh/
8IF2/+cG5OyX+zbL1gG/RZ1Zqq19fFEKg556w3nyJu4Qi40t0CF1sQPx9FWSaVPn
qAoIXguNLZdS2UGGT4Z8FgOEYtqh/CpTPuYKR8rWaFhA5VcRxx3MSc+e4l0msi8z
qsS2CCLjNMoVYt/gvBJQx4uh+HkfbOhc+7EoJul8xF5cz97UhgsltgpAm2xbyYlD
gtGZfNqzQ4Gm+Y8Pml5iiqAHgLkNUPUotycVv8wtTAuXHUGhJ3f0hMayBJwQykG+
YVMPb3prAgMBAAECggEAFeGucZ+Ogwllm2jzPqaVl09E4UgV9NV8zhzDQ9fd6htH
xebguapm/VX9xRitQa+sETC+PLflBYyIohWIW3YHxtkb73Vv9ttBniANqWF2C258
Avp7GIF0UI+e061CUoGFWOaW8o9diNYHRuHgyQvp75XLszZ5kZNPbkgetYXy6+4I
Cn2R/VwM2SMX3LvtRZtvyIZEy04q8kWVytu3xdgUNQnQCQw1v2hh75jOAApM3D9U
Ym4ZIrr9b4gZ7AgaxpcG8xaS31IlyfO6kH1dXdgJ06NjCwKSdYVCst2XnRUra14G
3Vus2BLjaHAH/QUcardjuRJH4D4a+kWnR6Uj7J/+wQKBgQDIGNlXyz5Sh5g1LOjl
8oYAZ9umB7O8LPpyRkc3BEVsh/GwrEnVnh47mwWlDPHzpBrgs6dp2MODTGX5mBjw
MrSymiCP+VL0R9MsIrk1e+1rvW9tZ7AGiTfiw+wcV0k4B1c+DVbV4bG1YXt7SfdJ
1dQz9E6gKnzR1d1lMbSfXIKpywKBgQC51Gah2cGQBz/rE0P7DVhCcj/Ri7JKkVAE
5UKA0aGtVH55tzDFTFYv6EZBGvftANNSrl93INDk8ZsbuN08F0G1oOJb6wALsN+B
tWqH4pzLqnjrgIJo93GYD49IDzOTXgu0RUo4Xpypavu5lFj8SNP+Q9XFzK8yYN6P
Zu/EK4zd4QKBgDG5axlUGnKr23krZdzuvboQFRdXRqT2kG4hZMUZPJ9R0Q/UYKzD
FEQ/q9FuPBoNp9g7DNlS0pMoQxcZYukd0KWpg3oDvUeTKbkID/poh4GEm9IWODoH
k2m4wk3wqvNPb7Ct4+xWn7CxPtxObzNb/dXDWl6W8Fm8yb3B8l6/wICtAoGAWDwg
F02b+NVYZjgZmUT22WYCI28fUwS4Z/qrnxrql7B89TIkeCoM6mZxpUw22FQCA0pE
jf4I8gw+R+V5NqUcUC96C4cD2Ik9Nwt679aL+LCTBc9ZHJoRV9Bbii2doaWQDSKx
YR6baF4h9DYaIoA6GIsBIBBWR6dzRcfspMrA8kECgYEAufjsNLrRHfgbrvUMF9TF
Wgig2uwagACf9rSX+R04oXuJBzcOasVE1Hd6h2Ih1Z2LNLJkLavSzoxOfo10aQza
vkbajtq+hixZE/S4Obo8Y7J551bNKF6OtjZScu3J31TXn4uqqYp6vKKFQrdXeZoY
xngKSkdDnuegVgbS0x9xzL8=
-----END PRIVATE KEY-----`;

function createSignedJwt(sub: string, expOffsetSeconds: number = 7200): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      email: "traveler@swena.internal",
      name: "Karnataka Explorer",
      iss: "https://oauth21.vercel.app",
      aud: "swena_travel_agent_client",
      exp: now + expOffsetSeconds,
      iat: now,
    }),
  ).toString("base64url");

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = signer.sign(TRUSTED_PRIVATE_KEY_PEM).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

test.describe("Trip Brief & Planning Start (Page 1)", () => {
  test("unauthenticated entry disables planning start and surfaces validation errors on invalid input", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(page.getByText("Authentication Required")).toBeVisible();
    await expect(page.getByTestId("start-planning-button")).toBeDisabled();

    // Invalid input: empty origin hub shows inline field error
    await page.getByLabel("Origin Hub").fill("");
    await expect(page.getByText("Origin hub name is required.")).toBeVisible();

    // Partial dates show inline validation error
    await page.getByLabel("Origin Hub").fill("Bengaluru");
    await page.getByLabel("Departure date").fill("2026-12-10");
    await expect(
      page.getByText("Provide both departure and return dates, or leave both blank."),
    ).toBeVisible();
  });

  test("authenticated journey with omitted dates -> WAITING_USER travel_dates -> reload recovers same job and question", async ({
    page,
    context,
  }) => {
    const userId = crypto.randomUUID();
    const token = createSignedJwt(userId, 7200);
    await context.addCookies([
      {
        name: "swena_session",
        value: token,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
    await page.request.post(`${apiBase}/api/v1/test/register-acceptance-scope`, {
      data: { owner_id: userId },
    });

    let createdTripCount = 0;
    let startedPlanCount = 0;
    let tripId = "";
    let jobId = "";
    let capturedBrief: Record<string, unknown> = {};

    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith("/api/v1/trips")) {
        createdTripCount += 1;
        const body = req.postDataJSON() as { brief?: Record<string, unknown> } | null;
        if (body?.brief) capturedBrief = body.brief;
      } else if (
        req.method() === "POST" &&
        req.url().includes("/api/v1/trips/") &&
        req.url().endsWith("/plans")
      ) {
        startedPlanCount += 1;
      }
    });

    page.on("response", async (res) => {
      const url = res.url();
      if (res.request().method() === "POST" && url.endsWith("/api/v1/trips") && res.status() === 201) {
        tripId = (await res.json()).id;
        await page.request.post(`${apiBase}/api/v1/test/register-acceptance-scope`, {
          data: { owner_id: userId, trip_id: tripId },
        });
      } else if (
        res.request().method() === "POST" &&
        url.includes("/api/v1/trips/") &&
        url.endsWith("/plans") &&
        res.status() === 202
      ) {
        jobId = (await res.json()).job_id;
      }
    });

    await page.goto("/dashboard");
    await expect(page.getByTestId("start-planning-button")).toBeEnabled({ timeout: 10000 });

    // Select a soft preference and a hard constraint separately
    await page.getByRole("button", { name: "Tea estate walks" }).click();
    await page.getByLabel("Hard Constraints").fill("daylight driving only");

    // Double-click should only create 1 trip and 1 execution
    await page.getByTestId("start-planning-button").dblclick();

    await expect(page.getByText("Planning Progress")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Submit Answer" })).toBeVisible({
      timeout: 30000,
    });

    expect(createdTripCount).toBe(1);
    expect(startedPlanCount).toBe(1);
    expect(tripId).toBeTruthy();
    expect(jobId).toBeTruthy();
    expect(capturedBrief.start_date).toBeUndefined();
    expect(capturedBrief.end_date).toBeUndefined();
    expect(capturedBrief.traveler_preferences).toEqual(["Tea estate walks"]);
    expect(capturedBrief.hard_constraints).toEqual(["daylight driving only"]);

    // Reload and verify the same job_id and WAITING_USER travel_dates question return
    await page.reload();
    await expect(page.getByText("Planning Progress")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(`Job ${jobId.slice(0, 8)}`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit Answer" })).toBeVisible({
      timeout: 15000,
    });
    expect(startedPlanCount).toBe(1);
  });

  test("failed planning-start request (injected 503) followed by retry reuses saved trip and Idempotency-Key", async ({
    page,
    context,
  }) => {
    const userId = crypto.randomUUID();
    const token = createSignedJwt(userId, 7200);
    await context.addCookies([
      {
        name: "swena_session",
        value: token,
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
    await page.request.post(`${apiBase}/api/v1/test/register-acceptance-scope`, {
      data: { owner_id: userId },
    });

    const idempotencyKeys: string[] = [];
    let tripCreations = 0;
    let planAttempt = 0;
    let tripId = "";
    let jobId = "";

    await page.route("**/api/v1/trips/*/plans", async (route) => {
      const key = route.request().headers()["idempotency-key"];
      if (key) idempotencyKeys.push(key);
      planAttempt += 1;
      if (planAttempt === 1) {
        // Explicit injected 503 failure on first /plans attempt
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Injected transient 503 on plan start" }),
        });
        return;
      }
      await route.continue();
    });

    page.on("response", async (res) => {
      const url = res.url();
      if (res.request().method() === "POST" && url.endsWith("/api/v1/trips") && res.status() === 201) {
        tripCreations += 1;
        tripId = (await res.json()).id;
        await page.request.post(`${apiBase}/api/v1/test/register-acceptance-scope`, {
          data: { owner_id: userId, trip_id: tripId },
        });
      } else if (
        res.request().method() === "GET" &&
        url.includes("/api/v1/jobs/") &&
        res.status() === 200
      ) {
        const body = (await res.json()) as { job_id?: string };
        if (body.job_id) jobId = body.job_id;
      }
    });

    await page.goto("/dashboard");
    await expect(page.getByTestId("start-planning-button")).toBeEnabled({ timeout: 10000 });

    await page.getByTestId("start-planning-button").click();
    await expect(page.getByText("Injected transient 503 on plan start")).toBeVisible({
      timeout: 10000,
    });

    // Retry reuses saved trip_id and same Idempotency-Key
    await page.getByRole("button", { name: "Retry Plan Start" }).first().click();
    await expect(page.getByText("Planning Progress")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/^Job [0-9a-f]{8}$/)).toBeVisible({ timeout: 10000 });

    expect(tripCreations).toBe(1);
    expect(planAttempt).toBe(2);
    expect(idempotencyKeys.length).toBe(2);
    expect(idempotencyKeys[0]).toBe(idempotencyKeys[1]);
    expect(tripId).toBeTruthy();
  });
});
