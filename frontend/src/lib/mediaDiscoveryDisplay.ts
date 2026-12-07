export interface MediaCandidateItem {
  candidate_id?: string | null;
  name: string;
  locality?: string | null;
  state?: string | null;
  country?: string;
  latitude?: number | null;
  longitude?: number | null;
  confidence: number;
  match_type?: string;
  matched_clues?: string[];
  explanation?: string;
}

export interface MediaVerifiedPlaceItem {
  primary_name: string;
  locality: string;
  latitude: number;
  longitude: number;
  confidence: number;
  verification_status: string;
  corroborating_evidence?: string[];
}

export interface MediaUncertaintyFlags {
  asr_low_confidence: boolean;
  ocr_sparse: boolean;
  visual_ambiguous: boolean;
  duration_mismatch: boolean;
}

export interface BackendMediaDiscovery {
  status: string;
  summary: string;
  source_url?: string | null;
  planning_state?: string | null;
  planning_reason?: string | null;
  planning_message?: string | null;
  resolved_destination_source?: string | null;
  verified_places?: MediaVerifiedPlaceItem[] | null;
  candidates?: MediaCandidateItem[] | null;
  ambiguous_locations?: MediaCandidateItem[] | null;
  inaccessible_locations?: MediaCandidateItem[] | null;
  uncertainty_flags: MediaUncertaintyFlags;
}

export type MediaProgressStepStatus = "pending" | "active" | "done" | "warning" | "error";

export interface MediaProgressStep {
  id: string;
  label: string;
  status: MediaProgressStepStatus;
}

export interface MediaTripProgressDisplay {
  outcome: "active" | "ready" | "needs_destination_selection" | "failed" | "partial" | "cancelled";
  headline: string;
  steps: MediaProgressStep[];
}

export interface MediaDiscoveryDisplayGroups {
  verifiedPlaces: MediaVerifiedPlaceItem[];
  unverifiedSuggestions: MediaCandidateItem[];
}

const SAME_PLACE_RADIUS_KM = 2.5;

function normalizeText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadiusKm = 6371.0;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const lat1Rad = (lat1 * Math.PI) / 180;
  const lat2Rad = (lat2 * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1Rad) * Math.cos(lat2Rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

function isSamePhysicalPlace(
  a: {
    name: string;
    locality?: string | null;
    state?: string | null;
    country?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  },
  b: {
    name: string;
    locality?: string | null;
    state?: string | null;
    country?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  },
): boolean {
  const nameA = normalizeText(a.name);
  const nameB = normalizeText(b.name);
  if (!nameA || nameA !== nameB) return false;

  const countryA = normalizeText(a.country);
  const countryB = normalizeText(b.country);
  if (countryA && countryB && countryA !== countryB) return false;

  const stateA = normalizeText(a.state);
  const stateB = normalizeText(b.state);
  if (stateA && stateB && stateA !== stateB) return false;

  const locA = normalizeText(a.locality);
  const locB = normalizeText(b.locality);
  if (locA && locB && locA !== locB) return false;

  if (
    typeof a.latitude !== "number" ||
    typeof a.longitude !== "number" ||
    typeof b.latitude !== "number" ||
    typeof b.longitude !== "number" ||
    !Number.isFinite(a.latitude) ||
    !Number.isFinite(a.longitude) ||
    !Number.isFinite(b.latitude) ||
    !Number.isFinite(b.longitude)
  ) {
    return false;
  }

  return haversineKm(a.latitude, a.longitude, b.latitude, b.longitude) <= SAME_PLACE_RADIUS_KM;
}

function uniqueStrings(values: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const cleaned = val?.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function getMediaCandidateKey(candidate: MediaCandidateItem, index: number): string {
  const cid = candidate.candidate_id?.trim();
  if (cid) return cid;
  const name = normalizeText(candidate.name) || "place";
  const lat = typeof candidate.latitude === "number" ? candidate.latitude.toFixed(4) : "na";
  const lon = typeof candidate.longitude === "number" ? candidate.longitude.toFixed(4) : "na";
  return `${name}-${lat}-${lon}-${index}`;
}

export function buildMediaDiscoveryDisplay(
  discovery: BackendMediaDiscovery,
): MediaDiscoveryDisplayGroups {
  const rawVerified = Array.isArray(discovery.verified_places) ? discovery.verified_places : [];
  const verifiedPlaces: MediaVerifiedPlaceItem[] = [];

  for (const place of rawVerified) {
    if (!place?.primary_name?.trim()) continue;
    const matchIdx = verifiedPlaces.findIndex((existing) =>
      isSamePhysicalPlace(
        {
          name: existing.primary_name,
          locality: existing.locality,
          latitude: existing.latitude,
          longitude: existing.longitude,
        },
        {
          name: place.primary_name,
          locality: place.locality,
          latitude: place.latitude,
          longitude: place.longitude,
        },
      ),
    );
    if (matchIdx === -1) {
      verifiedPlaces.push({
        ...place,
        corroborating_evidence: uniqueStrings(place.corroborating_evidence ?? []),
      });
    } else {
      const existing = verifiedPlaces[matchIdx];
      verifiedPlaces[matchIdx] = {
        ...existing,
        confidence: Math.max(existing.confidence, place.confidence),
        corroborating_evidence: uniqueStrings([
          ...(existing.corroborating_evidence ?? []),
          ...(place.corroborating_evidence ?? []),
        ]),
      };
    }
  }

  const combinedRaw: MediaCandidateItem[] = [
    ...(Array.isArray(discovery.ambiguous_locations) ? discovery.ambiguous_locations : []),
    ...(Array.isArray(discovery.candidates) ? discovery.candidates : []),
  ];
  const unverifiedSuggestions: MediaCandidateItem[] = [];

  for (const candidate of combinedRaw) {
    if (!candidate?.name?.trim()) continue;
    const alreadyVerified = verifiedPlaces.some((vp) =>
      isSamePhysicalPlace(
        {
          name: vp.primary_name,
          locality: vp.locality,
          latitude: vp.latitude,
          longitude: vp.longitude,
        },
        candidate,
      ),
    );
    if (alreadyVerified) continue;

    const cid = candidate.candidate_id?.trim();
    const existingIdx = unverifiedSuggestions.findIndex(
      (existing) =>
        (cid && existing.candidate_id?.trim() === cid) ||
        isSamePhysicalPlace(existing, candidate),
    );
    if (existingIdx === -1) {
      unverifiedSuggestions.push({
        ...candidate,
        matched_clues: uniqueStrings(candidate.matched_clues ?? []),
      });
    } else {
      const existing = unverifiedSuggestions[existingIdx];
      const existingExplanation = existing.explanation?.trim() ?? "";
      const incomingExplanation = candidate.explanation?.trim() ?? "";
      unverifiedSuggestions[existingIdx] = {
        ...existing,
        candidate_id: existing.candidate_id || candidate.candidate_id,
        locality: existing.locality || candidate.locality,
        state: existing.state || candidate.state,
        confidence: Math.max(existing.confidence, candidate.confidence),
        matched_clues: uniqueStrings([
          ...(existing.matched_clues ?? []),
          ...(candidate.matched_clues ?? []),
        ]),
        explanation:
          incomingExplanation.length > existingExplanation.length
            ? incomingExplanation
            : existingExplanation,
      };
    }
  }

  return { verifiedPlaces, unverifiedSuggestions };
}

export function buildMediaTripProgressDisplay(input: {
  jobStatus: string | null;
  progressStage?: string | null;
  failedStage?: string | null;
  includeMedia: boolean;
  includeTravel: boolean;
  includeRoute: boolean;
  mediaDiscovery?: BackendMediaDiscovery | null;
  hasTripPlan: boolean;
  hasRoute?: boolean;
  jobError?: string | null;
}): MediaTripProgressDisplay {
  const stepSpecs: Array<{ id: string; label: string }> = [];
  if (input.includeMedia) {
    stepSpecs.push({ id: "analyzing_media", label: "Analyzing media" });
    stepSpecs.push({ id: "finding_destinations", label: "Finding destinations" });
  }
  if (input.includeTravel) {
    stepSpecs.push({ id: "building_itinerary", label: "Building itinerary" });
  }
  if (input.includeRoute) {
    stepSpecs.push({ id: "optimizing_route", label: "Optimizing route" });
  }
  if (stepSpecs.length === 0) {
    stepSpecs.push({ id: "building_itinerary", label: "Building itinerary" });
  }

  const stage = input.progressStage ?? "";
  const status = input.jobStatus ?? "PENDING";

  if (status === "FAILED") {
    const inferredFailedStage =
      input.failedStage ||
      (input.hasTripPlan
        ? "optimizing_route"
        : input.mediaDiscovery
          ? "building_itinerary"
          : "analyzing_media");
    const failedIndex = stepSpecs.findIndex((s) => s.id === inferredFailedStage);
    const activeIdx =
      failedIndex >= 0
        ? failedIndex
        : input.mediaDiscovery
          ? Math.min(2, stepSpecs.length - 1)
          : 0;
    return {
      outcome: "failed",
      headline: input.jobError || "Workflow failed before completion.",
      steps: stepSpecs.map((spec, idx) => ({
        ...spec,
        status: idx < activeIdx ? "done" : idx === activeIdx ? "error" : "pending",
      })),
    };
  }

  if (status === "CANCELLED") {
    return {
      outcome: "cancelled",
      headline: "Workflow was cancelled.",
      steps: stepSpecs.map((spec) => ({ ...spec, status: "pending" })),
    };
  }

  const needsSelection =
    stage === "needs_destination_selection" ||
    input.mediaDiscovery?.planning_state === "needs_destination_selection" ||
    (status === "PARTIAL" && input.includeMedia && !input.hasTripPlan);

  if (needsSelection) {
    return {
      outcome: "needs_destination_selection",
      headline:
        input.mediaDiscovery?.planning_message ||
        input.mediaDiscovery?.summary ||
        "Destination confirmation needed before building an itinerary.",
      steps: stepSpecs.map((spec) => {
        if (spec.id === "analyzing_media") return { ...spec, status: "done" };
        if (spec.id === "finding_destinations") return { ...spec, status: "warning" };
        return { ...spec, status: "pending" };
      }),
    };
  }

  if (status === "SUCCEEDED" || stage === "ready") {
    return {
      outcome: "ready",
      headline: input.hasTripPlan
        ? "Itinerary ready."
        : input.hasRoute
          ? "Route optimization ready."
          : "Media analysis ready.",
      steps: stepSpecs.map((spec) => ({ ...spec, status: "done" })),
    };
  }

  if (status === "PARTIAL") {
    return {
      outcome: "partial",
      headline: input.mediaDiscovery?.summary || "Workflow finished with partial results.",
      steps: stepSpecs.map((spec) => ({
        ...spec,
        status: spec.id === "analyzing_media" || input.hasTripPlan ? "done" : "warning",
      })),
    };
  }

  let activeIdx = stepSpecs.findIndex((s) => s.id === stage);
  if (activeIdx === -1) {
    activeIdx = input.mediaDiscovery
      ? Math.max(0, stepSpecs.findIndex((s) => s.id === "building_itinerary"))
      : 0;
  }
  return {
    outcome: "active",
    headline: `${stepSpecs[activeIdx]?.label ?? "Working"}…`,
    steps: stepSpecs.map((spec, idx) => ({
      ...spec,
      status: idx < activeIdx ? "done" : idx === activeIdx ? "active" : "pending",
    })),
  };
}
