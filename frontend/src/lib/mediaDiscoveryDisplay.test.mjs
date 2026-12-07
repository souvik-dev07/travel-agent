import assert from "node:assert/strict";
import test from "node:test";

import { resolveDiscoveredPlace } from "./dashboardLocations.ts";
import {
  buildMediaDiscoveryDisplay,
  buildMediaTripProgressDisplay,
  getMediaCandidateKey,
} from "./mediaDiscoveryDisplay.ts";

test("deduplicates overlapping ambiguous_locations and candidates into a single unverified suggestion list", () => {
  const display = buildMediaDiscoveryDisplay({
    status: "ambiguous",
    summary: "3 ambiguous location candidates found; more evidence is needed to verify.",
    verified_places: [],
    ambiguous_locations: [
      {
        candidate_id: "way:2002",
        name: "Calangute Beach",
        locality: "Calangute",
        state: "Goa",
        latitude: 15.5444,
        longitude: 73.7556,
        confidence: 0.75,
        match_type: "asr_text",
        matched_clues: ["calangute beach"],
        explanation: "Remains unverified.",
      },
      {
        candidate_id: "way:3003",
        name: "Fort Aguada",
        locality: "Candolim",
        state: "Goa",
        latitude: 15.492,
        longitude: 73.7736,
        confidence: 0.72,
        match_type: "metadata",
        matched_clues: ["fort aguada"],
      },
    ],
    candidates: [
      {
        candidate_id: "way:2002",
        name: "Calangute Beach",
        locality: "Calangute",
        state: "Goa",
        latitude: 15.5444,
        longitude: 73.7556,
        confidence: 0.75,
        match_type: "asr_text",
        matched_clues: ["calangute beach goa"],
        explanation: "Nominatim matched text clue(s) (text_asr); remains unverified.",
      },
      {
        candidate_id: "node:1001",
        name: "Calangute Beach",
        locality: "Calangute",
        state: "Goa",
        latitude: 15.544,
        longitude: 73.7553,
        confidence: 0.7,
        matched_clues: ["calangute"],
      },
      {
        candidate_id: "way:3003",
        name: "Fort Aguada",
        locality: "Candolim",
        state: "Goa",
        latitude: 15.492,
        longitude: 73.7736,
        confidence: 0.72,
      },
    ],
    uncertainty_flags: {
      asr_low_confidence: false,
      ocr_sparse: true,
      visual_ambiguous: false,
      duration_mismatch: false,
    },
  });

  assert.equal(display.verifiedPlaces.length, 0);
  assert.equal(display.unverifiedSuggestions.length, 2);
  assert.deepEqual(
    display.unverifiedSuggestions.map((item) => item.name),
    ["Calangute Beach", "Fort Aguada"],
  );
  assert.deepEqual(display.unverifiedSuggestions[0].matched_clues, [
    "calangute beach",
    "calangute beach goa",
    "calangute",
  ]);
  assert.equal(display.unverifiedSuggestions[0].confidence, 0.75);
  assert.equal(
    getMediaCandidateKey(display.unverifiedSuggestions[0], 0),
    "way:2002",
  );

  // User can explicitly add an unverified suggestion as a stop using its resolved coordinates
  const addedStop = resolveDiscoveredPlace(
    display.unverifiedSuggestions[0].name,
    display.unverifiedSuggestions[0].latitude,
    display.unverifiedSuggestions[0].longitude,
  );
  assert.equal(addedStop.matched, true);
  assert.equal(addedStop.lat, 15.5444);
  assert.equal(addedStop.lng, 73.7556);
});

test("excludes verified places from unverified suggestions and keeps distinct same-named places separate", () => {
  const display = buildMediaDiscoveryDisplay({
    status: "verified",
    summary: "1 verified location found.",
    verified_places: [
      {
        primary_name: "Hampi",
        locality: "Hampi",
        latitude: 15.335,
        longitude: 76.46,
        confidence: 0.92,
        verification_status: "verified",
        corroborating_evidence: ["hampi"],
      },
    ],
    candidates: [
      {
        candidate_id: "node:111",
        name: "Hampi",
        locality: "Hampi",
        latitude: 15.3352,
        longitude: 76.4601,
        confidence: 0.92,
      },
      {
        candidate_id: "way:4001",
        name: "MG Road",
        locality: "Bengaluru",
        state: "Karnataka",
        latitude: 12.9756,
        longitude: 77.6066,
        confidence: 0.7,
      },
      {
        candidate_id: "way:4002",
        name: "MG Road",
        locality: "Pune",
        state: "Maharashtra",
        latitude: 18.5167,
        longitude: 73.8797,
        confidence: 0.7,
      },
    ],
    ambiguous_locations: undefined,
    uncertainty_flags: {
      asr_low_confidence: false,
      ocr_sparse: false,
      visual_ambiguous: false,
      duration_mismatch: false,
    },
  });

  assert.equal(display.verifiedPlaces.length, 1);
  assert.deepEqual(
    display.unverifiedSuggestions.map((c) => `${c.name}:${c.locality}`),
    ["MG Road:Bengaluru", "MG Road:Pune"],
  );
});

test("handles legacy responses with only ambiguous_locations and missing candidates array", () => {
  const display = buildMediaDiscoveryDisplay({
    status: "ambiguous",
    summary: "1 ambiguous candidate",
    verified_places: [],
    ambiguous_locations: [
      {
        candidate_id: "node:99",
        name: "Anjuna Beach",
        locality: "Anjuna",
        state: "Goa",
        latitude: 15.5736,
        longitude: 73.7407,
        confidence: 0.72,
      },
    ],
    candidates: null,
    uncertainty_flags: {
      asr_low_confidence: false,
      ocr_sparse: true,
      visual_ambiguous: true,
      duration_mismatch: false,
    },
  });

  assert.equal(display.unverifiedSuggestions.length, 1);
  assert.equal(display.unverifiedSuggestions[0].name, "Anjuna Beach");
});

test("buildMediaTripProgressDisplay tracks active stages, recoverable selection pause, ready, and failed states", () => {
  const active = buildMediaTripProgressDisplay({
    jobStatus: "RUNNING",
    progressStage: "building_itinerary",
    includeMedia: true,
    includeTravel: true,
    includeRoute: true,
    hasTripPlan: false,
  });
  assert.equal(active.outcome, "active");
  assert.deepEqual(
    active.steps.map((s) => `${s.id}:${s.status}`),
    [
      "analyzing_media:done",
      "finding_destinations:done",
      "building_itinerary:active",
      "optimizing_route:pending",
    ],
  );

  const selection = buildMediaTripProgressDisplay({
    jobStatus: "PARTIAL",
    progressStage: "needs_destination_selection",
    includeMedia: true,
    includeTravel: true,
    includeRoute: false,
    hasTripPlan: false,
    mediaDiscovery: {
      status: "ambiguous",
      summary: "Conflicting places found.",
      planning_state: "needs_destination_selection",
      planning_message: "Pick a specific city below.",
      uncertainty_flags: {
        asr_low_confidence: false,
        ocr_sparse: true,
        visual_ambiguous: true,
        duration_mismatch: false,
      },
    },
  });
  assert.equal(selection.outcome, "needs_destination_selection");
  assert.equal(selection.headline, "Pick a specific city below.");
  assert.equal(selection.steps[1].status, "warning");

  const ready = buildMediaTripProgressDisplay({
    jobStatus: "SUCCEEDED",
    progressStage: "ready",
    includeMedia: true,
    includeTravel: true,
    includeRoute: false,
    hasTripPlan: true,
  });
  assert.equal(ready.outcome, "ready");
  assert.ok(ready.steps.every((s) => s.status === "done"));

  const failed = buildMediaTripProgressDisplay({
    jobStatus: "FAILED",
    progressStage: "failed",
    failedStage: "building_itinerary",
    includeMedia: true,
    includeTravel: true,
    includeRoute: false,
    hasTripPlan: false,
    mediaDiscovery: {
      status: "ambiguous",
      summary: "3 candidate locations found.",
      uncertainty_flags: {
        asr_low_confidence: false,
        ocr_sparse: true,
        visual_ambiguous: true,
        duration_mismatch: false,
      },
    },
    jobError: "Trip planning workflow did not complete.",
  });
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.headline, "Trip planning workflow did not complete.");
  assert.deepEqual(
    failed.steps.map((s) => `${s.id}:${s.status}`),
    [
      "analyzing_media:done",
      "finding_destinations:done",
      "building_itinerary:error",
    ],
  );
});
