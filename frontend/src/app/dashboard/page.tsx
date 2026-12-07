"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import Link from "next/link";
import {
  MapPin,
  Car,
  Bike,
  Plane,
  TrainFront,
  Bus,
  Star,
  Plus,
  Minus,
  Trash2,
  Sparkles,
  ShieldCheck,
  AlertTriangle,
  Clock,
  ExternalLink,
  Route,
  Receipt,
  Building2,
  RefreshCw,
  Download,
  Share2,
  Map as MapIcon,
  Globe2,
  Check,
  ArrowUp,
  ArrowDown,
  Upload,
} from "lucide-react";
import CorridorMapWrapper from "@/components/map/CorridorMapWrapper";
import CorridorWeatherAdvisory, { StopWeather } from "@/components/weather/CorridorWeatherAdvisory";
import VoiceBriefAssistant from "@/components/voice/VoiceBriefAssistant";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  BackendRequestError,
  buildDashboardWorkflowSubmission,
  buildResolvedPreviewPoints,
  DestinationItem,
  extractApiErrorDetail,
  findUnresolvedLocations,
  formatUnresolvedLocationsError,
  INDIA_LOCATIONS,
  LocationResolutionError,
  lookupLocation,
  resolveDiscoveredPlace,
} from "@/lib/dashboardLocations";
import {
  buildModelStatusDisplay,
  ItineraryModelStatus,
  sanitizeItineraryModelStatus,
} from "@/lib/modelStatus";
import {
  BackendMediaDiscovery,
  buildMediaDiscoveryDisplay,
  buildMediaTripProgressDisplay,
  getMediaCandidateKey,
} from "@/lib/mediaDiscoveryDisplay";

function generateUniqueId(prefix = "dest"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

interface ScheduledLeg {
  from: string;
  to: string;
  distanceKm: number;
  durationMins: number;
}

interface ScheduledStop {
  position: number;
  name: string;
  arrival: string;
  departure: string;
  stayHours: number;
}

interface FlightOfferItem {
  airline_name: string;
  airline_iata?: string | null;
  flight_iata?: string | null;
  flight_number?: string | null;
  flight_status?: string | null;
  departure_airport: string;
  departure_iata?: string | null;
  departure_terminal?: string | null;
  departure_scheduled?: string | null;
  arrival_airport: string;
  arrival_iata?: string | null;
  arrival_terminal?: string | null;
  arrival_scheduled?: string | null;
  duration_minutes?: number | null;
  stops?: number;
  travel_class?: string | null;
  airplane?: string | null;
  airline_logo?: string | null;
  booking_url?: string | null;
  price?: { amount: number | string; currency: string } | null;
  price_unknown_reason?: string | null;
  source?: string;
}

interface HotelOfferItem {
  destination: string;
  name: string;
  hotel_class?: string | null;
  overall_rating?: number | null;
  reviews?: number | null;
  check_in_time?: string | null;
  check_out_time?: string | null;
  rate_per_night?: { amount: number | string; currency: string } | null;
  total_rate?: { amount: number | string; currency: string } | null;
  rate_unknown_reason?: string | null;
  amenities?: string[];
  booking_url?: string | null;
  thumbnail_url?: string | null;
}

interface TrainOfferItem {
  train_number: string;
  train_name: string;
  from_station_code: string;
  from_station_name?: string | null;
  to_station_code: string;
  to_station_name?: string | null;
  departure_time?: string | null;
  arrival_time?: string | null;
  travel_time?: string | null;
  distance_km?: number | null;
  running_days?: string | null;
  travel_class?: string | null;
  fare?: { amount: number | string; currency: string } | null;
  fare_unknown_reason?: string | null;
}

interface FuelPriceQuoteItem {
  city: string;
  state?: string | null;
  petrol_price_per_liter?: { amount: number | string; currency: string } | null;
  diesel_price_per_liter?: { amount: number | string; currency: string } | null;
  updated_at?: string | null;
}

interface AgenticItineraryPlan {
  summary: string;
  selected_flights?: string[];
  selected_trains?: string[];
  selected_hotels?: string[];
  days?: Array<{
    day_number: number;
    date: string;
    title: string;
    recommended_hotel?: string | null;
    recommended_flight?: string | null;
    recommended_train?: string | null;
    activities?: Array<{
      time_slot: string;
      title: string;
      location: string;
      notes: string;
    }>;
    logistics_notes?: string | null;
  }>;
  travel_tips?: string[];
  caveats?: string[];
  model_used?: string;
  grounded_in_live_offers?: boolean;
}

interface ProviderDiagnosticItem {
  provider: string;
  status: string;
  message: string;
  destination?: string | null;
}

interface BudgetLineItem {
  category: string;
  amount?: number | string | null;
  currency: string;
  basis: string;
  quantity?: number | string;
  source_ref?: string | null;
  estimated?: boolean;
  unknown_reason?: string | null;
}

interface BackendTripPlan {
  destination_source?: "verified_media" | "media_inferred" | "trip_brief";
  media_source_url?: string | null;
  media_inferred_stops?: Array<{
    name: string;
    locality?: string;
    verification_status?: string;
    evidence_quotes?: string[];
    first_mention_seconds?: number | null;
  }>;
  schedule?: {
    stops?: Array<{
      position: number;
      name: string;
      latitude?: number;
      longitude?: number;
      arrival_time: string;
      departure_time: string;
      stay_duration_minutes?: number;
    }>;
    legs?: Array<{
      from_stop: string;
      to_stop: string;
      distance_km: number;
      duration_minutes: number;
    }>;
    total_travel_minutes?: number;
    geometry_geojson?: {
      type?: string;
      geometry?: {
        type?: string;
        coordinates?: number[][];
      };
      properties?: Record<string, unknown>;
    } | null;
    routing_provider?: string | null;
  };
  budget_lines?: BudgetLineItem[];
  budget_summary?: {
    known_total?: { amount: number | string; currency: string };
    is_complete?: boolean;
  };
  flights?: FlightOfferItem[];
  trains?: TrainOfferItem[];
  hotels?: HotelOfferItem[];
  fuel_price?: FuelPriceQuoteItem | null;
  agentic_itinerary?: AgenticItineraryPlan | null;
  provider_diagnostics?: ProviderDiagnosticItem[];
}

interface BackendRouteResult {
  stops?: Array<{
    position: number;
    name: string;
    latitude?: number;
    longitude?: number;
    stay_duration_minutes?: number;
  }>;
  geometry_geojson?: {
    type?: string;
    geometry?: {
      type?: string;
      coordinates?: number[][];
    };
    properties?: Record<string, unknown>;
  } | null;
}

function computeDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(20, Math.round(R * c * 1.28));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function DashboardContent() {
  const { user, login } = useAuth();
  const demoMode = user?.isDemo ?? true;

  const formatDateString = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const today = new Date();
  const defaultReturn = new Date();
  defaultReturn.setDate(today.getDate() + 4);

  // Brief configuration state (starts blank — zero pre-planned trips)
  const [origin, setOrigin] = useState("");
  const [originLat, setOriginLat] = useState<number | null>(null);
  const [originLng, setOriginLng] = useState<number | null>(null);
  const [originCoordMatched, setOriginCoordMatched] = useState(false);
  const [startDate, setStartDate] = useState(formatDateString(today));
  const [endDate, setEndDate] = useState(formatDateString(defaultReturn));
  const [adults, setAdults] = useState(2);
  const [rooms, setRooms] = useState(1);
  const [mode, setMode] = useState<"flight" | "car" | "motorcycle" | "train" | "bus">("car");
  const [includeTravel, setIncludeTravel] = useState(true);
  const [includeMedia, setIncludeMedia] = useState(false);
  const [includeRoute, setIncludeRoute] = useState(false);
  const [mediaSourceMode, setMediaSourceMode] = useState<"url" | "upload">("url");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaFileError, setMediaFileError] = useState<string | null>(null);

  // Destination list with guaranteed unique keys
  const [destinations, setDestinations] = useState<DestinationItem[]>([
    { id: generateUniqueId("stop"), name: "", lat: null, lng: null, stayDays: 2, coordMatched: false },
  ]);

  // Solver & UI state
  const [isPlanning, setIsPlanning] = useState(false);
  const [plannedVersion, setPlannedVersion] = useState(1);
  const [activeTab, setActiveTab] = useState<"itinerary" | "map" | "budget" | "recommendations" | "evidence">("itinerary");
  const [evidenceModalOpen, setEvidenceModalOpen] = useState(false);
  const [apiStatus, setApiStatus] = useState<"offline" | "connected" | "checking">("checking");
  const [modelStatus, setModelStatus] = useState<ItineraryModelStatus | null>(null);
  const [serverTripId, setServerTripId] = useState<string>("");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJobStatus, setActiveJobStatus] = useState<string | null>(null);
  const [jobStage, setJobStage] = useState<string | null>(null);
  const [jobFailedStage, setJobFailedStage] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState<Record<string, unknown> | null>(null);
  const [jobEvents, setJobEvents] = useState<Array<{ event_type: string }>>([]);
  const [jobError, setJobError] = useState<string | null>(null);
  const [backendTripPlan, setBackendTripPlan] = useState<BackendTripPlan | null>(null);
  const [backendRoute, setBackendRoute] = useState<BackendRouteResult | null>(null);
  const [backendMediaDiscovery, setBackendMediaDiscovery] = useState<BackendMediaDiscovery | null>(null);
  const [submittedModules, setSubmittedModules] = useState<{
    media: boolean;
    travel: boolean;
    route: boolean;
  }>({ media: false, travel: true, route: false });
  const mediaDiscoveryDisplay = useMemo(
    () => (backendMediaDiscovery ? buildMediaDiscoveryDisplay(backendMediaDiscovery) : null),
    [backendMediaDiscovery],
  );
  const [apiError, setApiError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  // Editable vehicle efficiency and fuel price
  const [mileage, setMileage] = useState(15.0);
  const [fuelPricePerLiter, setFuelPricePerLiter] = useState(102.5);

  // Check backend health & read-only itinerary synthesis model status
  useEffect(() => {
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let activeController: AbortController | null = null;

    const checkHealth = async (attempt: number) => {
      activeController = new AbortController();
      const timeoutTimer = setTimeout(() => activeController?.abort(), 2000);
      try {
        const res = await fetch("/api/health", {
          cache: "no-store",
          signal: activeController.signal,
        });
        if (disposed) return;
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (disposed) return;
        setApiStatus(res.ok ? "connected" : "offline");
        const sanitized =
          data && typeof data === "object"
            ? sanitizeItineraryModelStatus((data as { itinerary_model?: unknown }).itinerary_model)
            : null;
        setModelStatus(sanitized);
        if (res.ok && sanitized?.status === "checking" && attempt < 15) {
          retryTimer = setTimeout(() => {
            if (!disposed) {
              void checkHealth(attempt + 1);
            }
          }, 2000);
        }
      } catch {
        if (disposed) return;
        setApiStatus("offline");
        setModelStatus(null);
      } finally {
        clearTimeout(timeoutTimer);
      }
    };

    void checkHealth(0);
    return () => {
      disposed = true;
      activeController?.abort();
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
      }
    };
  }, []);

  const handleOriginChange = (val: string) => {
    setOrigin(val);
    const coords = lookupLocation(val);
    setOriginLat(coords.lat);
    setOriginLng(coords.lng);
    setOriginCoordMatched(coords.matched);
  };

  const addDestination = () => {
    setDestinations((prev) => [
      ...prev,
      {
        id: generateUniqueId("stop"),
        name: "",
        lat: null,
        lng: null,
        stayDays: 1,
        coordMatched: false,
      },
    ]);
  };

  const addDiscoveredPlaceToDestinations = (name: string, lat?: number | null, lng?: number | null) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const coords = resolveDiscoveredPlace(trimmed, lat, lng);
    setDestinations((prev) => {
      if (prev.some((d) => d.name.trim().toLowerCase() === trimmed.toLowerCase())) {
        return prev;
      }
      const hasOnlyBlank = prev.length === 1 && !prev[0].name.trim();
      const nextStop: DestinationItem = {
        id: generateUniqueId("stop"),
        name: trimmed,
        lat: coords.lat,
        lng: coords.lng,
        stayDays: 1,
        coordMatched: coords.matched,
      };
      return hasOnlyBlank ? [nextStop] : [...prev, nextStop];
    });
  };

  const moveDestination = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= destinations.length) return;
    setDestinations((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  const removeDestination = (id: string) => {
    if (destinations.length <= 1) return;
    setDestinations((prev) => prev.filter((d) => d.id !== id));
  };

  const updateDestination = (id: string, field: keyof DestinationItem, value: string | number | boolean) => {
    setDestinations((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const updated = { ...d, [field]: value };
        if (field === "name") {
          const coords = lookupLocation(String(value));
          updated.lat = coords.lat;
          updated.lng = coords.lng;
          updated.coordMatched = coords.matched;
        }
        return updated;
      })
    );
  };

  // Calendar calculations
  const start = new Date(startDate);
  const end = new Date(endDate);
  const diffDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 3600 * 24)) + 1);

  const validDestinations = destinations.filter((d) => d.name.trim().length > 0);
  const originState = {
    name: origin,
    lat: originLat,
    lng: originLng,
    coordMatched: originCoordMatched,
  };
  const isMediaAutoTripMode = includeMedia && includeTravel && validDestinations.length === 0;
  const hasEnteredRoute = origin.trim().length > 0 && validDestinations.length > 0;
  const unresolvedLocations = findUnresolvedLocations(originState, validDestinations);
  const unresolvedLocationMessage = formatUnresolvedLocationsError(unresolvedLocations);
  const isOriginUnresolved = unresolvedLocations.some((item) => item.role === "origin");
  const isOriginReady = origin.trim().length > 0 && !isOriginUnresolved;
  const points = buildResolvedPreviewPoints(originState, validDestinations);
  const hasResolvedRoute = points.length >= 2;
  const resolvedOriginCoords = hasResolvedRoute ? points[0] : null;
  const resolvedDestinationStops = hasResolvedRoute ? points.slice(1) : [];
  const totalNights = validDestinations.reduce((acc, d) => acc + d.stayDays, 0);

  // Dynamic route scheduling
  const modeSpeedKmh: Record<"flight" | "car" | "motorcycle" | "train" | "bus", number> = {
    flight: 650,
    car: 50,
    motorcycle: 40,
    train: 65,
    bus: 45,
  };
  const preferredBackendModeMap: Record<"flight" | "car" | "motorcycle" | "train" | "bus", string> = {
    flight: "flight",
    car: "car_petrol",
    motorcycle: "motorcycle_petrol",
    train: "train",
    bus: "bus",
  };
  const isRoadVehicleMode = mode === "car" || mode === "motorcycle";
  const avgSpeed = modeSpeedKmh[mode];

  const scheduledLegs: ScheduledLeg[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const dist = computeDistanceKm(points[i].lat, points[i].lng, points[i + 1].lat, points[i + 1].lng);
    const durationMins = Math.round((dist / avgSpeed) * 60);
    scheduledLegs.push({
      from: points[i].name,
      to: points[i + 1].name,
      distanceKm: dist,
      durationMins,
    });
  }

  let cumulativeMins = 570; // 09:30 AM
  let currentDay = 1;
  const scheduledStops: ScheduledStop[] = points.map((p, idx) => {
    if (idx === 0) {
      return { position: 0, name: p.name, arrival: "09:00 AM (Day 1)", departure: "09:30 AM (Day 1)", stayHours: 0.5 };
    }
    const leg = scheduledLegs[idx - 1];
    cumulativeMins += leg.durationMins;
    const arrHours = Math.floor((cumulativeMins % (24 * 60)) / 60);
    const arrMins = cumulativeMins % 60;
    const amPm = arrHours >= 12 ? "PM" : "AM";
    const formattedHours = arrHours % 12 === 0 ? 12 : arrHours % 12;
    const arrTimeStr = `${String(formattedHours).padStart(2, "0")}:${String(arrMins).padStart(2, "0")} ${amPm} (Day ${currentDay})`;

    currentDay += p.stayDays;
    cumulativeMins += p.stayDays * 24 * 60;
    const depTimeStr = `10:00 AM (Day ${currentDay})`;

    return {
      position: idx,
      name: p.name,
      arrival: arrTimeStr,
      departure: depTimeStr,
      stayHours: p.stayDays * 24,
    };
  });

  const totalDistanceKm = scheduledLegs.reduce((acc, l) => acc + l.distanceKm, 0);
  const totalTravelMins = scheduledLegs.reduce((acc, l) => acc + l.durationMins, 0);
  const backendSchedule = backendTripPlan?.schedule;
  const hasBackendSchedule = Boolean(backendSchedule?.stops?.length);
  const itineraryStops: ScheduledStop[] = hasBackendSchedule
    ? (backendSchedule?.stops ?? []).map((stop) => ({
        position: stop.position,
        name: stop.name,
        arrival: new Date(stop.arrival_time).toLocaleString(),
        departure: new Date(stop.departure_time).toLocaleString(),
        stayHours: 0,
      }))
    : scheduledStops;
  const itineraryLegs: ScheduledLeg[] = hasBackendSchedule
    ? (backendSchedule?.legs ?? []).map((leg) => ({
        from: leg.from_stop,
        to: leg.to_stop,
        distanceKm: leg.distance_km,
        durationMins: leg.duration_minutes,
      }))
    : scheduledLegs;
  const itineraryDistanceKm = hasBackendSchedule
    ? itineraryLegs.reduce((total, leg) => total + leg.distanceKm, 0)
    : totalDistanceKm;
  const itineraryTravelMins = hasBackendSchedule
    ? backendSchedule?.total_travel_minutes ??
      itineraryLegs.reduce((total, leg) => total + leg.durationMins, 0)
    : totalTravelMins;
  const fuelLiters = (totalDistanceKm / mileage).toFixed(1);
  const fuelTotalCost = Math.round(parseFloat(fuelLiters) * fuelPricePerLiter);
  const hotelEstimatedTotal = totalNights * rooms * 3500;

  const backendMapStopsRaw =
    (backendTripPlan?.schedule?.stops?.length ? backendTripPlan.schedule.stops : backendRoute?.stops) ?? [];
  const backendMapStops = backendMapStopsRaw
    .filter(
      (stop) =>
        typeof stop.latitude === "number" &&
        typeof stop.longitude === "number" &&
        Number.isFinite(stop.latitude) &&
        Number.isFinite(stop.longitude)
    )
    .map((stop, index) => ({
      name: index === 0 ? `${stop.name} (Origin)` : stop.name,
      lat: stop.latitude as number,
      lng: stop.longitude as number,
      ...(index > 0 ? { stayMinutes: stop.stay_duration_minutes ?? 1440 } : {}),
    }));

  const mapStops =
    hasResolvedRoute && resolvedOriginCoords
      ? [
          {
            name: `${resolvedOriginCoords.name} (Origin)`,
            lat: resolvedOriginCoords.lat,
            lng: resolvedOriginCoords.lng,
          },
          ...resolvedDestinationStops.map((d) => ({
            name: d.name,
            lat: d.lat,
            lng: d.lng,
            stayMinutes: d.stayDays * 24 * 60,
          })),
        ]
      : backendMapStops;

  const corridorPlaces =
    hasResolvedRoute && resolvedOriginCoords && resolvedDestinationStops.length > 0
      ? [
          {
            name: `${resolvedDestinationStops[0].name} Heritage Waypoint`,
            category: "Heritage",
            fitScore: 0.94,
            detourKm: 4.2,
            extraDurationMins: 45,
            source: "Ministry of Tourism (Incredible India)",
            uncertainty: "EDITORIAL_DISCOVERY",
            lat: (resolvedOriginCoords.lat + resolvedDestinationStops[0].lat) / 2,
            lng: (resolvedOriginCoords.lng + resolvedDestinationStops[0].lng) / 2,
          },
          {
            name: `${resolvedDestinationStops[resolvedDestinationStops.length - 1].name} Scenic Overlook`,
            category: "Scenic",
            fitScore: 0.91,
            detourKm: 6.8,
            extraDurationMins: 60,
            source: "PostGIS Spatial Engine",
            uncertainty: "EDITORIAL_DISCOVERY",
            lat: resolvedDestinationStops[resolvedDestinationStops.length - 1].lat,
            lng: resolvedDestinationStops[resolvedDestinationStops.length - 1].lng,
          },
        ]
      : [];

  const weatherStops: StopWeather[] = hasResolvedRoute
    ? [
        {
          stopName: origin.trim(),
          temperatureC: 28,
          condition: "sunny",
          humidityPercent: 55,
          monsoonRisk: "low",
        },
        ...resolvedDestinationStops.map((d) => {
          const isMountain = d.name.toLowerCase().match(/(coorg|shimla|manali|gangtok|munnar|leh|darjeeling|ooty)/);
          return {
            stopName: d.name,
            temperatureC: isMountain ? 18 : 31,
            condition: (isMountain ? "foggy" : "cloudy") as "sunny" | "cloudy" | "rainy" | "foggy",
            humidityPercent: isMountain ? 82 : 50,
            monsoonRisk: (isMountain ? "moderate" : "low") as "low" | "moderate" | "severe",
            ghatCaution: isMountain ? "Mountain pass / ghat corridor; low-beam headlights advised." : undefined,
          };
        }),
      ]
    : [];

  const handleVoiceTranscript = (text: string) => {
    const lower = text.toLowerCase();
    for (const [cityName] of Object.entries(INDIA_LOCATIONS)) {
      if (lower.includes(cityName.toLowerCase())) {
        if (!destinations.some((d) => d.name.toLowerCase() === cityName.toLowerCase())) {
          const coords = lookupLocation(cityName);
          setDestinations((prev) => [
            ...prev.filter((d) => d.name.trim().length > 0),
            {
              id: generateUniqueId("voice"),
              name: cityName,
              lat: coords.lat,
              lng: coords.lng,
              stayDays: 2,
              coordMatched: coords.matched,
            },
          ]);
        }
      }
    }
    if (lower.includes("flight") || lower.includes("fly") || lower.includes("plane")) setMode("flight");
    if (lower.includes("train") || lower.includes("rail")) setMode("train");
    if (lower.includes("bus")) setMode("bus");
    if (lower.includes("car")) setMode("car");
    if (lower.includes("bike") || lower.includes("motorcycle")) setMode("motorcycle");
  };

  const narrativeScript = !hasResolvedRoute
    ? unresolvedLocationMessage ||
      "Enter a supported origin city and at least one destination to build your travel itinerary."
    : isRoadVehicleMode
      ? `Your pan-India travel itinerary begins in ${origin.trim()}, connecting to ${resolvedDestinationStops
          .map((d) => d.name)
          .join(" and ")} across ${totalDistanceKm} kilometers. Total travel time is approximately ${Math.round(
          totalTravelMins / 60
        )} hours with fuel consumption estimated at ${fuelLiters} liters.`
      : `Your pan-India travel itinerary begins in ${origin.trim()}, connecting to ${resolvedDestinationStops
          .map((d) => d.name)
          .join(" and ")} by ${mode} across ${totalDistanceKm} kilometers, with estimated transit time of ${Math.max(
          1,
          Math.round(totalTravelMins / 60)
        )} hours.`;

  const isJobActive =
    activeJobStatus !== null &&
    !["SUCCEEDED", "FAILED", "CANCELLED", "PARTIAL"].includes(activeJobStatus);

  useEffect(() => {
    if (!activeJobId || demoMode) return;

    let disposed = false;
    let timeout: ReturnType<typeof setTimeout>;
    const pollJob = async () => {
      try {
        const response = await fetch(`/api/jobs/${activeJobId}`, { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new BackendRequestError(
            extractApiErrorDetail(data, "Unable to retrieve planning job status."),
            response.status
          );
        }
        if (disposed) return;

        setActiveJobStatus(data.status);
        setJobProgress(data.progress ?? null);
        setJobStage(typeof data.progress?.stage === "string" ? data.progress.stage : null);
        setJobFailedStage(
          typeof data.progress?.failed_stage === "string" ? data.progress.failed_stage : null
        );
        setJobEvents(data.timeline ?? []);
        setJobError(data.error?.message ?? null);
        setBackendTripPlan(data.result?.travel_plan ?? null);
        setBackendRoute(data.result?.route ?? null);
        setBackendMediaDiscovery(data.result?.media ?? null);
        if (["SUCCEEDED", "FAILED", "CANCELLED", "PARTIAL"].includes(data.status)) {
          return;
        }
        timeout = setTimeout(pollJob, Math.max(2, data.retry_after_seconds ?? 5) * 1000);
      } catch (error) {
        if (disposed) return;
        setApiError(error instanceof Error ? error.message : "Unable to retrieve planning job status.");
        if (!(error instanceof BackendRequestError) || (error.status ?? 500) >= 502) {
          setApiStatus("offline");
        }
      }
    };

    void pollJob();
    return () => {
      disposed = true;
      clearTimeout(timeout);
    };
  }, [activeJobId, demoMode]);

  const triggerPlanning = async () => {
    setIsPlanning(true);
    setApiError(null);
    setActiveJobId(null);
    setActiveJobStatus(null);
    setJobStage(null);
    setJobFailedStage(null);
    setJobError(null);
    setBackendTripPlan(null);
    setBackendRoute(null);
    setBackendMediaDiscovery(null);
    setSubmittedModules({ media: includeMedia, travel: includeTravel, route: includeRoute });

    try {
      const isUploadSubmission = includeMedia && mediaSourceMode === "upload";
      const { products, routeRequest, tripBrief, tripSeed } = buildDashboardWorkflowSubmission({
        includeMedia,
        includeTravel,
        includeRoute,
        demoMode,
        mediaUrl,
        hasMediaFile: isUploadSubmission && Boolean(mediaFile),
        origin: originState,
        destinations,
        startDate,
        endDate,
        adults,
        rooms,
        preferredMode: preferredBackendModeMap[mode],
        avgSpeedKmh: avgSpeed,
        mileageKmpl: mileage,
        fuelPricePerLiter,
      });

      if (demoMode) {
        const demoId = `local-demo-${crypto.randomUUID()}`;
        setServerTripId(demoId);
        setPlannedVersion((version) => version + 1);
        setActiveJobId(demoId);
        setActiveJobStatus("SUCCEEDED");
        setJobProgress({ tasks_completed: products.length, tasks_total: products.length });
        setJobEvents([{ event_type: "local_demo_simulation_completed" }]);
        return;
      }

      let tripId: string | null = null;
      if (includeTravel && tripBrief) {
        const createResponse = await fetch("/api/trips", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brief: tripBrief }),
        });
        const tripData = await createResponse.json().catch(() => ({}));
        if (!createResponse.ok) {
          throw new BackendRequestError(
            extractApiErrorDetail(tripData, "Unable to save the trip brief."),
            createResponse.status
          );
        }
        tripId = tripData.id;
        setServerTripId(tripData.id);
        setPlannedVersion(tripData.current_version);
      } else {
        setServerTripId("");
      }

      const headers = {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      };
      let jobResponse: Response;
      if (isUploadSubmission && mediaFile) {
        const formData = new FormData();
        formData.append("file", mediaFile);
        formData.append("products", JSON.stringify(products));
        if (includeTravel && tripId) {
          formData.append("trip_id", tripId);
        }
        if (tripSeed) {
          formData.append("trip_seed", JSON.stringify(tripSeed));
        }
        if (includeRoute && routeRequest) {
          formData.append("route_request", JSON.stringify(routeRequest));
        }
        jobResponse = await fetch("/api/discovery/media/upload", {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: formData,
        });
      } else if (includeTravel && tripId) {
        jobResponse = await fetch(`/api/trips/${tripId}/plans`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            products,
            ...(includeMedia ? { media_url: mediaUrl } : {}),
          }),
        });
      } else if (includeMedia) {
        jobResponse = await fetch("/api/discovery/media", {
          method: "POST",
          headers,
          body: JSON.stringify({
            products,
            media_url: mediaUrl,
            ...(tripSeed ? { trip_seed: tripSeed } : {}),
            ...(includeRoute && routeRequest ? { route_request: routeRequest } : {}),
          }),
        });
      } else {
        jobResponse = await fetch("/api/optimization/routes", {
          method: "POST",
          headers,
          body: JSON.stringify({ products, route_request: routeRequest }),
        });
      }

      const jobData = await jobResponse.json().catch(() => ({}));
      if (!jobResponse.ok) {
        throw new BackendRequestError(
          extractApiErrorDetail(jobData, "Unable to start the selected workflow."),
          jobResponse.status
        );
      }
      setActiveJobId(jobData.job_id);
      setActiveJobStatus(jobData.status);
      setApiStatus("connected");
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Unable to submit trip planning request.");
      if (
        error instanceof LocationResolutionError ||
        (error instanceof BackendRequestError && (error.status ?? 500) < 502)
      ) {
        // Location resolution or 4xx backend rejection leaves API connectivity intact
      } else if (error instanceof BackendRequestError || error instanceof TypeError) {
        setApiStatus("offline");
      }
    } finally {
      setIsPlanning(false);
    }
  };

  const cancelPlanning = async () => {
    if (!activeJobId || demoMode) return;
    setApiError(null);
    try {
      const response = await fetch(`/api/jobs/${activeJobId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelled from the trip planning dashboard" }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail ?? "Unable to cancel planning job.");
      }
      setActiveJobStatus(data.status);
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Unable to cancel planning job.");
    }
  };

  const handleExportPdf = async () => {
    setIsExporting(true);
    setApiError(null);

    try {
      if (demoMode) {
        if (!hasResolvedRoute) {
          throw new LocationResolutionError(
            unresolvedLocationMessage ||
              "Enter a supported origin city and at least one destination before exporting."
          );
        }
        const printWindow = window.open("", "_blank");
        if (!printWindow) {
          throw new Error("Allow pop-ups to open the local demo export.");
        }

        const destinationRows = validDestinations
          .map(
            (destination) =>
              `<li>${escapeHtml(destination.name)} — ${destination.stayDays} nights</li>`
          )
          .join("");
        printWindow.document.write(`<!doctype html>
          <html lang="en">
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1">
              <title>Local demo trip plan</title>
              <style>
                body { font: 16px Arial, sans-serif; color: #17241d; margin: 40px; }
                .notice { padding: 12px; border: 1px solid #b7791f; background: #fffaf0; }
                button { padding: 10px 16px; margin: 16px 0; cursor: pointer; }
                @media print { button { display: none; } body { margin: 0; } }
              </style>
            </head>
            <body>
              <h1>Trip plan — local demo</h1>
              <p class="notice">Demo estimate only. This document was generated locally; it is not a backend-generated or verified itinerary.</p>
              <p><strong>Origin:</strong> ${escapeHtml(origin)}</p>
              <p><strong>Travel dates:</strong> ${escapeHtml(startDate)} to ${escapeHtml(endDate)}</p>
              <p><strong>Travel mode:</strong> ${escapeHtml(mode)}</p>
              <h2>Destinations</h2>
              <ul>${destinationRows}</ul>
              <p><strong>Estimated distance:</strong> ${totalDistanceKm} km</p>
              <p><strong>Estimated driving time:</strong> ${Math.floor(totalTravelMins / 60)}h ${totalTravelMins % 60}m</p>
              <p><strong>Estimated fuel:</strong> ${fuelLiters} L</p>
              <button onclick="window.print()">Print / Save as PDF</button>
            </body>
          </html>`);
        printWindow.document.close();
        return;
      }

      if (!serverTripId) {
        throw new Error("Save a trip brief before exporting a PDF.");
      }

      const downloadArtifactBlob = async (artifactId: string) => {
        const downloadRes = await fetch(`/api/artifacts/${artifactId}/download`, {
          cache: "no-store",
        });
        if (!downloadRes.ok) {
          let errDetail = `Download failed (HTTP ${downloadRes.status}).`;
          try {
            const errJson = await downloadRes.json();
            if (errJson?.detail) errDetail = String(errJson.detail);
          } catch {
            // Non-JSON error body
          }
          throw new Error(errDetail);
        }

        const blob = await downloadRes.blob();
        const disposition = downloadRes.headers.get("content-disposition") || "";
        const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
        const filename = filenameMatch?.[1] || `SWENA_Itinerary_${serverTripId}.pdf`;

        const objectUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = filename;
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };

      const response = await fetch(`/api/trips/${serverTripId}/exports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trip_version: plannedVersion, format: "pdf" }),
      });
      const exportData = await response.json();
      if (!response.ok) {
        throw new Error(exportData.detail ?? "Unable to create the PDF export.");
      }

      if (exportData.status === "completed") {
        await downloadArtifactBlob(exportData.artifact_id);
        return;
      }

      for (let attempt = 0; attempt < 30; attempt += 1) {
        const artifactResponse = await fetch(`/api/artifacts/${exportData.artifact_id}`, {
          cache: "no-store",
        });
        const artifact = await artifactResponse.json();
        if (!artifactResponse.ok) {
          throw new Error(artifact.detail ?? "Unable to retrieve PDF export status.");
        }
        if (artifact.status === "completed") {
          await downloadArtifactBlob(exportData.artifact_id);
          return;
        }
        if (artifact.status === "failed") {
          throw new Error("The backend could not generate this PDF.");
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      throw new Error("PDF generation is still processing. Try again shortly.");
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Unable to export trip PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  const resolvedModelDisplay = buildModelStatusDisplay({
    apiStatus,
    modelStatus,
    completedModelUsed: backendTripPlan?.agentic_itinerary?.model_used ?? null,
  });
  const mediaTripProgress = activeJobId
    ? buildMediaTripProgressDisplay({
        jobStatus: activeJobStatus,
        progressStage: jobStage,
        failedStage: jobFailedStage,
        includeMedia: submittedModules.media,
        includeTravel: submittedModules.travel,
        includeRoute: submittedModules.route,
        mediaDiscovery: backendMediaDiscovery,
        hasTripPlan: Boolean(backendTripPlan?.schedule),
        hasRoute: Boolean(backendRoute?.stops?.length),
        jobError,
      })
    : null;

  return (
    <div className="pt-24 pb-16 px-4 sm:px-6 max-w-6xl mx-auto space-y-8">
      <datalist id="india-city-suggestions">
        {Object.keys(INDIA_LOCATIONS).map((cityName) => (
          <option key={cityName} value={cityName} />
        ))}
      </datalist>

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-zinc-800">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#14171D] border border-zinc-800 text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-2.5">
            <Globe2 className="h-3.5 w-3.5 text-zinc-400" />
            <span>Pan-India Trip Planner</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-zinc-100">
            Trip Planning Console
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Build your trip from scratch with live flights, trains, hotels, fuel rates, and Gemini synthesis.
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {user?.isLocalAuth ? (
            <div className="bg-[#14171D] px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 text-amber-200 border border-amber-500/30">
              <span className="h-2 w-2 rounded-full bg-amber-300" />
              <span>Local backend auth bypass</span>
            </div>
          ) : demoMode ? (
            <div className="bg-[#14171D] px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 text-amber-200 border border-amber-500/30">
              <span className="h-2 w-2 rounded-full bg-amber-300" />
              <span>Local demo — protected actions simulated</span>
            </div>
          ) : apiStatus === "connected" ? (
            <div className="bg-[#14171D] px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 text-zinc-200 border border-zinc-800">
              <span className="h-2 w-2 rounded-full bg-zinc-200 animate-pulse" />
              <span>FastAPI Backend Active</span>
            </div>
          ) : (
            <div className="bg-[#14171D] px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 text-zinc-400 border border-zinc-800">
              <span className="h-2 w-2 rounded-full bg-zinc-500" />
              <span>Local Constraint Engine</span>
            </div>
          )}

          <div
            title={resolvedModelDisplay.tooltip}
            aria-label={`Itinerary model status: ${resolvedModelDisplay.badgeText}`}
            className={`bg-[#14171D] px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 border ${
              resolvedModelDisplay.state === "selected"
                ? "text-zinc-200 border-zinc-800"
                : resolvedModelDisplay.state === "checking"
                  ? "text-zinc-300 border-zinc-800"
                  : resolvedModelDisplay.state === "degraded"
                    ? "text-amber-200 border-amber-500/30"
                    : "text-zinc-400 border-zinc-800"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                resolvedModelDisplay.state === "selected"
                  ? "bg-emerald-400"
                  : resolvedModelDisplay.state === "checking"
                    ? "bg-zinc-300 animate-pulse"
                    : resolvedModelDisplay.state === "degraded"
                      ? "bg-amber-400"
                      : "bg-zinc-500"
              }`}
            />
            <span className="font-mono max-w-[260px] truncate">{resolvedModelDisplay.badgeText}</span>
            {resolvedModelDisplay.scopeTag && (
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
                {resolvedModelDisplay.scopeTag}
              </span>
            )}
          </div>

          {resolvedModelDisplay.completedRunLabel && (
            <div
              title="Actual model reported for the completed itinerary above (may differ from startup selection after failover or remote worker routing)."
              className="bg-[#14171D] border border-zinc-800 px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 text-zinc-300"
            >
              <Sparkles className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <span className="font-mono max-w-[240px] truncate">
                {resolvedModelDisplay.completedRunLabel}
              </span>
            </div>
          )}

          <div className="bg-[#14171D] border border-zinc-800 px-3.5 py-2 rounded-xl text-xs flex items-center gap-2">
            <span className="text-zinc-400">Version:</span>
            <span className="font-mono font-bold text-zinc-100">v{plannedVersion}</span>
          </div>
          <div className="bg-[#14171D] border border-zinc-800 px-3.5 py-2 rounded-xl text-xs flex items-center gap-2">
            <span className="text-zinc-400">Mode:</span>
            <span className="capitalize font-semibold text-zinc-100">{mode}</span>
          </div>
        </div>
      </div>

      {apiError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200"
        >
          {apiError}
        </div>
      )}
      {user?.isLocalAuth && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-sm text-amber-100"
        >
          Local auth bypass is enabled. Requests use a shared development identity without
          credentials; keep this backend private and disable the bypass before any deployment.
        </div>
      )}
      {demoMode && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-sm text-amber-100 sm:flex-row sm:items-center sm:justify-between">
          <span>
            Local demo mode uses simulated planning and a printable estimate only. It does not call
            protected backend endpoints or perform media discovery, route optimization, or verified exports.
          </span>
          <button
            onClick={login}
            className="self-start rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white sm:self-auto"
          >
            Sign in for backend actions
          </button>
        </div>
      )}
      {activeJobId && (
        <div
          role="status"
          aria-live="polite"
          className="mb-6 rounded-2xl border border-zinc-800 bg-[#111317] p-5 shadow-xl shadow-black/30"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5 text-sm text-zinc-100">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${
                  activeJobStatus === "FAILED"
                    ? "border-red-500/40 bg-red-950/40 text-red-200"
                    : activeJobStatus === "PARTIAL"
                      ? "border-amber-500/40 bg-amber-950/40 text-amber-200"
                      : "border-zinc-700 bg-zinc-800/90 text-zinc-100"
                }`}
              >
                Workflow: {activeJobStatus ?? "PENDING"}
              </span>
              {jobProgress && Number(jobProgress.tasks_total ?? 0) > 0 && (
                <span className="text-xs text-zinc-400">
                  {Number(jobProgress.tasks_completed ?? 0)}/{Number(jobProgress.tasks_total ?? 0)} tasks complete
                </span>
              )}
              {jobEvents.length > 0 && (
                <span className="text-xs text-zinc-500">
                  Latest event: <span className="font-mono text-zinc-300">{jobEvents[jobEvents.length - 1].event_type}</span>
                </span>
              )}
            </div>
            {isJobActive && (
              <button
                onClick={cancelPlanning}
                className="self-start rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-950/50 sm:self-auto"
              >
                Cancel workflow
              </button>
            )}
          </div>

          {mediaTripProgress && (
            <div className="mt-3 space-y-2 rounded-xl border border-zinc-800/80 bg-[#0B0D10] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">{mediaTripProgress.headline}</span>
              </div>
              <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {mediaTripProgress.steps.map((step, idx) => (
                  <li
                    key={step.id}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                      step.status === "done"
                        ? "border-emerald-500/30 bg-emerald-950/20 text-emerald-200"
                        : step.status === "active"
                          ? "border-zinc-500 bg-zinc-800/80 text-zinc-100"
                          : step.status === "warning"
                            ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                            : step.status === "error"
                              ? "border-red-500/40 bg-red-950/30 text-red-200"
                              : "border-zinc-800 bg-[#14171D] text-zinc-500"
                    }`}
                  >
                    <span className="font-mono text-[10px]">
                      {step.status === "done" ? "✓" : step.status === "active" ? "…" : `${idx + 1}.`}
                    </span>
                    <span>{step.label}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {activeJobStatus === "SUCCEEDED" && (
            <p className="mt-2 text-xs text-zinc-400">
              {demoMode
                ? "Local demo simulation finished; no protected backend processing or verification occurred."
                : backendTripPlan
                  ? "The backend-generated itinerary and live provider results are shown below."
                  : backendMediaDiscovery
                    ? backendMediaDiscovery.summary
                    : "The backend completed the selected products, but this request did not return a trip itinerary. Select Trip planning to generate one."}
            </p>
          )}

          {backendMediaDiscovery && (
            <section className="mt-4 space-y-4 rounded-xl border border-zinc-800/90 bg-[#0B0D10] p-5">
              <div className="flex flex-col gap-2 border-b border-zinc-800 pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-zinc-100">Discovered Media Locations</h3>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                        backendMediaDiscovery.status === "verified"
                          ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-200"
                          : backendMediaDiscovery.status === "inaccessible"
                            ? "border-red-500/40 bg-red-950/40 text-red-200"
                            : "border-amber-500/40 bg-amber-950/40 text-amber-200"
                      }`}
                    >
                      {backendMediaDiscovery.status.replace(/_/g, " ")}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">{backendMediaDiscovery.summary}</p>
                </div>
                {backendMediaDiscovery.source_url &&
                  (/^https?:\/\//i.test(backendMediaDiscovery.source_url) ? (
                    <a
                      href={backendMediaDiscovery.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                    >
                      <span>Source media</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : backendMediaDiscovery.source_url.startsWith("upload://") ? (
                    <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Uploaded: {backendMediaDiscovery.source_url.slice("upload://".length)}</span>
                    </span>
                  ) : null)}
              </div>

              {(backendMediaDiscovery.uncertainty_flags.asr_low_confidence ||
                backendMediaDiscovery.uncertainty_flags.ocr_sparse ||
                backendMediaDiscovery.uncertainty_flags.visual_ambiguous ||
                backendMediaDiscovery.uncertainty_flags.duration_mismatch) && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                    Uncertainty Flags:
                  </span>
                  {backendMediaDiscovery.uncertainty_flags.asr_low_confidence && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-950/30 px-2 py-0.5 text-[11px] text-amber-200">
                      Low caption / ASR confidence
                    </span>
                  )}
                  {backendMediaDiscovery.uncertainty_flags.ocr_sparse && (
                    <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300">
                      Sparse OCR text
                    </span>
                  )}
                  {backendMediaDiscovery.uncertainty_flags.visual_ambiguous && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-950/30 px-2 py-0.5 text-[11px] text-amber-200">
                      Visual evidence ambiguous
                    </span>
                  )}
                  {backendMediaDiscovery.uncertainty_flags.duration_mismatch && (
                    <span className="rounded-md border border-amber-500/30 bg-amber-950/30 px-2 py-0.5 text-[11px] text-amber-200">
                      Duration mismatch
                    </span>
                  )}
                </div>
              )}

              {mediaDiscoveryDisplay && mediaDiscoveryDisplay.verifiedPlaces.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                    Verified Places ({mediaDiscoveryDisplay.verifiedPlaces.length})
                  </p>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {mediaDiscoveryDisplay.verifiedPlaces.map((place, index) => (
                      <div
                        key={`${place.primary_name}-${place.latitude.toFixed(4)}-${place.longitude.toFixed(4)}-${index}`}
                        className="rounded-xl border border-emerald-500/30 bg-[#14171D] p-3.5 text-xs space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-zinc-100">{place.primary_name}</p>
                            <p className="text-zinc-400">{place.locality}</p>
                          </div>
                          <span className="rounded-md border border-emerald-500/30 bg-emerald-950/40 px-2 py-0.5 font-mono text-[11px] text-emerald-200">
                            {Math.round(place.confidence * 100)}% verified
                          </span>
                        </div>
                        {place.corroborating_evidence && place.corroborating_evidence.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {place.corroborating_evidence.map((clue) => (
                              <span
                                key={clue}
                                className="rounded border border-zinc-800 bg-[#0B0D10] px-2 py-0.5 text-[11px] text-zinc-300"
                              >
                                {clue}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-1">
                          <span className="font-mono text-[11px] text-zinc-500">
                            {place.latitude.toFixed(4)}, {place.longitude.toFixed(4)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              addDiscoveredPlaceToDestinations(
                                place.primary_name,
                                place.latitude,
                                place.longitude
                              )
                            }
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:border-zinc-500 hover:text-white"
                          >
                            + Add stop
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {mediaDiscoveryDisplay && mediaDiscoveryDisplay.unverifiedSuggestions.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                    Unverified Suggestions ({mediaDiscoveryDisplay.unverifiedSuggestions.length})
                  </p>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {mediaDiscoveryDisplay.unverifiedSuggestions.map((candidate, index) => (
                      <div
                        key={getMediaCandidateKey(candidate, index)}
                        className="rounded-xl border border-amber-500/30 bg-[#14171D] p-3.5 text-xs space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-zinc-100">{candidate.name}</p>
                            <p className="text-zinc-400">
                              {[candidate.locality, candidate.state].filter(Boolean).join(", ") || "India"}
                            </p>
                          </div>
                          <span className="font-mono text-[11px] text-amber-300">
                            {Math.round(candidate.confidence * 100)}%
                          </span>
                        </div>
                        {candidate.explanation && (
                          <p className="text-zinc-300">{candidate.explanation}</p>
                        )}
                        {candidate.matched_clues && candidate.matched_clues.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {candidate.matched_clues.map((clue) => (
                              <span
                                key={clue}
                                className="rounded border border-zinc-800 bg-[#0B0D10] px-2 py-0.5 text-[11px] text-zinc-300"
                              >
                                {clue}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[11px] text-zinc-500">
                            {candidate.match_type ?? "fused"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              addDiscoveredPlaceToDestinations(
                                candidate.name,
                                candidate.latitude,
                                candidate.longitude
                              )
                            }
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:border-zinc-500 hover:text-white"
                          >
                            + Add stop
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {mediaDiscoveryDisplay && mediaDiscoveryDisplay.verifiedPlaces.length === 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3.5 py-2.5 text-xs text-amber-200">
                  {backendTripPlan?.destination_source === "media_inferred"
                    ? "Unverified stops inferred from the linked media were used to build the itinerary below."
                    : mediaDiscoveryDisplay.unverifiedSuggestions.length > 0
                      ? backendMediaDiscovery.planning_message ||
                        "Candidate locations were found in the linked media. Click + Add stop on your intended destinations or review the suggestions above."
                      : backendMediaDiscovery.planning_message || backendMediaDiscovery.summary}
                </div>
              )}
            </section>
          )}

          {backendTripPlan?.schedule && (
            <section className="mt-4 space-y-5 rounded-xl border border-zinc-800/90 bg-[#0B0D10] p-5">
              <div className="flex flex-col gap-2 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-zinc-100">Backend-generated itinerary</h3>
                    {backendTripPlan.destination_source === "media_inferred" ? (
                      <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-950/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                        Inferred from media (unverified)
                      </span>
                    ) : backendTripPlan.destination_source === "verified_media" ? (
                      <span className="inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-950/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-200">
                        Verified media stops
                      </span>
                    ) : null}
                    {backendTripPlan.media_source_url &&
                      (/^https?:\/\//i.test(backendTripPlan.media_source_url) ? (
                        <a
                          href={backendTripPlan.media_source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                        >
                          <span>Source media</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : backendTripPlan.media_source_url.startsWith("upload://") ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                          <Upload className="h-3 w-3" />
                          <span>Uploaded: {backendTripPlan.media_source_url.slice("upload://".length)}</span>
                        </span>
                      ) : null)}
                  </div>
                  {backendTripPlan.media_inferred_stops && backendTripPlan.media_inferred_stops.length > 0 && (
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Media stops:{" "}
                      {backendTripPlan.media_inferred_stops
                        .map((s) =>
                          s.first_mention_seconds != null
                            ? `${s.name} (@${Math.round(s.first_mention_seconds)}s)`
                            : s.name
                        )
                        .join(" → ")}
                    </p>
                  )}
                  {backendTripPlan.schedule.legs && backendTripPlan.schedule.legs.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
                      {backendTripPlan.schedule.legs.map((leg) => (
                        <span key={`${leg.from_stop}-${leg.to_stop}`}>
                          {leg.from_stop} → {leg.to_stop}: {leg.distance_km.toFixed(1)} km · {leg.duration_minutes} min
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {backendTripPlan.budget_summary?.known_total && (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {backendTripPlan.fuel_price?.petrol_price_per_liter && (
                      <div className="rounded-lg border border-zinc-800 bg-[#14171D] px-3 py-2 text-right">
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Live Petrol (OpenFuel · {backendTripPlan.fuel_price.city})
                        </p>
                        <p className="font-mono text-xs font-semibold text-zinc-100">
                          {backendTripPlan.fuel_price.petrol_price_per_liter.currency}{" "}
                          {Number(backendTripPlan.fuel_price.petrol_price_per_liter.amount).toFixed(2)}/L
                        </p>
                      </div>
                    )}
                    <div className="rounded-lg border border-zinc-800 bg-[#14171D] px-3 py-2 text-right">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500">Known Cost Estimate</p>
                      <p className="font-mono text-sm font-semibold text-zinc-100">
                        {backendTripPlan.budget_summary.known_total.currency}{" "}
                        {Number(backendTripPlan.budget_summary.known_total.amount).toLocaleString()}
                      </p>
                      {backendTripPlan.budget_summary.is_complete === false && (
                        <p className="text-[10px] text-amber-300/90">Some fares/tolls unverified</p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {backendTripPlan.schedule.stops?.map((stop) => (
                  <li
                    key={`${stop.position}-${stop.name}`}
                    className="rounded-lg border border-zinc-800 bg-[#14171D] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-zinc-800 font-mono text-[11px] font-semibold text-zinc-200">
                        {stop.position + 1}
                      </span>
                      <span className="font-semibold text-zinc-100">{stop.name}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-zinc-400">
                      {new Date(stop.arrival_time).toLocaleString()} – {new Date(stop.departure_time).toLocaleString()}
                    </p>
                  </li>
                ))}
              </ol>

              {backendTripPlan.agentic_itinerary && (
                <div className="space-y-3 border-t border-zinc-800 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      Agentic Itinerary ({backendTripPlan.agentic_itinerary.model_used ?? "gemini-3.8-flash"})
                    </h4>
                    {backendTripPlan.agentic_itinerary.grounded_in_live_offers && (
                      <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-0.5 text-[10px] font-medium text-zinc-200">
                        Grounded in live offers
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-200">{backendTripPlan.agentic_itinerary.summary}</p>
                  {backendTripPlan.agentic_itinerary.days && backendTripPlan.agentic_itinerary.days.length > 0 && (
                    <div className="grid gap-3 md:grid-cols-2">
                      {backendTripPlan.agentic_itinerary.days.map((day) => (
                        <div key={day.day_number} className="rounded-xl border border-zinc-800 bg-[#14171D] p-3.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-zinc-100">
                              Day {day.day_number}: {day.title}
                            </p>
                            <span className="font-mono text-[11px] text-zinc-400">{day.date}</span>
                          </div>
                          {(day.recommended_flight || day.recommended_train || day.recommended_hotel) && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {day.recommended_flight && (
                                <span className="rounded border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-200">
                                  Flight: {day.recommended_flight}
                                </span>
                              )}
                              {day.recommended_train && (
                                <span className="rounded border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-200">
                                  Train: {day.recommended_train}
                                </span>
                              )}
                              {day.recommended_hotel && (
                                <span className="rounded border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-200">
                                  Hotel: {day.recommended_hotel}
                                </span>
                              )}
                            </div>
                          )}
                          {day.activities && day.activities.length > 0 && (
                            <ul className="mt-2.5 space-y-1.5 text-[11px] text-zinc-300">
                              {day.activities.map((act, idx) => (
                                <li key={`${day.day_number}-${idx}`} className="border-l border-zinc-700 pl-2.5">
                                  <span className="font-semibold text-zinc-100">{act.time_slot}:</span> {act.title} ({act.location}) — <span className="text-zinc-400">{act.notes}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {day.logistics_notes && (
                            <p className="mt-2 text-[11px] text-zinc-400">{day.logistics_notes}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {backendTripPlan.agentic_itinerary.caveats && backendTripPlan.agentic_itinerary.caveats.length > 0 && (
                    <ul className="list-disc pl-4 text-[11px] text-amber-300/90">
                      {backendTripPlan.agentic_itinerary.caveats.map((caveat, idx) => (
                        <li key={idx}>{caveat}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {backendTripPlan.flights && backendTripPlan.flights.length > 0 && (
                <div className="space-y-2.5 border-t border-zinc-800 pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <Plane className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Flights (SerpAPI Google Flights)</span>
                    </h4>
                    <span className="text-[11px] text-zinc-500">{backendTripPlan.flights.length} options</span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {backendTripPlan.flights.slice(0, 6).map((flight, idx) => (
                      <div
                        key={`${flight.flight_iata ?? flight.flight_number ?? flight.airline_name}-${idx}`}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-zinc-800 bg-[#14171D] p-4 text-xs transition-colors hover:border-zinc-700 hover:bg-[#191D25]"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              {flight.airline_logo && (
                                <img
                                  src={flight.airline_logo}
                                  alt={flight.airline_name}
                                  className="h-6 w-6 shrink-0 rounded bg-white/90 p-0.5 object-contain"
                                />
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-zinc-100">{flight.airline_name}</p>
                                {(flight.travel_class || flight.airplane) && (
                                  <p className="truncate text-[10px] text-zinc-400">
                                    {[flight.travel_class, flight.airplane].filter(Boolean).join(" · ")}
                                  </p>
                                )}
                              </div>
                            </div>
                            {(flight.flight_iata || flight.flight_number) && (
                              <span className="shrink-0 rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                                {flight.flight_iata ?? flight.flight_number}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-xs text-zinc-200">
                            <span>
                              {flight.departure_iata ?? flight.departure_airport} → {flight.arrival_iata ?? flight.arrival_airport}
                            </span>
                            {flight.duration_minutes != null && (
                              <span className="text-[11px] text-zinc-400">
                                {Math.floor(flight.duration_minutes / 60)}h {flight.duration_minutes % 60}m
                              </span>
                            )}
                          </div>
                          {flight.departure_scheduled && (
                            <p className="text-[11px] text-zinc-400">
                              {flight.departure_scheduled}
                              {flight.arrival_scheduled ? ` → ${flight.arrival_scheduled}` : ""}
                            </p>
                          )}
                        </div>
                        <div className="flex items-end justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
                          <div>
                            <p className="font-mono text-sm font-semibold text-zinc-100">
                              {flight.price
                                ? `${flight.price.currency} ${Number(flight.price.amount).toLocaleString()}`
                                : "Fare unquoted"}
                            </p>
                            <p className="text-[10px] text-zinc-400">
                              {flight.flight_status ??
                                (flight.stops ? `${flight.stops} stop${flight.stops > 1 ? "s" : ""}` : "Non-stop")}
                            </p>
                          </div>
                          {flight.booking_url && (
                            <a
                              href={flight.booking_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-100 transition-colors hover:bg-zinc-700"
                            >
                              <span>View</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {backendTripPlan.trains && backendTripPlan.trains.length > 0 && (
                <div className="space-y-2.5 border-t border-zinc-800 pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <TrainFront className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Trains (IRCTC Dev)</span>
                    </h4>
                    <span className="text-[11px] text-zinc-500">{backendTripPlan.trains.length} options</span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {backendTripPlan.trains.slice(0, 6).map((train, idx) => (
                      <div
                        key={`${train.train_number}-${idx}`}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-zinc-800 bg-[#14171D] p-4 text-xs transition-colors hover:border-zinc-700 hover:bg-[#191D25]"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-zinc-100">{train.train_name}</p>
                              {train.travel_class && (
                                <p className="truncate text-[10px] text-zinc-400">{train.travel_class}</p>
                              )}
                            </div>
                            <span className="shrink-0 rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                              #{train.train_number}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-xs text-zinc-200">
                            <span>
                              {train.from_station_code} → {train.to_station_code}
                            </span>
                            {train.travel_time && (
                              <span className="text-[11px] text-zinc-400">{train.travel_time}</span>
                            )}
                          </div>
                          {(train.departure_time || train.arrival_time) && (
                            <p className="text-[11px] text-zinc-400">
                              {train.departure_time ?? "--"} → {train.arrival_time ?? "--"}
                              {train.distance_km != null ? ` · ${train.distance_km} km` : ""}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
                          <p className="font-mono text-sm font-semibold text-zinc-100">
                            {train.fare
                              ? `${train.fare.currency} ${Number(train.fare.amount).toLocaleString()}`
                              : "Fare unquoted"}
                          </p>
                          {train.running_days && (
                            <span className="text-[10px] text-zinc-400">Days: {train.running_days}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {backendTripPlan.hotels && backendTripPlan.hotels.length > 0 && (
                <div className="space-y-2.5 border-t border-zinc-800 pt-4">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <Building2 className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Hotels (SerpAPI Google Hotels)</span>
                    </h4>
                    <span className="text-[11px] text-zinc-500">{backendTripPlan.hotels.length} properties</span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {backendTripPlan.hotels.slice(0, 6).map((hotel, idx) => (
                      <div
                        key={`${hotel.destination}-${hotel.name}-${idx}`}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-zinc-800 bg-[#14171D] p-4 text-xs transition-colors hover:border-zinc-700 hover:bg-[#191D25]"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold leading-snug text-zinc-100">
                                {hotel.name}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                                <span>{hotel.destination}</span>
                                {hotel.hotel_class && (
                                  <span className="rounded border border-zinc-700/80 bg-zinc-800/80 px-1.5 py-0.5 text-[10px] text-zinc-300">
                                    {hotel.hotel_class}
                                  </span>
                                )}
                              </div>
                            </div>
                            {hotel.thumbnail_url && (
                              <img
                                src={hotel.thumbnail_url}
                                alt={hotel.name}
                                className="h-12 w-12 shrink-0 rounded-lg border border-zinc-800 object-cover"
                              />
                            )}
                          </div>

                          {(hotel.overall_rating != null || hotel.reviews != null) && (
                            <div className="flex items-center gap-1.5 text-[11px]">
                              {hotel.overall_rating != null && (
                                <span className="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 font-semibold text-zinc-100">
                                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                  {hotel.overall_rating}
                                </span>
                              )}
                              {hotel.reviews != null && (
                                <span className="text-zinc-400">
                                  ({hotel.reviews.toLocaleString()} reviews)
                                </span>
                              )}
                            </div>
                          )}

                          {hotel.amenities && hotel.amenities.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {hotel.amenities.slice(0, 3).map((amenity) => (
                                <span
                                  key={amenity}
                                  className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                                >
                                  {amenity}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-end justify-between gap-2 border-t border-zinc-800/80 pt-3">
                          <div>
                            <p className="font-mono text-sm font-semibold text-zinc-100">
                              {hotel.rate_per_night
                                ? `${hotel.rate_per_night.currency} ${Number(hotel.rate_per_night.amount).toLocaleString()}`
                                : "Rate unavailable"}
                              {hotel.rate_per_night && (
                                <span className="font-sans text-[11px] font-normal text-zinc-400"> / night</span>
                              )}
                            </p>
                            {hotel.total_rate ? (
                              <p className="text-[11px] text-zinc-400">
                                Total {hotel.total_rate.currency} {Number(hotel.total_rate.amount).toLocaleString()}
                              </p>
                            ) : (
                              hotel.rate_unknown_reason && (
                                <p className="text-[11px] text-zinc-500">{hotel.rate_unknown_reason}</p>
                              )
                            )}
                          </div>
                          {hotel.booking_url && (
                            <a
                              href={hotel.booking_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-100 transition-colors hover:bg-zinc-700"
                            >
                              <span>View</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {backendTripPlan.provider_diagnostics &&
                backendTripPlan.provider_diagnostics.some((diag) => diag.status !== "available") && (
                  <div className="space-y-1 rounded-lg border border-zinc-800 bg-[#14171D] px-3.5 py-2.5 text-[11px] text-zinc-400">
                    {backendTripPlan.provider_diagnostics
                      .filter((diag) => diag.status !== "available")
                      .map((diag, idx) => (
                        <p key={`${diag.provider}-${idx}`}>
                          <span className="font-mono font-semibold text-zinc-300">[{diag.provider}]</span> {diag.message}
                        </p>
                      ))}
                  </div>
                )}
            </section>
          )}

          {activeJobStatus === "FAILED" && (
            <p role="alert" className="mt-2 text-xs text-red-200">
              Workflow failed: {jobError ?? "The backend could not complete this request."}
            </p>
          )}
          {activeJobStatus === "PARTIAL" && (
            <p className="mt-2 text-xs text-amber-200">
              {backendTripPlan
                ? backendTripPlan.destination_source === "verified_media"
                  ? "This itinerary uses independently verified locations from the linked media and ends at the last returned location."
                  : backendTripPlan.destination_source === "media_inferred"
                    ? "This itinerary uses unverified destination stops inferred from linked media captions and metadata."
                    : "No linked-media locations were independently verified, so this itinerary uses the destinations you entered."
                : backendMediaDiscovery?.planning_state === "needs_destination_selection"
                  ? `${backendMediaDiscovery.planning_message || backendMediaDiscovery.summary} Click + Add stop on any candidate above or enter destinations below to plan.`
                  : backendMediaDiscovery
                    ? backendMediaDiscovery.summary
                    : "Workflow finished with partial results. Check the selected products and media configuration; a complete itinerary may not have been generated."}
            </p>
          )}
        </div>
      )}

      {/* SPACIOUS INTERACTIVE TRIP BUILDER */}
      <section className="rounded-3xl border border-zinc-800 bg-[#111317] p-6 sm:p-8 shadow-2xl shadow-black/40 space-y-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-zinc-100 flex items-center gap-2.5">
              <Route className="h-5 w-5 text-zinc-400" />
              <span>Plan Your Trip</span>
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400">
              Start fresh with your own cities, dates, travelers, and transport mode.
            </p>
          </div>
          <VoiceBriefAssistant
            onTranscript={handleVoiceTranscript}
            narrativeText={narrativeScript}
          />
        </div>

        {/* Step 1: Products to Run */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              1. Workflow Modules
            </span>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-[#0B0D10] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setIncludeMedia(true);
                  setIncludeTravel(true);
                }}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  includeMedia && includeTravel
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Plan from media link
              </button>
              <button
                type="button"
                onClick={() => {
                  setIncludeMedia(false);
                  setIncludeTravel(true);
                }}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                  !includeMedia && includeTravel
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Manual destinations
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              {
                key: "travel",
                label: "Trip planning",
                desc: "Schedules, hotels, transit & Gemini itinerary",
                checked: includeTravel,
                toggle: () => setIncludeTravel((v) => !v),
              },
              {
                key: "media",
                label: "Media discovery",
                desc: "Extract verified stops from a video link",
                checked: includeMedia,
                toggle: () => setIncludeMedia((v) => !v),
              },
              {
                key: "route",
                label: "Route optimization",
                desc: "Optimize corridor sequence & travel times",
                checked: includeRoute,
                toggle: () => setIncludeRoute((v) => !v),
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                role="checkbox"
                aria-checked={item.checked}
                onClick={item.toggle}
                className={`flex items-start justify-between gap-3 rounded-2xl border p-4 text-left transition-all ${
                  item.checked
                    ? "border-zinc-500 bg-[#191D25] text-zinc-100 shadow-sm"
                    : "border-zinc-800 bg-[#0B0D10] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                <div>
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className="mt-1 block text-xs text-zinc-400">{item.desc}</span>
                </div>
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                    item.checked
                      ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                      : "border-zinc-700 bg-zinc-900 text-transparent"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>

          {includeMedia && (
            <div className="space-y-3 rounded-2xl border border-zinc-800 bg-[#0B0D10] p-4">
              <div className="inline-flex rounded-xl border border-zinc-800 bg-[#14171D] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMediaSourceMode("url");
                    setMediaFileError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    mediaSourceMode === "url"
                      ? "bg-zinc-100 text-zinc-950"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Media Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMediaSourceMode("upload");
                    setMediaFileError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    mediaSourceMode === "upload"
                      ? "bg-zinc-100 text-zinc-950"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload Video / Image</span>
                </button>
              </div>

              {mediaSourceMode === "url" ? (
                <>
                  <input
                    type="url"
                    value={mediaUrl}
                    onChange={(event) => setMediaUrl(event.target.value)}
                    placeholder="Paste YouTube video or direct media file URL"
                    aria-label="YouTube video or direct media file URL for media discovery"
                    className="w-full rounded-xl border border-zinc-800 bg-[#14171D] px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                  />
                  <p className="text-xs leading-relaxed text-zinc-400">
                    YouTube links use public captions, oEmbed metadata, and thumbnail OCR; direct media files must use a configured
                    allowed host. With Trip planning selected, you can leave Destinations blank to plan
                    automatically from clear media locations, or enter stops below to override.
                  </p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-zinc-700 bg-[#14171D] px-4 py-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-200 hover:text-white">
                      <Upload className="h-4 w-4 text-zinc-400" />
                      <span>
                        {mediaFile
                          ? `${mediaFile.name} (${(mediaFile.size / (1024 * 1024)).toFixed(2)} MB)`
                          : "Choose MP4, MOV, WebM, JPG, PNG, WebP, WAV, or MP3 (max 50 MB)"}
                      </span>
                      <input
                        type="file"
                        accept=".mp4,.mov,.m4v,.webm,.mkv,.avi,.jpg,.jpeg,.png,.webp,.wav,.mp3,.m4a"
                        aria-label="Upload video, image, or audio file for media discovery"
                        className="sr-only"
                        onChange={(event) => {
                          const picked = event.target.files?.[0] ?? null;
                          if (picked && picked.size > 50 * 1024 * 1024) {
                            setMediaFile(null);
                            setMediaFileError("Selected file exceeds the 50 MB upload limit.");
                            event.target.value = "";
                            return;
                          }
                          setMediaFileError(null);
                          setMediaFile(picked);
                        }}
                      />
                    </label>
                    {mediaFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setMediaFile(null);
                          setMediaFileError(null);
                        }}
                        className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-500 hover:text-white"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {mediaFileError && (
                    <p role="alert" className="text-xs text-red-300">
                      {mediaFileError}
                    </p>
                  )}
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Works for any downloaded YouTube, Instagram, or Facebook clip or screenshot. Runs local FFmpeg frame/audio extraction, RapidOCR, and faster-whisper speech-to-text, promoting places to Verified when on-screen text and speech corroborate.
                  </p>
                </>
              )}

              {!includeTravel && (
                <p className="text-xs leading-relaxed text-amber-300">
                  Media discovery alone does not create an itinerary. Select Trip planning as well to
                  request a full trip plan.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Origin & Dates */}
        <div className="space-y-3">
          <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
            2. Starting Point & Dates
          </span>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-5">
              <label className="block text-xs text-zinc-400 mb-1.5 font-medium">
                Origin City / Hub
              </label>
              <div className="relative">
                <MapPin className="h-4 w-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  list="india-city-suggestions"
                  value={origin}
                  onChange={(e) => handleOriginChange(e.target.value)}
                  placeholder="e.g. Mumbai, Delhi, Kolkata, Bengaluru or City (lat, lng)"
                  className={`w-full bg-[#0B0D10] border rounded-2xl pl-10 pr-4 py-3.5 text-sm sm:text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none ${
                    isOriginUnresolved
                      ? "border-amber-500/60 focus:border-amber-400"
                      : "border-zinc-800 focus:border-zinc-500"
                  }`}
                />
              </div>
              {isOriginUnresolved && (
                <p className="mt-1.5 text-[11px] text-amber-300">
                  Location &quot;{origin.trim()}&quot; could not be resolved. Choose a suggested city or enter coordinates as &quot;Name (lat, lng)&quot;.
                </p>
              )}
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs text-zinc-400 mb-1.5 font-medium">
                Departure
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full bg-[#0B0D10] border border-zinc-800 rounded-2xl px-3.5 py-3.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs text-zinc-400 mb-1.5 font-medium">
                Return
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-[#0B0D10] border border-zinc-800 rounded-2xl px-3.5 py-3.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-500"
              />
            </div>

            <div className="md:col-span-1">
              <div className="h-[50px] rounded-2xl border border-zinc-800 bg-[#14171D] flex flex-col items-center justify-center px-2">
                <span className="font-mono text-sm font-bold text-zinc-100">{diffDays}d</span>
                <span className="text-[10px] text-zinc-500">span</span>
              </div>
            </div>
          </div>
        </div>

        {/* Step 3: Travelers, Rooms & Transport Mode */}
        <div className="space-y-4">
          <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
            3. Travelers, Rooms & Transport Mode
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-[#0B0D10] px-4 py-3">
              <div>
                <span className="block text-xs text-zinc-400">Travelers</span>
                <span className="text-sm font-semibold text-zinc-100">
                  {adults} {adults === 1 ? "Adult" : "Adults"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease adults"
                  onClick={() => setAdults((n) => Math.max(1, n - 1))}
                  className="h-9 w-9 rounded-xl border border-zinc-800 bg-[#14171D] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-6 text-center font-mono text-sm font-bold text-zinc-100">
                  {adults}
                </span>
                <button
                  type="button"
                  aria-label="Increase adults"
                  onClick={() => setAdults((n) => Math.min(12, n + 1))}
                  className="h-9 w-9 rounded-xl border border-zinc-800 bg-[#14171D] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-zinc-800 bg-[#0B0D10] px-4 py-3">
              <div>
                <span className="block text-xs text-zinc-400">Hotel Rooms</span>
                <span className="text-sm font-semibold text-zinc-100">
                  {rooms} {rooms === 1 ? "Room" : "Rooms"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease rooms"
                  onClick={() => setRooms((n) => Math.max(1, n - 1))}
                  className="h-9 w-9 rounded-xl border border-zinc-800 bg-[#14171D] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-6 text-center font-mono text-sm font-bold text-zinc-100">
                  {rooms}
                </span>
                <button
                  type="button"
                  aria-label="Increase rooms"
                  onClick={() => setRooms((n) => Math.min(6, n + 1))}
                  className="h-9 w-9 rounded-xl border border-zinc-800 bg-[#14171D] text-zinc-200 hover:bg-zinc-800 flex items-center justify-center"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <button
              type="button"
              onClick={() => setMode("flight")}
              className={`flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-2xl text-xs sm:text-sm font-semibold border transition-all ${
                mode === "flight"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 shadow-md"
                  : "border-zinc-800 bg-[#0B0D10] text-zinc-300 hover:border-zinc-600 hover:bg-[#14171D]"
              }`}
            >
              <Plane className="h-5 w-5" />
              <span>Flight</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("car");
                setMileage(15.0);
              }}
              className={`flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-2xl text-xs sm:text-sm font-semibold border transition-all ${
                mode === "car"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 shadow-md"
                  : "border-zinc-800 bg-[#0B0D10] text-zinc-300 hover:border-zinc-600 hover:bg-[#14171D]"
              }`}
            >
              <Car className="h-5 w-5" />
              <span>Petrol Car</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("motorcycle");
                setMileage(40.0);
              }}
              className={`flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-2xl text-xs sm:text-sm font-semibold border transition-all ${
                mode === "motorcycle"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 shadow-md"
                  : "border-zinc-800 bg-[#0B0D10] text-zinc-300 hover:border-zinc-600 hover:bg-[#14171D]"
              }`}
            >
              <Bike className="h-5 w-5" />
              <span>Motorcycle</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("train")}
              className={`flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-2xl text-xs sm:text-sm font-semibold border transition-all ${
                mode === "train"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 shadow-md"
                  : "border-zinc-800 bg-[#0B0D10] text-zinc-300 hover:border-zinc-600 hover:bg-[#14171D]"
              }`}
            >
              <TrainFront className="h-5 w-5" />
              <span>Train</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("bus")}
              className={`flex flex-col items-center justify-center gap-2 py-3.5 px-3 rounded-2xl text-xs sm:text-sm font-semibold border transition-all ${
                mode === "bus"
                  ? "bg-zinc-100 text-zinc-950 border-zinc-100 shadow-md"
                  : "border-zinc-800 bg-[#0B0D10] text-zinc-300 hover:border-zinc-600 hover:bg-[#14171D]"
              }`}
            >
              <Bus className="h-5 w-5" />
              <span>Bus</span>
            </button>
          </div>

          {isRoadVehicleMode ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#0B0D10] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Mileage (km/L)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="5"
                    max="100"
                    value={mileage}
                    onChange={(e) => setMileage(Math.max(1, parseFloat(e.target.value) || 15))}
                    className="w-full bg-[#14171D] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 font-mono focus:outline-none focus:border-zinc-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1.5">Fallback Fuel Price (₹/L)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="50"
                    max="200"
                    value={fuelPricePerLiter}
                    onChange={(e) => setFuelPricePerLiter(Math.max(1, parseFloat(e.target.value) || 102.5))}
                    className="w-full bg-[#14171D] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 font-mono focus:outline-none focus:border-zinc-500"
                  />
                </div>
              </div>
              <p className="text-xs text-zinc-400">
                Uses OSRMRoute with exact stop coordinates for road distances and map routes, plus live petrol pricing via OpenFuel.
              </p>
            </div>
          ) : (
            <p className="rounded-2xl border border-zinc-800 bg-[#0B0D10] px-4 py-3 text-xs leading-relaxed text-zinc-400">
              {mode === "flight"
                ? "Fetches live flights and INR fares via SerpAPI Google Flights (no road fuel charges applied)."
                : mode === "train"
                  ? "Fetches direct Indian Railways trains via IRCTC Dev API (no flight calls or petrol charges applied)."
                  : "Plans intercity bus transit without petrol fuel assumptions; ticket fares remain unquoted unknowns."}
            </p>
          )}
        </div>

        {/* Step 4: Destinations & Stays */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                4. Destinations & Stays
              </span>
              {includeMedia && includeTravel && (
                <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                  Optional with media link
                </span>
              )}
            </div>
            <span className="text-xs text-zinc-500">
              {validDestinations.length} {validDestinations.length === 1 ? "stop" : "stops"} · {totalNights} nights
            </span>
          </div>

          <div className="space-y-3">
            {destinations.map((dest, idx) => (
              <div
                key={dest.id}
                className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-zinc-800 bg-[#14171D] p-4"
              >
                <div className="flex flex-col flex-1 gap-1.5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-800 font-mono text-xs font-bold text-zinc-100">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      list="india-city-suggestions"
                      value={dest.name}
                      onChange={(e) => updateDestination(dest.id, "name", e.target.value)}
                      placeholder="Destination city (e.g. Goa, Darjeeling, Jaipur or Place (lat, lng))"
                      className={`w-full bg-[#0B0D10] border rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-medium text-zinc-100 placeholder:text-zinc-500 focus:outline-none ${
                        dest.name.trim().length > 0 && !dest.coordMatched
                          ? "border-amber-500/60 focus:border-amber-400"
                          : "border-zinc-800 focus:border-zinc-500"
                      }`}
                    />
                  </div>
                  {dest.name.trim().length > 0 && !dest.coordMatched && (
                    <p className="pl-11 text-[11px] text-amber-300">
                      Destination &quot;{dest.name.trim()}&quot; could not be resolved to coordinates. Pick a suggested city or enter &quot;Place (lat, lng)&quot;.
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3">
                  <div className="flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-[#0B0D10] px-2.5 py-1.5">
                    <button
                      type="button"
                      aria-label={`Decrease nights for stop ${idx + 1}`}
                      onClick={() => updateDestination(dest.id, "stayDays", Math.max(1, dest.stayDays - 1))}
                      className="h-7 w-7 rounded-lg bg-[#14171D] text-zinc-300 hover:bg-zinc-800 flex items-center justify-center"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="px-2 font-mono text-xs font-semibold text-zinc-100">
                      {dest.stayDays} {dest.stayDays === 1 ? "night" : "nights"}
                    </span>
                    <button
                      type="button"
                      aria-label={`Increase nights for stop ${idx + 1}`}
                      onClick={() => updateDestination(dest.id, "stayDays", Math.min(14, dest.stayDays + 1))}
                      className="h-7 w-7 rounded-lg bg-[#14171D] text-zinc-300 hover:bg-zinc-800 flex items-center justify-center"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {destinations.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move stop ${idx + 1} up`}
                        disabled={idx === 0}
                        onClick={() => moveDestination(idx, -1)}
                        className="h-8 w-8 rounded-lg border border-zinc-800 bg-[#0B0D10] text-zinc-400 hover:text-zinc-100 disabled:opacity-30 flex items-center justify-center"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move stop ${idx + 1} down`}
                        disabled={idx === destinations.length - 1}
                        onClick={() => moveDestination(idx, 1)}
                        className="h-8 w-8 rounded-lg border border-zinc-800 bg-[#0B0D10] text-zinc-400 hover:text-zinc-100 disabled:opacity-30 flex items-center justify-center"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove stop ${idx + 1}`}
                        onClick={() => removeDestination(dest.id)}
                        className="h-8 w-8 rounded-lg border border-zinc-800 bg-[#0B0D10] text-zinc-400 hover:border-red-500/40 hover:text-red-300 flex items-center justify-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addDestination}
            className="w-full rounded-2xl border border-dashed border-zinc-700 bg-[#0B0D10] py-3 text-xs sm:text-sm font-semibold text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 transition-colors flex items-center justify-center gap-2"
          >
            <Plus className="h-4 w-4" />
            <span>Add Another Stop</span>
          </button>
        </div>

        {/* Big Primary CTA */}
        <div className="space-y-2 pt-2">
          <button
            type="button"
            onClick={triggerPlanning}
            disabled={
              isPlanning ||
              (!includeTravel && !includeMedia && !includeRoute) ||
              (includeMedia && (mediaSourceMode === "upload" ? !mediaFile : !mediaUrl.trim())) ||
              (isMediaAutoTripMode ? !isOriginReady : (includeTravel || includeRoute) && !hasEnteredRoute)
            }
            className="w-full py-4 rounded-2xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold flex items-center justify-center gap-2.5 text-base shadow-lg transition-all disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isPlanning ? (
              <>
                <RefreshCw className="h-5 w-5 animate-spin" />
                <span>Submitting workflow...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-5 w-5" />
                <span>
                  {isMediaAutoTripMode
                    ? "Plan Trip from Media"
                    : includeTravel
                      ? "Compile Trip Plan"
                      : includeMedia
                        ? "Discover Media Locations"
                        : "Optimize Route"}
                </span>
              </>
            )}
          </button>
          {isMediaAutoTripMode && !isOriginReady && (
            <p className="text-center text-xs text-zinc-400">
              {isOriginUnresolved
                ? unresolvedLocationMessage
                : "Enter your Origin city and provide a media link or uploaded file above to plan a trip from media."}
            </p>
          )}
          {!isMediaAutoTripMode && (includeTravel || includeRoute) && !hasEnteredRoute && (
            <p className="text-center text-xs text-zinc-400">
              Enter your Origin city and at least one Destination stop above to compile your trip.
            </p>
          )}
          {(isMediaAutoTripMode ? isOriginReady && Boolean(unresolvedLocationMessage) : (includeTravel || includeRoute) && hasEnteredRoute && Boolean(unresolvedLocationMessage)) && (
            <p role="alert" className="text-center text-xs text-amber-300">
              {unresolvedLocationMessage}
            </p>
          )}
        </div>
      </section>

      {/* OUTPUT TABS & ACTIONS */}
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-800 pb-3">
          <div className="flex items-center flex-wrap gap-2">
            <button
              onClick={() => setActiveTab("itinerary")}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === "itinerary"
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-[#14171D]"
              }`}
            >
              Solved Schedule
            </button>
            <button
              onClick={() => setActiveTab("map")}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === "map"
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-[#14171D]"
              }`}
            >
              Corridor Map
            </button>
            <button
              onClick={() => setActiveTab("budget")}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === "budget"
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-[#14171D]"
              }`}
            >
              Itemized Budget
            </button>
            <button
              onClick={() => setActiveTab("recommendations")}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === "recommendations"
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-[#14171D]"
              }`}
            >
              Corridor Places
            </button>
            <button
              onClick={() => setActiveTab("evidence")}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                activeTab === "evidence"
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-[#14171D]"
              }`}
            >
              Evidence Registry
            </button>
          </div>

          <div className="flex items-center flex-wrap gap-2 self-end sm:self-auto">
            <Link
              href={serverTripId ? `/trips/${serverTripId}` : "/trips/new"}
              className="text-xs text-zinc-200 bg-[#14171D] hover:bg-[#191D25] border border-zinc-700 px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-semibold transition-all cursor-pointer"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Share & QR</span>
            </Link>

            <Link
              href={serverTripId ? `/trips/${serverTripId}/route` : "/trips/new/route"}
              className="text-xs text-zinc-200 bg-[#14171D] hover:bg-[#191D25] border border-zinc-700 px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-semibold transition-all cursor-pointer"
            >
              <Route className="h-3.5 w-3.5" />
              <span>Route Optimizer</span>
            </Link>

            <button
              onClick={handleExportPdf}
              disabled={isExporting}
              className="text-xs text-zinc-200 bg-[#14171D] hover:bg-[#191D25] border border-zinc-700 px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-semibold transition-all disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isExporting ? "Exporting..." : "Export PDF"}</span>
            </button>

            <button
              onClick={() => setEvidenceModalOpen(true)}
              className="text-xs text-zinc-400 hover:text-zinc-100 hover:underline flex items-center gap-1 font-semibold px-2 py-1.5"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Evidence Audit</span>
            </button>
          </div>
        </div>

        {/* TAB 1: ITINERARY */}
        {activeTab === "itinerary" && (
          <div className="space-y-4">
            {weatherStops.length > 0 && <CorridorWeatherAdvisory stops={weatherStops} />}

            {!hasResolvedRoute && !hasBackendSchedule ? (
              <div className="rounded-3xl border border-zinc-800 bg-[#111317] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-zinc-200">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? "Unresolved location coordinates"
                    : "No schedule yet"}
                </p>
                <p className="text-xs text-zinc-400">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? unresolvedLocationMessage
                    : "Enter a supported origin city and at least one destination above, then click Compile Trip Plan."}
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-zinc-800 bg-[#111317] p-4">
                    <span className="text-[11px] text-zinc-400 block">Estimated Distance</span>
                    <span className="text-lg font-bold text-zinc-100">{itineraryDistanceKm.toFixed(1)} km</span>
                  </div>
                  <div className="rounded-2xl border border-zinc-800 bg-[#111317] p-4">
                    <span className="text-[11px] text-zinc-400 block">Estimated Transit Time</span>
                    <span className="text-lg font-bold text-zinc-100">
                      {Math.floor(itineraryTravelMins / 60)}h {itineraryTravelMins % 60}m
                    </span>
                  </div>
                  <div className="rounded-2xl border border-zinc-800 bg-[#111317] p-4">
                    <span className="text-[11px] text-zinc-400 block">Schedule Source</span>
                    <span className="text-lg font-bold text-zinc-200 flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-zinc-400" /> {hasBackendSchedule ? "Backend route" : "Local estimate"}
                    </span>
                  </div>
                </div>

                <div className="rounded-3xl border border-zinc-800 bg-[#111317] p-6 space-y-6">
                  <h3 className="text-sm font-bold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
                    <Clock className="h-4 w-4 text-zinc-400" />
                    <span>Monotonically Sequenced Stops</span>
                  </h3>

                  <div className="relative pl-6 border-l-2 border-zinc-800 space-y-8 ml-3">
                    {backendTripPlan?.destination_source === "trip_brief" && activeJobStatus === "PARTIAL" && (
                      <p className="text-xs text-amber-200">
                        No linked-media locations were independently verified, so the entered destinations are shown.
                      </p>
                    )}
                    {itineraryStops.map((stop, idx) => (
                      <div key={`stop-timeline-${stop.position}-${idx}`} className="relative">
                        <div className="absolute -left-[31px] top-0.5 h-4 w-4 rounded-full bg-[#14171D] border-2 border-zinc-300" />
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-mono text-zinc-400">Stop #{stop.position + 1}</span>
                              <h4 className="text-base font-bold text-zinc-100">{stop.name}</h4>
                            </div>
                            <p className="text-xs text-zinc-400 mt-1">
                              Arrival: <span className="text-zinc-200">{stop.arrival}</span> • Departure:{" "}
                              <span className="text-zinc-200">{stop.departure}</span>
                            </p>
                          </div>

                          {idx > 0 && itineraryLegs[idx - 1] && (
                            <div className="bg-[#14171D] px-3 py-1.5 rounded-xl border border-zinc-800 text-xs">
                              <span className="text-zinc-400">Transit Leg: </span>
                              <span className="font-semibold text-zinc-200">
                                {itineraryLegs[idx - 1].distanceKm.toFixed(1)} km ({Math.floor(itineraryLegs[idx - 1].durationMins / 60)}h {itineraryLegs[idx - 1].durationMins % 60}m)
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: CORRIDOR MAP */}
        {activeTab === "map" && (
          <div className="space-y-4">
            <div className="bg-[#111317] p-5 rounded-2xl border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl">
              <div>
                <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                  <MapIcon className="w-4 h-4 text-zinc-400" />
                  Pan-India Geospatial Corridor Route
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Interactive corridor waypoints and spatial traces for your selected cities
                </p>
              </div>
              <div className="text-xs text-zinc-200 bg-[#14171D] px-3.5 py-1.5 rounded-full border border-zinc-800 font-semibold flex items-center gap-2 self-start sm:self-auto">
                <span className="w-2 h-2 rounded-full bg-zinc-300" />
                <span>
                  {mapStops.length > 0
                    ? `${mapStops.length} Waypoints Active`
                    : hasEnteredRoute && unresolvedLocationMessage
                      ? "Resolve locations to preview map"
                      : "No waypoints entered yet"}
                </span>
              </div>
            </div>
            <div className="h-[520px] w-full rounded-2xl overflow-hidden border border-zinc-800 shadow-2xl">
              <CorridorMapWrapper
                stops={mapStops}
                places={corridorPlaces}
                routeLineGeoJson={
                  backendTripPlan?.schedule?.geometry_geojson ?? backendRoute?.geometry_geojson ?? null
                }
              />
            </div>
          </div>
        )}

        {/* TAB 3: BUDGET */}
        {activeTab === "budget" && (
          <div className="space-y-6">
            <div className="p-5 rounded-2xl bg-[#14171D] border border-amber-500/30 flex items-start gap-3.5">
              <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <h4 className="font-bold text-zinc-100 uppercase tracking-wide">
                  Budget Completeness: Explicit Unknowns
                </h4>
                <p className="text-zinc-400 leading-relaxed">
                  Unverified fares, hotel rates, or highway tolls are surfaced explicitly as{" "}
                  <span className="text-amber-300 font-semibold">UNKNOWN</span> and are never coerced to ₹0.
                </p>
              </div>
            </div>

            {backendTripPlan?.budget_lines && backendTripPlan.budget_lines.length > 0 ? (
              <div className="rounded-3xl p-6 border border-zinc-800 bg-[#111317] space-y-4">
                <h3 className="text-sm font-bold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-zinc-400" />
                  <span>Verified Backend Financial Breakdown</span>
                </h3>

                <div className="divide-y divide-zinc-800/80 text-xs">
                  {backendTripPlan.budget_lines.map((line, idx) => (
                    <div key={`${line.category}-${idx}`} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-semibold text-zinc-100 capitalize">{line.category.replace(/_/g, " ")}</span>
                        <p className="text-zinc-400">{line.basis}</p>
                        {line.unknown_reason && (
                          <p className="text-[11px] text-amber-300/90 mt-0.5">{line.unknown_reason}</p>
                        )}
                      </div>
                      {line.amount != null ? (
                        <span className="font-mono font-bold text-zinc-100 shrink-0">
                          {line.currency} {Number(line.amount).toLocaleString()}
                        </span>
                      ) : (
                        <span className="rounded border border-amber-500/40 bg-amber-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300 shrink-0">
                          UNKNOWN
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {backendTripPlan.budget_summary?.known_total && (
                  <div className="pt-4 border-t border-zinc-800 flex items-center justify-between text-sm">
                    <div>
                      <span className="font-bold text-zinc-100">Known Subtotal</span>
                      <span className="block text-[11px] text-zinc-400">
                        {backendTripPlan.budget_summary.is_complete === false
                          ? "Excludes unquoted fares/tolls"
                          : "All itemized costs quoted"}
                      </span>
                    </div>
                    <span className="text-xl font-bold font-mono text-zinc-100">
                      {backendTripPlan.budget_summary.known_total.currency}{" "}
                      {Number(backendTripPlan.budget_summary.known_total.amount).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            ) : !hasResolvedRoute ? (
              <div className="rounded-3xl border border-zinc-800 bg-[#111317] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-zinc-200">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? "Unresolved location coordinates"
                    : "No budget calculated yet"}
                </p>
                <p className="text-xs text-zinc-400">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? unresolvedLocationMessage
                    : "Enter a supported origin city and destination stop above to preview transport and accommodation costs."}
                </p>
              </div>
            ) : (
              <div className="rounded-3xl p-6 border border-zinc-800 bg-[#111317] space-y-4">
                <h3 className="text-sm font-bold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-zinc-400" />
                  <span>Itemized Financial Estimate</span>
                </h3>

                <div className="divide-y divide-zinc-800/80 text-xs">
                  {isRoadVehicleMode ? (
                    <div className="py-3 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-zinc-100">
                          Fuel Transit ({totalDistanceKm} km @ {mileage} km/L)
                        </span>
                        <p className="text-zinc-400">
                          Calculated {fuelLiters}L × ₹{fuelPricePerLiter}/L
                        </p>
                      </div>
                      <span className="font-mono font-bold text-zinc-100">
                        ₹{fuelTotalCost.toLocaleString("en-IN")}
                      </span>
                    </div>
                  ) : (
                    <div className="py-3 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-zinc-100 capitalize">{mode} Ticket Fares</span>
                        <p className="text-zinc-400">Compile trip plan to fetch live provider quotes where supported</p>
                      </div>
                      <span className="rounded border border-amber-500/40 bg-amber-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                        UNKNOWN
                      </span>
                    </div>
                  )}

                  <div className="py-3 flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-zinc-100">
                        Accommodation ({rooms} {rooms === 1 ? "room" : "rooms"}, {totalNights} total nights)
                      </span>
                      <p className="text-zinc-400">Indicative benchmark ₹3,500/room/night (compile for live hotel rates)</p>
                    </div>
                    <span className="font-mono font-bold text-zinc-100">
                      ₹{hotelEstimatedTotal.toLocaleString("en-IN")}
                    </span>
                  </div>

                  {isRoadVehicleMode && (
                    <div className="py-3 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-amber-300">Interstate & Expressway Tolls</span>
                        <p className="text-zinc-400">FASTag automated plaza tariffs unverified</p>
                      </div>
                      <span className="rounded border border-amber-500/40 bg-amber-950/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                        UNKNOWN
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-zinc-800 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-bold text-zinc-100">Known Local Subtotal</span>
                    <span className="block text-[11px] text-zinc-400">Excludes unquoted fares & tolls</span>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-bold font-mono text-zinc-100">
                      ₹{((isRoadVehicleMode ? fuelTotalCost : 0) + hotelEstimatedTotal).toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: RECOMMENDATIONS */}
        {activeTab === "recommendations" && (
          <div className="space-y-4">
            <div className="bg-[#14171D] p-4 rounded-2xl border border-zinc-800 text-xs text-zinc-400">
              <span className="text-zinc-100 font-semibold">Corridor Places: </span>
              Waypoints generated for your entered origin and destination corridor.
            </div>

            {corridorPlaces.length === 0 ? (
              <div className="rounded-3xl border border-zinc-800 bg-[#111317] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-zinc-200">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? "Unresolved location coordinates"
                    : "No corridor waypoints yet"}
                </p>
                <p className="text-xs text-zinc-400">
                  {hasEnteredRoute && unresolvedLocationMessage
                    ? unresolvedLocationMessage
                    : "Enter a supported origin city and destination above to inspect corridor waypoints."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {corridorPlaces.map((place, idx) => (
                  <div key={`rec-place-${idx}`} className="bg-[#111317] p-5 rounded-3xl border border-zinc-800 space-y-3">
                    <div className="flex items-start justify-between">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#14171D] border border-zinc-700 text-[10px] font-semibold text-zinc-200">
                        {place.category}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400">+{place.detourKm}km detour</span>
                    </div>
                    <h4 className="font-bold text-zinc-100 text-sm">{place.name}</h4>
                    <p className="text-xs text-zinc-400">Source: {place.source}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: EVIDENCE */}
        {activeTab === "evidence" && (
          <div className="bg-[#111317] p-6 rounded-3xl border border-zinc-800 space-y-4">
            <h3 className="text-sm font-bold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-zinc-400" />
              <span>Evidence Presentation Registry</span>
            </h3>
            <p className="text-xs text-zinc-400">
              Verifiable record identifier for trip aggregate:{" "}
              <span className="font-mono text-zinc-200">{serverTripId || "Not compiled yet"}</span>
            </p>
          </div>
        )}

        {/* Merchant Handoff Ribbon */}
        <div className="bg-[#111317] p-6 rounded-3xl border border-zinc-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <span className="font-bold text-zinc-100 uppercase tracking-wider block">
                Official Merchant Handoff
              </span>
              <p className="text-zinc-400">
                Direct deep-links to official Indian travel portals. No markups or fake price holds.
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <a
                href="https://www.irctc.co.in"
                target="_blank"
                rel="noreferrer"
                className="bg-zinc-100 hover:bg-white text-zinc-950 px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-md"
              >
                <span>Book on IRCTC</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>

              <a
                href="https://www.incredibleindia.org"
                target="_blank"
                rel="noreferrer"
                className="bg-[#14171D] hover:bg-[#191D25] border border-zinc-700 text-zinc-200 px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5"
              >
                <span>Incredible India</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Modal */}
      {evidenceModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B0D10]/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#111317] max-w-xl w-full p-6 rounded-3xl border border-zinc-700 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-base font-bold text-zinc-100">Verifiable Evidence Audit</h3>
              <button onClick={() => setEvidenceModalOpen(false)} className="text-zinc-400 hover:text-zinc-100 text-xs">
                ✕ Close
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Trip Aggregate ID: <span className="font-mono text-zinc-200">{serverTripId || "Not saved yet"}</span>
            </p>
            <button
              onClick={() => setEvidenceModalOpen(false)}
              className="bg-zinc-100 hover:bg-white text-zinc-950 w-full py-2.5 rounded-xl text-xs font-semibold"
            >
              Done Reviewing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0B0D10] flex flex-col items-center justify-center text-zinc-300 gap-3">
          <div className="h-8 w-8 rounded-full border-2 border-zinc-400 border-t-transparent animate-spin" />
          <span className="text-xs font-mono tracking-wider uppercase">Loading Planner Console...</span>
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}