export interface LocationInfo {
  lat: number;
  lng: number;
  state: string;
  region: "North" | "South" | "West" | "East" | "Central" | "Northeast" | "Himalayas";
}

export const PLACEHOLDER_INDIA_LAT = 20.5937;
export const PLACEHOLDER_INDIA_LNG = 78.9629;
export const PLACEHOLDER_COORD_EPSILON = 0.001;

export const INDIA_LOCATIONS: Record<string, LocationInfo> = {
  // North & Golden Triangle
  Delhi: { lat: 28.6139, lng: 77.2090, state: "Delhi", region: "North" },
  Agra: { lat: 27.1767, lng: 78.0081, state: "Uttar Pradesh", region: "North" },
  Jaipur: { lat: 26.9124, lng: 75.7873, state: "Rajasthan", region: "North" },
  Chandigarh: { lat: 30.7333, lng: 76.7794, state: "Chandigarh", region: "North" },
  Amritsar: { lat: 31.6340, lng: 74.8723, state: "Punjab", region: "North" },
  Rishikesh: { lat: 30.0869, lng: 78.2676, state: "Uttarakhand", region: "North" },
  Haridwar: { lat: 29.9457, lng: 78.1642, state: "Uttarakhand", region: "North" },
  Dehradun: { lat: 30.3165, lng: 78.0322, state: "Uttarakhand", region: "North" },
  Nainital: { lat: 29.3803, lng: 79.4636, state: "Uttarakhand", region: "North" },

  // Himalayas & Kashmir
  Shimla: { lat: 31.1048, lng: 77.1734, state: "Himachal Pradesh", region: "Himalayas" },
  Manali: { lat: 32.2432, lng: 77.1892, state: "Himachal Pradesh", region: "Himalayas" },
  Kasol: { lat: 32.0100, lng: 77.3150, state: "Himachal Pradesh", region: "Himalayas" },
  Dharamshala: { lat: 32.2190, lng: 76.3234, state: "Himachal Pradesh", region: "Himalayas" },
  Srinagar: { lat: 34.0837, lng: 74.7973, state: "Jammu & Kashmir", region: "Himalayas" },
  Gulmarg: { lat: 34.0484, lng: 74.3805, state: "Jammu & Kashmir", region: "Himalayas" },
  Pahalgam: { lat: 34.0161, lng: 75.3150, state: "Jammu & Kashmir", region: "Himalayas" },
  Leh: { lat: 34.1526, lng: 77.5771, state: "Ladakh", region: "Himalayas" },

  // South India
  Bengaluru: { lat: 12.9716, lng: 77.5946, state: "Karnataka", region: "South" },
  Mysuru: { lat: 12.2958, lng: 76.6394, state: "Karnataka", region: "South" },
  "Coorg (Madikeri)": { lat: 12.4244, lng: 75.7382, state: "Karnataka", region: "South" },
  Wayanad: { lat: 11.6854, lng: 76.1320, state: "Kerala", region: "South" },
  Ooty: { lat: 11.4102, lng: 76.6950, state: "Tamil Nadu", region: "South" },
  Kochi: { lat: 9.9312, lng: 76.2673, state: "Kerala", region: "South" },
  Munnar: { lat: 10.0889, lng: 77.0595, state: "Kerala", region: "South" },
  Alleppey: { lat: 9.4981, lng: 76.3388, state: "Kerala", region: "South" },
  Thekkady: { lat: 9.6031, lng: 77.1610, state: "Kerala", region: "South" },
  Chennai: { lat: 13.0827, lng: 80.2707, state: "Tamil Nadu", region: "South" },
  Pondicherry: { lat: 11.9416, lng: 79.8083, state: "Puducherry", region: "South" },
  Madurai: { lat: 9.9252, lng: 78.1198, state: "Tamil Nadu", region: "South" },
  Hampi: { lat: 15.3350, lng: 76.4600, state: "Karnataka", region: "South" },
  Hyderabad: { lat: 17.3850, lng: 78.4867, state: "Telangana", region: "South" },
  Gokarna: { lat: 14.5479, lng: 74.3188, state: "Karnataka", region: "South" },

  // West & Rajasthan
  Mumbai: { lat: 19.0760, lng: 72.8777, state: "Maharashtra", region: "West" },
  Pune: { lat: 18.5204, lng: 73.8567, state: "Maharashtra", region: "West" },
  Alibaug: { lat: 18.6534, lng: 72.8770, state: "Maharashtra", region: "West" },
  Ratnagiri: { lat: 16.9902, lng: 73.3120, state: "Maharashtra", region: "West" },
  Goa: { lat: 15.2993, lng: 74.1240, state: "Goa", region: "West" },
  Pushkar: { lat: 26.4899, lng: 74.5511, state: "Rajasthan", region: "West" },
  Jodhpur: { lat: 26.2389, lng: 73.0243, state: "Rajasthan", region: "West" },
  Udaipur: { lat: 24.5854, lng: 73.7125, state: "Rajasthan", region: "West" },
  Jaisalmer: { lat: 26.9157, lng: 70.9083, state: "Rajasthan", region: "West" },
  Ahmedabad: { lat: 23.0225, lng: 72.5714, state: "Gujarat", region: "West" },

  // East & Northeast
  Kolkata: { lat: 22.5726, lng: 88.3639, state: "West Bengal", region: "East" },
  Siliguri: { lat: 26.7271, lng: 88.3953, state: "West Bengal", region: "East" },
  Darjeeling: { lat: 27.0410, lng: 88.2663, state: "West Bengal", region: "East" },
  Gangtok: { lat: 27.3389, lng: 88.6065, state: "Sikkim", region: "Northeast" },
  Puri: { lat: 19.8135, lng: 85.8312, state: "Odisha", region: "East" },
  Bhubaneswar: { lat: 20.2961, lng: 85.8245, state: "Odisha", region: "East" },
  Guwahati: { lat: 26.1445, lng: 91.7362, state: "Assam", region: "Northeast" },
  Jorhat: { lat: 26.7509, lng: 94.2037, state: "Assam", region: "Northeast" },
  Kaziranga: { lat: 26.5775, lng: 93.1711, state: "Assam", region: "Northeast" },
  Dibrugarh: { lat: 27.4728, lng: 94.9120, state: "Assam", region: "Northeast" },
  Imphal: { lat: 24.8170, lng: 93.9368, state: "Manipur", region: "Northeast" },
  Agartala: { lat: 23.8315, lng: 91.2868, state: "Tripura", region: "Northeast" },
  Shillong: { lat: 25.5788, lng: 91.8933, state: "Meghalaya", region: "Northeast" },

  // Central & Spiritual
  Varanasi: { lat: 25.3176, lng: 82.9739, state: "Uttar Pradesh", region: "Central" },
  Prayagraj: { lat: 25.4358, lng: 81.8463, state: "Uttar Pradesh", region: "Central" },
  Ayodhya: { lat: 26.7922, lng: 82.1998, state: "Uttar Pradesh", region: "Central" },
  Lucknow: { lat: 26.8467, lng: 80.9462, state: "Uttar Pradesh", region: "Central" },
  Bhopal: { lat: 23.2599, lng: 77.4126, state: "Madhya Pradesh", region: "Central" },
  Indore: { lat: 22.7196, lng: 75.8577, state: "Madhya Pradesh", region: "Central" },
};

export type LocationResolutionSource = "catalog" | "coordinates" | "verified" | "unresolved";

export interface LocationLookupResult {
  lat: number | null;
  lng: number | null;
  matched: boolean;
  source: LocationResolutionSource;
}

export interface DestinationItem {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  stayDays: number;
  coordMatched: boolean;
}

export interface OriginInput {
  name: string;
  lat: number | null;
  lng: number | null;
  coordMatched: boolean;
}

export interface ResolvedPreviewPoint {
  name: string;
  lat: number;
  lng: number;
  stayDays: number;
}

export interface UnresolvedLocation {
  role: "origin" | "destination";
  name: string;
}

export class LocationResolutionError extends Error {
  readonly unresolved: UnresolvedLocation[];

  constructor(message: string, unresolved: UnresolvedLocation[] = []) {
    super(message);
    this.name = "LocationResolutionError";
    this.unresolved = unresolved;
  }
}

export class BackendRequestError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "BackendRequestError";
    this.status = status;
  }
}

export function isValidCoordinatePair(
  lat: number | null | undefined,
  lng: number | null | undefined
): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function isPlaceholderCoordinates(
  lat: number | null | undefined,
  lng: number | null | undefined
): boolean {
  if (!isValidCoordinatePair(lat, lng)) {
    return true;
  }
  return (
    Math.abs((lat as number) - PLACEHOLDER_INDIA_LAT) < PLACEHOLDER_COORD_EPSILON &&
    Math.abs((lng as number) - PLACEHOLDER_INDIA_LNG) < PLACEHOLDER_COORD_EPSILON
  );
}

const BARE_COORDINATE_PATTERN = /^\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*$/;
const PAREN_COORDINATE_PATTERN = /\(\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*\)\s*$/;

const INDIA_LOCATION_ALIASES: Record<string, keyof typeof INDIA_LOCATIONS> = {
  "new delhi": "Delhi",
  bangalore: "Bengaluru",
  mysore: "Mysuru",
  bombay: "Mumbai",
  calcutta: "Kolkata",
  madras: "Chennai",
  cochin: "Kochi",
  puducherry: "Pondicherry",
  alappuzha: "Alleppey",
  coorg: "Coorg (Madikeri)",
  madikeri: "Coorg (Madikeri)",
  allahabad: "Prayagraj",
};

const UNRESOLVED_LOOKUP: LocationLookupResult = {
  lat: null,
  lng: null,
  matched: false,
  source: "unresolved",
};

function parseExplicitCoordinates(
  name: string
): { matchedSyntax: true; coords: { lat: number; lng: number } | null } | { matchedSyntax: false } {
  const match = name.match(BARE_COORDINATE_PATTERN) ?? name.match(PAREN_COORDINATE_PATTERN);
  if (!match) {
    return { matchedSyntax: false };
  }
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!isValidCoordinatePair(lat, lng) || isPlaceholderCoordinates(lat, lng)) {
    return { matchedSyntax: true, coords: null };
  }
  return { matchedSyntax: true, coords: { lat, lng } };
}

export function lookupLocation(name: string): LocationLookupResult {
  const normalized = name.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalized) {
    return { ...UNRESOLVED_LOOKUP };
  }

  const parsed = parseExplicitCoordinates(name);
  if (parsed.matchedSyntax) {
    if (!parsed.coords) {
      return { ...UNRESOLVED_LOOKUP };
    }
    return {
      lat: parsed.coords.lat,
      lng: parsed.coords.lng,
      matched: true,
      source: "coordinates",
    };
  }

  for (const [key, val] of Object.entries(INDIA_LOCATIONS)) {
    if (key.toLowerCase() === normalized) {
      return { lat: val.lat, lng: val.lng, matched: true, source: "catalog" };
    }
  }

  const aliasedKey = INDIA_LOCATION_ALIASES[normalized];
  if (aliasedKey) {
    const val = INDIA_LOCATIONS[aliasedKey];
    if (val) {
      return { lat: val.lat, lng: val.lng, matched: true, source: "catalog" };
    }
  }

  return { ...UNRESOLVED_LOOKUP };
}

export function resolveDiscoveredPlace(
  name: string,
  lat?: number | null,
  lng?: number | null
): LocationLookupResult {
  if (isValidCoordinatePair(lat, lng) && !isPlaceholderCoordinates(lat, lng)) {
    return {
      lat: lat as number,
      lng: lng as number,
      matched: true,
      source: "verified",
    };
  }
  return lookupLocation(name);
}

export function findUnresolvedLocations(
  origin: OriginInput,
  destinations: Array<{ name: string; lat: number | null; lng: number | null; coordMatched?: boolean }>
): UnresolvedLocation[] {
  const unresolved: UnresolvedLocation[] = [];
  const trimmedOrigin = origin.name.trim();
  if (
    trimmedOrigin.length > 0 &&
    (!origin.coordMatched || isPlaceholderCoordinates(origin.lat, origin.lng))
  ) {
    unresolved.push({ role: "origin", name: trimmedOrigin });
  }

  for (const dest of destinations) {
    const trimmedDest = dest.name.trim();
    if (!trimmedDest) {
      continue;
    }
    if (!dest.coordMatched || isPlaceholderCoordinates(dest.lat, dest.lng)) {
      unresolved.push({ role: "destination", name: trimmedDest });
    }
  }
  return unresolved;
}

export function formatUnresolvedLocationsError(unresolved: UnresolvedLocation[]): string {
  if (unresolved.length === 0) {
    return "";
  }
  const labels = unresolved.map((item) =>
    item.role === "origin" ? `Origin "${item.name}"` : `Destination "${item.name}"`
  );
  return (
    `Could not resolve coordinates for ${labels.join(", ")}. ` +
    "Select a supported city from the suggestions or enter verified coordinates (e.g. \"Place (lat, lng)\")."
  );
}

export function buildResolvedPreviewPoints(
  origin: OriginInput,
  destinations: DestinationItem[]
): ResolvedPreviewPoint[] {
  const trimmedOrigin = origin.name.trim();
  const validDestinations = destinations.filter((d) => d.name.trim().length > 0);
  if (!trimmedOrigin || validDestinations.length === 0) {
    return [];
  }
  if (findUnresolvedLocations(origin, validDestinations).length > 0) {
    return [];
  }
  if (!isValidCoordinatePair(origin.lat, origin.lng)) {
    return [];
  }
  const resolvedStops: ResolvedPreviewPoint[] = [];
  for (const dest of validDestinations) {
    if (!isValidCoordinatePair(dest.lat, dest.lng)) {
      return [];
    }
    resolvedStops.push({
      name: dest.name.trim(),
      lat: dest.lat as number,
      lng: dest.lng as number,
      stayDays: dest.stayDays,
    });
  }
  return [
    {
      name: trimmedOrigin,
      lat: origin.lat as number,
      lng: origin.lng as number,
      stayDays: 0,
    },
    ...resolvedStops,
  ];
}

export interface DashboardWorkflowSubmissionParams {
  includeMedia: boolean;
  includeTravel: boolean;
  includeRoute: boolean;
  demoMode: boolean;
  mediaUrl: string;
  hasMediaFile?: boolean;
  origin: OriginInput;
  destinations: DestinationItem[];
  startDate: string;
  endDate: string;
  adults: number;
  rooms: number;
  preferredMode: string;
  avgSpeedKmh: number;
  mileageKmpl: number;
  fuelPricePerLiter: number;
}

export interface BuiltRouteRequestPayload {
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  destinations: Array<{
    name: string;
    lat: number;
    lng: number;
    stay_minutes: number;
  }>;
  start_datetime: string;
  average_speed_kmh: number;
  vehicle_mileage_kmpl: number;
  fuel_price_per_liter: number;
}

export interface BuiltTripBriefPayload {
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  destinations: Array<{
    name: string;
    latitude: number;
    longitude: number;
    confidence: number;
    stay_days: number;
  }>;
  start_date: string;
  end_date: string;
  adults: number;
  rooms: number;
  preferred_modes: string[];
}

export interface MediaTripSeed {
  origin_name: string;
  origin_lat: number;
  origin_lng: number;
  start_date: string;
  end_date: string;
  adults: number;
  rooms: number;
  preferred_modes: string[];
}

export interface DashboardWorkflowSubmission {
  products: string[];
  routeRequest: BuiltRouteRequestPayload | null;
  tripBrief: BuiltTripBriefPayload | null;
  tripSeed: MediaTripSeed | null;
}

export function buildDashboardWorkflowSubmission(
  params: DashboardWorkflowSubmissionParams
): DashboardWorkflowSubmission {
  const products = [
    ...(params.includeMedia ? ["media"] : []),
    ...(params.includeTravel ? ["travel"] : []),
    ...(params.includeRoute ? ["route"] : []),
  ];
  if (products.length === 0) {
    throw new Error("Select at least one product to run.");
  }

  const validDestinations = params.destinations.filter((d) => d.name.trim().length > 0);
  const trimmedOrigin = params.origin.name.trim();
  const isMediaAutoTrip = params.includeMedia && params.includeTravel && validDestinations.length === 0;

  if (params.includeMedia && !params.hasMediaFile) {
    let parsedMediaUrl: URL;
    try {
      parsedMediaUrl = new URL(params.mediaUrl);
      if (!["http:", "https:"].includes(parsedMediaUrl.protocol)) {
        throw new Error();
      }
    } catch {
      throw new Error("Enter a valid social media URL for media discovery.");
    }
  }

  if (params.demoMode && (params.includeMedia || params.includeRoute)) {
    throw new Error(
      "Sign in with a verified account to run backend media discovery or route optimization. Demo mode only simulates trip planning."
    );
  }

  if (isMediaAutoTrip) {
    if (!trimmedOrigin) {
      throw new Error("Enter your origin city before planning a trip from media.");
    }
    const unresolvedOrigin = findUnresolvedLocations(params.origin, []);
    if (unresolvedOrigin.length > 0) {
      throw new LocationResolutionError(
        formatUnresolvedLocationsError(unresolvedOrigin),
        unresolvedOrigin
      );
    }
    if (params.endDate < params.startDate) {
      throw new Error("End date cannot be earlier than start date.");
    }
    return {
      products,
      routeRequest: null,
      tripBrief: null,
      tripSeed: {
        origin_name: trimmedOrigin,
        origin_lat: params.origin.lat as number,
        origin_lng: params.origin.lng as number,
        start_date: params.startDate,
        end_date: params.endDate,
        adults: params.adults,
        rooms: params.rooms,
        preferred_modes: [params.preferredMode],
      },
    };
  }

  if ((params.includeTravel || params.includeRoute) && (!trimmedOrigin || validDestinations.length === 0)) {
    throw new Error("Enter your origin city and at least one destination before compiling your trip.");
  }

  let routeRequest: BuiltRouteRequestPayload | null = null;
  let tripBrief: BuiltTripBriefPayload | null = null;

  if (params.includeTravel || params.includeRoute) {
    const unresolved = findUnresolvedLocations(params.origin, validDestinations);
    if (unresolved.length > 0) {
      throw new LocationResolutionError(formatUnresolvedLocationsError(unresolved), unresolved);
    }

    const originLat = params.origin.lat as number;
    const originLng = params.origin.lng as number;

    routeRequest = {
      origin_name: trimmedOrigin,
      origin_lat: originLat,
      origin_lng: originLng,
      destinations: validDestinations.map((destination) => ({
        name: destination.name.trim(),
        lat: destination.lat as number,
        lng: destination.lng as number,
        stay_minutes: Math.min(destination.stayDays * 60, 1440),
      })),
      start_datetime: `${params.startDate}T09:00:00+05:30`,
      average_speed_kmh: params.avgSpeedKmh,
      vehicle_mileage_kmpl: params.mileageKmpl,
      fuel_price_per_liter: params.fuelPricePerLiter,
    };

    if (params.includeTravel) {
      tripBrief = {
        origin_name: trimmedOrigin,
        origin_lat: originLat,
        origin_lng: originLng,
        destinations: validDestinations.map((destination) => ({
          name: destination.name.trim(),
          latitude: destination.lat as number,
          longitude: destination.lng as number,
          confidence: 1.0,
          stay_days: destination.stayDays,
        })),
        start_date: params.startDate,
        end_date: params.endDate,
        adults: params.adults,
        rooms: params.rooms,
        preferred_modes: [params.preferredMode],
      };
    }
  }

  return {
    products,
    routeRequest,
    tripBrief,
    tripSeed: null,
  };
}

export function extractApiErrorDetail(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") {
    return fallback;
  }
  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          return String((item as { msg?: unknown }).msg ?? "");
        }
        return "";
      })
      .filter((msg) => msg.trim().length > 0);
    if (messages.length > 0) {
      return messages.join("; ");
    }
  }
  return fallback;
}
