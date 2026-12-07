import assert from "node:assert/strict";
import test from "node:test";

import {
  BackendRequestError,
  buildDashboardWorkflowSubmission,
  buildResolvedPreviewPoints,
  extractApiErrorDetail,
  isPlaceholderCoordinates,
  LocationResolutionError,
  lookupLocation,
  PLACEHOLDER_INDIA_LAT,
  PLACEHOLDER_INDIA_LNG,
  resolveDiscoveredPlace,
} from "./dashboardLocations.ts";

test("lookupLocation returns null coordinates for blank or unknown names and never returns placeholder centroid", () => {
  const blank = lookupLocation("");
  assert.deepEqual(blank, { lat: null, lng: null, matched: false, source: "unresolved" });

  const unknown = lookupLocation("Unknown Hamlet XYZ");
  assert.deepEqual(unknown, { lat: null, lng: null, matched: false, source: "unresolved" });
  assert.notEqual(unknown.lat, PLACEHOLDER_INDIA_LAT);
  assert.notEqual(unknown.lng, PLACEHOLDER_INDIA_LNG);
});

test("lookupLocation preserves curated INDIA_LOCATIONS and valid explicit coordinates while rejecting placeholder centroid", () => {
  const mumbai = lookupLocation("Mumbai");
  assert.equal(mumbai.matched, true);
  assert.equal(mumbai.source, "catalog");
  assert.equal(mumbai.lat, 19.076);
  assert.equal(mumbai.lng, 72.8777);

  const exactCaseInsensitive = lookupLocation("  mUmBaI  ");
  assert.deepEqual(exactCaseInsensitive, { lat: 19.076, lng: 72.8777, matched: true, source: "catalog" });

  const exactCoorg = lookupLocation("COORG (MADIKERI)");
  assert.deepEqual(exactCoorg, { lat: 12.4244, lng: 75.7382, matched: true, source: "catalog" });

  const explicitBare = lookupLocation("26.7509, 94.2037");
  assert.deepEqual(explicitBare, { lat: 26.7509, lng: 94.2037, matched: true, source: "coordinates" });

  const explicitNamed = lookupLocation("Secret Valley (26.7509, 94.2037)");
  assert.deepEqual(explicitNamed, { lat: 26.7509, lng: 94.2037, matched: true, source: "coordinates" });

  const explicitOverridesCatalog = lookupLocation("Mumbai (26.7509, 94.2037)");
  assert.deepEqual(explicitOverridesCatalog, {
    lat: 26.7509,
    lng: 94.2037,
    matched: true,
    source: "coordinates",
  });

  const explicitPlaceholder = lookupLocation(`Fallback (${PLACEHOLDER_INDIA_LAT}, ${PLACEHOLDER_INDIA_LNG})`);
  assert.deepEqual(explicitPlaceholder, { lat: null, lng: null, matched: false, source: "unresolved" });

  const catalogWithPlaceholder = lookupLocation(`Mumbai (${PLACEHOLDER_INDIA_LAT}, ${PLACEHOLDER_INDIA_LNG})`);
  assert.deepEqual(catalogWithPlaceholder, { lat: null, lng: null, matched: false, source: "unresolved" });

  const outOfRange = lookupLocation("Bad Point (99.5, 190.2)");
  assert.deepEqual(outOfRange, { lat: null, lng: null, matched: false, source: "unresolved" });

  const catalogWithInvalidCoords = lookupLocation("Mumbai (99.5, 190.2)");
  assert.deepEqual(catalogWithInvalidCoords, { lat: null, lng: null, matched: false, source: "unresolved" });
});

test("lookupLocation rejects substring matches and resolves only reviewed explicit aliases", () => {
  assert.deepEqual(lookupLocation("Atlantis City near Goa"), {
    lat: null,
    lng: null,
    matched: false,
    source: "unresolved",
  });
  assert.deepEqual(lookupLocation("Near New Delhi"), {
    lat: null,
    lng: null,
    matched: false,
    source: "unresolved",
  });
  assert.deepEqual(lookupLocation("Resort near Bangalore"), {
    lat: null,
    lng: null,
    matched: false,
    source: "unresolved",
  });

  assert.deepEqual(lookupLocation("New Delhi"), {
    lat: 28.6139,
    lng: 77.209,
    matched: true,
    source: "catalog",
  });
  assert.deepEqual(lookupLocation("  bangalore "), {
    lat: 12.9716,
    lng: 77.5946,
    matched: true,
    source: "catalog",
  });
  assert.deepEqual(lookupLocation("coorg"), {
    lat: 12.4244,
    lng: 75.7382,
    matched: true,
    source: "catalog",
  });
});

test("resolveDiscoveredPlace uses verified non-placeholder coordinates and blocks missing/placeholder coords", () => {
  const verified = resolveDiscoveredPlace("Hidden Falls", 15.4909, 73.8278);
  assert.deepEqual(verified, {
    lat: 15.4909,
    lng: 73.8278,
    matched: true,
    source: "verified",
  });

  const uncataloguedNoCoords = resolveDiscoveredPlace("Unresolved Spot", null, null);
  assert.deepEqual(uncataloguedNoCoords, {
    lat: null,
    lng: null,
    matched: false,
    source: "unresolved",
  });

  const uncataloguedPlaceholder = resolveDiscoveredPlace(
    "Unresolved Spot",
    PLACEHOLDER_INDIA_LAT,
    PLACEHOLDER_INDIA_LNG
  );
  assert.deepEqual(uncataloguedPlaceholder, {
    lat: null,
    lng: null,
    matched: false,
    source: "unresolved",
  });
});

test("unknown origin blocks preview, demo mode, trip planning, and direct route optimization", () => {
  const unknownOrigin = { name: "Nowhere Origin", lat: null, lng: null, coordMatched: false };
  const goaLookup = lookupLocation("Goa");
  const validDests = [
    { id: "d1", name: "Goa", lat: goaLookup.lat, lng: goaLookup.lng, stayDays: 2, coordMatched: true },
  ];

  assert.deepEqual(buildResolvedPreviewPoints(unknownOrigin, validDests), []);

  for (const scenario of [
    { includeTravel: true, includeRoute: false, demoMode: true },
    { includeTravel: true, includeRoute: false, demoMode: false },
    { includeTravel: false, includeRoute: true, demoMode: false },
  ]) {
    assert.throws(
      () =>
        buildDashboardWorkflowSubmission({
          includeMedia: false,
          includeTravel: scenario.includeTravel,
          includeRoute: scenario.includeRoute,
          demoMode: scenario.demoMode,
          mediaUrl: "",
          origin: unknownOrigin,
          destinations: validDests,
          startDate: "2026-12-10",
          endDate: "2026-12-12",
          adults: 2,
          rooms: 1,
          preferredMode: "car_petrol",
          avgSpeedKmh: 50,
          mileageKmpl: 15,
          fuelPricePerLiter: 102.5,
        }),
      (err) =>
        err instanceof LocationResolutionError &&
        err.message.includes('Origin "Nowhere Origin"') &&
        !err.message.includes("Goa")
    );
  }
});

test("unknown destination among valid stops blocks preview, demo mode, trip planning, and direct route optimization", () => {
  const mumbaiLookup = lookupLocation("Mumbai");
  const goaLookup = lookupLocation("Goa");
  const origin = {
    name: "Mumbai",
    lat: mumbaiLookup.lat,
    lng: mumbaiLookup.lng,
    coordMatched: true,
  };
  const destinations = [
    { id: "d1", name: "Goa", lat: goaLookup.lat, lng: goaLookup.lng, stayDays: 2, coordMatched: true },
    { id: "d2", name: "Nowhereville", lat: null, lng: null, stayDays: 2, coordMatched: false },
  ];

  assert.deepEqual(buildResolvedPreviewPoints(origin, destinations), []);

  for (const scenario of [
    { includeTravel: true, includeRoute: false, demoMode: true },
    { includeTravel: true, includeRoute: false, demoMode: false },
    { includeTravel: false, includeRoute: true, demoMode: false },
  ]) {
    assert.throws(
      () =>
        buildDashboardWorkflowSubmission({
          includeMedia: false,
          includeTravel: scenario.includeTravel,
          includeRoute: scenario.includeRoute,
          demoMode: scenario.demoMode,
          mediaUrl: "",
          origin,
          destinations,
          startDate: "2026-12-10",
          endDate: "2026-12-14",
          adults: 2,
          rooms: 1,
          preferredMode: "car_petrol",
          avgSpeedKmh: 50,
          mileageKmpl: 15,
          fuelPricePerLiter: 102.5,
        }),
      (err) =>
        err instanceof LocationResolutionError &&
        err.message.includes('Destination "Nowhereville"') &&
        !err.message.includes("Goa")
    );
  }
});

test("valid catalogued and verified coordinates build clean preview and workflow payloads without placeholder coordinates", () => {
  const mumbai = lookupLocation("Mumbai");
  const verifiedHidden = resolveDiscoveredPlace("Dudhsagar Falls", 15.3144, 74.3143);

  const origin = { name: "Mumbai", lat: mumbai.lat, lng: mumbai.lng, coordMatched: true };
  const destinations = [
    {
      id: "d1",
      name: "Dudhsagar Falls",
      lat: verifiedHidden.lat,
      lng: verifiedHidden.lng,
      stayDays: 2,
      coordMatched: verifiedHidden.coordMatched ?? verifiedHidden.matched,
    },
  ];

  const previewPoints = buildResolvedPreviewPoints(origin, destinations);
  assert.equal(previewPoints.length, 2);
  assert.equal(isPlaceholderCoordinates(previewPoints[0].lat, previewPoints[0].lng), false);
  assert.equal(isPlaceholderCoordinates(previewPoints[1].lat, previewPoints[1].lng), false);

  const submission = buildDashboardWorkflowSubmission({
    includeMedia: false,
    includeTravel: true,
    includeRoute: true,
    demoMode: false,
    mediaUrl: "",
    origin,
    destinations,
    startDate: "2026-12-10",
    endDate: "2026-12-12",
    adults: 2,
    rooms: 1,
    preferredMode: "car_petrol",
    avgSpeedKmh: 50,
    mileageKmpl: 15,
    fuelPricePerLiter: 102.5,
  });

  assert.equal(submission.routeRequest?.origin_lat, 19.076);
  assert.equal(submission.routeRequest?.destinations[0]?.lat, 15.3144);
  assert.equal(submission.tripBrief?.destinations[0]?.confidence, 1.0);
  assert.equal(submission.tripSeed, null);
});

test("media + travel builds tripSeed without requiring manual destinations", () => {
  const bengaluru = lookupLocation("Bengaluru");
  const origin = { name: "Bengaluru", lat: bengaluru.lat, lng: bengaluru.lng, coordMatched: true };
  const blankDests = [
    { id: "d1", name: "", lat: null, lng: null, stayDays: 2, coordMatched: false },
  ];

  const submission = buildDashboardWorkflowSubmission({
    includeMedia: true,
    includeTravel: true,
    includeRoute: false,
    demoMode: false,
    mediaUrl: "https://www.youtube.com/watch?v=X_28RYMz6xE",
    origin,
    destinations: blankDests,
    startDate: "2026-12-20",
    endDate: "2026-12-24",
    adults: 2,
    rooms: 1,
    preferredMode: "car_petrol",
    avgSpeedKmh: 50,
    mileageKmpl: 15,
    fuelPricePerLiter: 102.5,
  });

  assert.deepEqual(submission.products, ["media", "travel"]);
  assert.equal(submission.tripBrief, null);
  assert.equal(submission.routeRequest, null);
  assert.deepEqual(submission.tripSeed, {
    origin_name: "Bengaluru",
    origin_lat: bengaluru.lat,
    origin_lng: bengaluru.lng,
    start_date: "2026-12-20",
    end_date: "2026-12-24",
    adults: 2,
    rooms: 1,
    preferred_modes: ["car_petrol"],
  });

  assert.throws(
    () =>
      buildDashboardWorkflowSubmission({
        includeMedia: true,
        includeTravel: true,
        includeRoute: false,
        demoMode: false,
        mediaUrl: "not-a-url",
        origin,
        destinations: blankDests,
        startDate: "2026-12-20",
        endDate: "2026-12-24",
        adults: 2,
        rooms: 1,
        preferredMode: "car_petrol",
        avgSpeedKmh: 50,
        mileageKmpl: 15,
        fuelPricePerLiter: 102.5,
      }),
    /valid social media URL/
  );

  assert.throws(
    () =>
      buildDashboardWorkflowSubmission({
        includeMedia: false,
        includeTravel: true,
        includeRoute: false,
        demoMode: false,
        mediaUrl: "",
        origin,
        destinations: blankDests,
        startDate: "2026-12-20",
        endDate: "2026-12-24",
        adults: 2,
        rooms: 1,
        preferredMode: "car_petrol",
        avgSpeedKmh: 50,
        mileageKmpl: 15,
        fuelPricePerLiter: 102.5,
      }),
    /at least one destination/
  );
});

test("error helpers distinguish location resolution failures from backend/provider HTTP failures", () => {
  const locErr = new LocationResolutionError('Could not resolve coordinates for Origin "X".', [
    { role: "origin", name: "X" },
  ]);
  const backendErr = new BackendRequestError("Routing provider returned 503 Service Unavailable.", 503);

  assert.equal(locErr instanceof LocationResolutionError, true);
  assert.equal(locErr instanceof BackendRequestError, false);
  assert.equal(backendErr instanceof BackendRequestError, true);
  assert.equal(backendErr.status, 503);

  assert.equal(
    extractApiErrorDetail(
      { detail: [{ msg: "Unresolved location coordinates: origin 'Foo' could not be resolved." }] },
      "fallback"
    ),
    "Unresolved location coordinates: origin 'Foo' could not be resolved."
  );
  assert.equal(extractApiErrorDetail({ detail: "Provider timed out" }, "fallback"), "Provider timed out");
});

test("buildDashboardWorkflowSubmission allows blank mediaUrl when uploading a media file", () => {
  const origin = { name: "Mumbai", lat: 19.076, lng: 72.8777, coordMatched: true };
  const blankDests = [{ id: "d1", name: "", lat: null, lng: null, stayDays: 2, coordMatched: false }];

  const mediaOnly = buildDashboardWorkflowSubmission({
    includeMedia: true,
    includeTravel: false,
    includeRoute: false,
    demoMode: false,
    mediaUrl: "",
    hasMediaFile: true,
    origin: { name: "", lat: null, lng: null, coordMatched: false },
    destinations: blankDests,
    startDate: "2026-12-20",
    endDate: "2026-12-24",
    adults: 2,
    rooms: 1,
    preferredMode: "car_petrol",
    avgSpeedKmh: 50,
    mileageKmpl: 15,
    fuelPricePerLiter: 102.5,
  });
  assert.deepEqual(mediaOnly.products, ["media"]);
  assert.equal(mediaOnly.tripSeed, null);

  const mediaAutoTrip = buildDashboardWorkflowSubmission({
    includeMedia: true,
    includeTravel: true,
    includeRoute: false,
    demoMode: false,
    mediaUrl: "",
    hasMediaFile: true,
    origin,
    destinations: blankDests,
    startDate: "2026-12-20",
    endDate: "2026-12-24",
    adults: 2,
    rooms: 1,
    preferredMode: "car_petrol",
    avgSpeedKmh: 50,
    mileageKmpl: 15,
    fuelPricePerLiter: 102.5,
  });
  assert.deepEqual(mediaAutoTrip.products, ["media", "travel"]);
  assert.equal(mediaAutoTrip.tripSeed?.origin_name, "Mumbai");

  assert.throws(
    () =>
      buildDashboardWorkflowSubmission({
        includeMedia: true,
        includeTravel: false,
        includeRoute: false,
        demoMode: false,
        mediaUrl: "",
        hasMediaFile: false,
        origin,
        destinations: blankDests,
        startDate: "2026-12-20",
        endDate: "2026-12-24",
        adults: 2,
        rooms: 1,
        preferredMode: "car_petrol",
        avgSpeedKmh: 50,
        mileageKmpl: 15,
        fuelPricePerLiter: 102.5,
      }),
    /valid social media URL/
  );
});
