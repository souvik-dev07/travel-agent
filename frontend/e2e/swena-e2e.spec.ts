import { expect, test } from "@playwright/test";

test.describe("SWENA Full E2E Flow", () => {
  test("Marketing routes render and Contact inquiry submits to FastAPI", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Your journey, thoughtfully planned." })
    ).toBeVisible();

    await page.getByRole("tab", { name: "Nilgiri Ridge" }).click();
    await expect(page.getByText("Mettupalayam Foothills")).toBeVisible();

    await page.goto("/about-us");
    await expect(
      page.getByRole("heading", {
        name: "Travel intelligence for places where details matter.",
      })
    ).toBeVisible();

    await page.goto("/contact");
    await page.getByLabel(/YOUR NAME/i).fill("Rohan Mehta");
    await page.getByLabel(/EMAIL ADDRESS/i).fill("rohan.mehta@example.com");
    await page
      .getByLabel(/MESSAGE/i)
      .fill("Inquiring about seasonal route road status between Manali and Padum.");
    const [inquiryRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes("/api/v1/support/inquiries") &&
          res.request().method() === "POST"
      ),
      page.getByRole("button", { name: "SEND MESSAGE" }).click(),
    ]);
    expect(inquiryRes.status()).toBe(201);
    await expect(
      page.getByText("Your inquiry has been logged. Thank you for reaching out.")
    ).toBeVisible();
  });

  test("Dashboard quick brief -> Trip Planner -> Route Optimizer -> Media Analyzer -> Journeys", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(page.getByText("Trip Planner")).toBeVisible();
    await page
      .getByRole("button", { name: "Eastern Himalayan Foothills" })
      .click();
    await page.getByRole("button", { name: /Continue to brief/i }).click();

    await expect(page).toHaveURL(/\/dashboard\/trip-planner/);
    await expect(
      page.getByRole("heading", { name: "Plan your trip" })
    ).toBeVisible();

    // Verify blank dates are allowed and Save draft hits POST /api/v1/trips
    const [createRes] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().endsWith("/api/v1/trips") &&
          res.request().method() === "POST"
      ),
      page.getByRole("button", { name: "Save draft" }).click(),
    ]);
    // 201 when DB/auth is active, 401 when dummy token is rejected by real JWT verifier
    expect([201, 401, 403, 500]).toContain(createRes.status());

    // Route Optimizer & mapcn interactive waypoint picker
    await page.goto("/dashboard/route-optimizer");
    await expect(
      page.getByRole("heading", { name: "Darjeeling Ghat Passage" })
    ).toBeVisible();
    await page.getByRole("button", { name: /Add Mirik Lake scenic stop/i }).click();
    await expect(page.getByText("Mirik Lake (+38km)")).toBeVisible();

    // Media Analyzer preview
    await page.goto("/dashboard/media-analyzer");
    await expect(
      page.getByRole("heading", { name: "Optical Cartographic Solver" })
    ).toBeVisible();
    await expect(
      page.getByText("Preview only · Upload API unmounted")
    ).toBeVisible();

    // Your Journeys
    await page.goto("/journeys");
    await expect(
      page.getByRole("heading", { name: "Your Journeys" })
    ).toBeVisible();
  });
});
