"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  HelpCircle,
  Lock,
  Map as MapIcon,
  Receipt,
  RefreshCw,
  WifiOff,
  XCircle,
} from "lucide-react";
import CorridorMapWrapper from "@/components/map/CorridorMapWrapper";
import type { MapPlace, MapStop } from "@/components/map/CorridorMap";
import CorridorWeatherAdvisory, { StopWeather } from "@/components/weather/CorridorWeatherAdvisory";
import { useAuth } from "@/components/providers/AuthProvider";
import type { ItineraryResponse } from "@/types/itinerary";
import {
  CORRIDOR_PRESETS,
  resolveInitialPreset,
  type CorridorPreset,
  type DestinationItem,
  type TransportMode,
} from "@/components/trip-brief/corridor-presets";
import {
  TripBriefEditor,
  type BriefValidationErrors,
} from "@/components/trip-brief/TripBriefEditor";
import { TripSummarySidebar } from "@/components/trip-brief/TripSummarySidebar";
import {
  createJobApi,
  JobApiError,
  type JobAnswer,
  type JobEvent,
  type JobSnapshot,
  watchJob,
} from "../../../job-timeline";

interface PendingQuestionItem {
  question_id: string;
  question_type?: string;
  prompt: string;
  context_version: number;
  validation_rules?: {
    type?: string;
    fields?: string[];
    choices?: string[];
  };
}

interface PersistedPlannerSession {
  tripId: string;
  jobId: string;
  cursor: number;
  events: JobEvent[];
}

type ConnectionState =
  | { kind: "idle" }
  | { kind: "polling" }
  | { kind: "reconnecting"; attempt: number; delayMs: number }
  | { kind: "disconnected"; message: string };

const EVENT_LABELS: Record<string, string> = {
  JOB_ACCEPTED: "Planning job accepted",
  EXECUTION_STARTED: "Workflow execution started",
  TASKS_DISPATCHED: "Research or solver tasks dispatched",
  TASK_COMPLETED: "Worker task completed",
  GRAPH_RESUMED: "Planner resumed",
  CANDIDATES_VERIFIED: "Candidate places verified",
  OPTIONAL_RESEARCH_SKIPPED: "Optional slow research skipped",
  QUESTION_ASKED: "Waiting for traveler input",
  QUESTION_ANSWERED: "Traveler answer recorded",
  EXECUTION_RESUMING: "Resuming from traveler input",
  PROPOSAL_PUBLISHED: "Itinerary proposal published",
  PROPOSAL_SUPERSEDED: "Proposal superseded by newer brief",
  EXECUTION_SUCCEEDED: "Planning completed",
  EXECUTION_PARTIAL: "Planning completed with partial results",
  EXECUTION_FAILED: "Planning failed",
  EXECUTION_SUPERSEDED: "Execution superseded",
  JOB_CANCELLED: "Planning cancelled",
};

const TERMINAL_STATUSES = new Set(["SUCCEEDED", "FAILED", "CANCELLED", "PARTIAL", "SUPERSEDED"]);

function storageKey(userId: string | undefined): string {
  return `swena:planner:v1:${userId ?? "anonymous"}`;
}

function readPersistedSession(userId: string | undefined): PersistedPlannerSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPlannerSession>;
    if (
      typeof parsed.tripId === "string" &&
      typeof parsed.jobId === "string" &&
      typeof parsed.cursor === "number" &&
      Array.isArray(parsed.events)
    ) {
      return {
        tripId: parsed.tripId,
        jobId: parsed.jobId,
        cursor: parsed.cursor,
        events: parsed.events,
      };
    }
  } catch {
    // Ignore malformed storage entries
  }
  return null;
}

function writePersistedSession(
  userId: string | undefined,
  session: PersistedPlannerSession | null,
): void {
  if (typeof window === "undefined") return;
  try {
    if (!session) {
      window.sessionStorage.removeItem(storageKey(userId));
    } else {
      window.sessionStorage.setItem(storageKey(userId), JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function DashboardContent() {
  const searchParams = useSearchParams();
  const corridorParam = searchParams.get("corridor");
  const tripIdParam = searchParams.get("trip_id");
  const jobIdParam = searchParams.get("job_id");
  const initialPreset = resolveInitialPreset(corridorParam);
  const { user, token, isLoading: authLoading, login } = useAuth();
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";

  const tokenRef = useRef<string | null>(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Brief configuration state
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [inputMode, setInputMode] = useState<"structured" | "narrative">("structured");
  const [narrativeSyncStatus, setNarrativeSyncStatus] = useState("Fields in sync");
  const [narrativeDraft, setNarrativeDraft] = useState(
    "Bengaluru to Mysuru (2 nights). Two travelers, relaxed pace.",
  );
  const [origin, setOrigin] = useState(initialPreset.origin);
  const [originLat, setOriginLat] = useState(initialPreset.originLat);
  const [originLng, setOriginLng] = useState(initialPreset.originLng);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [hardConstraintsText, setHardConstraintsText] = useState("");
  const [travelerPreferences, setTravelerPreferences] = useState<string[]>([]);
  const [targetBudgetInr, setTargetBudgetInr] = useState("");
  const [adults, setAdults] = useState(2);
  const [rooms, setRooms] = useState(1);
  const [preferredModes, setPreferredModes] = useState<TransportMode[]>(["car_petrol"]);
  const [destinations, setDestinations] = useState<DestinationItem[]>(initialPreset.destinations);
  const submitLockRef = useRef(false);

  // Durable trip/job/cursor state
  const [savedTripId, setSavedTripId] = useState<string | null>(null);
  const [tripVersion, setTripVersion] = useState<number>(1);
  const [briefDirty, setBriefDirty] = useState(false);
  const loadedFromServerRef = useRef(false);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobSnapshot, setJobSnapshot] = useState<JobSnapshot | null>(null);
  const [timelineEvents, setTimelineEvents] = useState<JobEvent[]>([]);
  const [appliedCursor, setAppliedCursor] = useState<number>(0);
  const appliedCursorRef = useRef<number>(0);
  const eventsRef = useRef<JobEvent[]>([]);

  // UI/outcome state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isAnswering, setIsAnswering] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>({ kind: "idle" });
  const [itinerary, setItinerary] = useState<ItineraryResponse | null>(null);
  const [activeTab, setActiveTab] = useState<
    "itinerary" | "map" | "budget" | "recommendations"
  >("itinerary");

  // Pending question form drafts keyed by question_id
  const [dateAnswers, setDateAnswers] = useState<Record<string, { start: string; end: string }>>(
    {},
  );
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>({});
  const [choiceAnswers, setChoiceAnswers] = useState<Record<string, string>>({});

  const watchAbortRef = useRef<AbortController | null>(null);
  const restoredForUserRef = useRef<string | null>(null);
  const previousActiveUserRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      watchAbortRef.current?.abort();
    };
  }, []);

  const jobApi = useCallback(
    () =>
      createJobApi({
        baseUrl: apiBase,
        getAccessToken: () => tokenRef.current ?? "",
      }),
    [apiBase],
  );

  const fetchPublishedItinerary = useCallback(
    async (tripId: string) => {
      const currentToken = tokenRef.current;
      if (!currentToken) {
        setAuthError("Sign in to load the published itinerary.");
        return;
      }

      try {
        const res = await fetch(`${apiBase}/api/v1/trips/${encodeURIComponent(tripId)}/itinerary`, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${currentToken}`,
          },
          cache: "no-store",
        });

        if (res.status === 401) {
          setAuthError("Your session has expired. Sign in again to load your itinerary.");
          return;
        }
        if (res.status === 404 || res.status === 409) {
          const errBody = await res.json().catch(() => ({}));
          setBackendError(
            typeof errBody?.detail === "string"
              ? errBody.detail
              : "No published itinerary is available yet for this trip.",
          );
          return;
        }
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          setBackendError(
            typeof errBody?.detail === "string"
              ? errBody.detail
              : `Failed to load itinerary (HTTP ${res.status}).`,
          );
          return;
        }

        const data = (await res.json()) as ItineraryResponse;
        setItinerary(data);
      } catch (err) {
        setBackendError(
          err instanceof Error ? err.message : "Network error while loading published itinerary.",
        );
      }
    },
    [apiBase],
  );

  const startWatchingJob = useCallback(
    async (tripId: string, jobId: string, initialCursor: number) => {
      watchAbortRef.current?.abort();
      const controller = new AbortController();
      watchAbortRef.current = controller;

      setConnectionState({ kind: "polling" });
      setBackendError(null);

      try {
        const result = await watchJob(jobApi(), {
          jobId,
          cursor: initialCursor,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.sequence <= appliedCursorRef.current) return;
            const nextEvents = [...eventsRef.current, event];
            eventsRef.current = nextEvents;
            appliedCursorRef.current = event.sequence;
            setTimelineEvents(nextEvents);
            setAppliedCursor(event.sequence);
            writePersistedSession(user?.id, {
              tripId,
              jobId,
              cursor: event.sequence,
              events: nextEvents,
            });
          },
          onSnapshot: (snapshot) => {
            if (snapshot.trip_id && snapshot.trip_id !== tripId) {
              controller.abort();
              setActiveJobId(null);
              setJobSnapshot(null);
              setTimelineEvents([]);
              setAppliedCursor(0);
              setConnectionState({ kind: "idle" });
              setBackendError("This planning job does not belong to the selected trip.");
              return;
            }
            setJobSnapshot(snapshot);
            if (snapshot.is_expired) {
              controller.abort();
              setConnectionState({ kind: "idle" });
              return;
            }
            setConnectionState({ kind: "polling" });
          },
          onReconnect: (attempt, delayMs) => {
            setConnectionState({ kind: "reconnecting", attempt, delayMs });
          },
        });

        setConnectionState({ kind: "idle" });
        setJobSnapshot(result.snapshot);
        if (result.snapshot.status === "SUCCEEDED" || result.snapshot.status === "PARTIAL") {
          await fetchPublishedItinerary(tripId);
        }
      } catch (error) {
        if (controller.signal.aborted) return;

        if (error instanceof JobApiError && error.status === 401) {
          setConnectionState({ kind: "idle" });
          setAuthError("Your session has expired. Sign in again to resume monitoring.");
          return;
        }

        if (error instanceof JobApiError && (error.status === 403 || error.status === 404)) {
          setConnectionState({ kind: "idle" });
          setBackendError(
            typeof error.detail === "string"
              ? error.detail
              : `Job unavailable (HTTP ${error.status}).`,
          );
          return;
        }

        setConnectionState({
          kind: "disconnected",
          message:
            error instanceof Error
              ? error.message
              : "Connection lost while polling job progress.",
        });
      }
    },
    [fetchPublishedItinerary, jobApi, user?.id],
  );

  // Restore saved job & cursor for the authenticated user, load ?trip_id=/?job_id= cross-device, and clear previous user state on account switch
  useEffect(() => {
    if (authLoading) return;

    if (!token || !user?.id) {
      watchAbortRef.current?.abort();
      restoredForUserRef.current = null;
      loadedFromServerRef.current = false;
      setSavedTripId(null);
      setActiveJobId(null);
      setJobSnapshot(null);
      eventsRef.current = [];
      appliedCursorRef.current = 0;
      setTimelineEvents([]);
      setAppliedCursor(0);
      setItinerary(null);
      setPendingIdempotencyKey(null);
      return;
    }

    const restoreKey = `${user.id}:${tripIdParam ?? ""}:${jobIdParam ?? ""}`;
    if (restoredForUserRef.current === restoreKey) return;

    const switchedAccount =
      previousActiveUserRef.current !== null && previousActiveUserRef.current !== user.id;
    previousActiveUserRef.current = user.id;

    let cancelled = false;

    const hydrate = async () => {
      if (cancelled) return;
      restoredForUserRef.current = restoreKey;
      if (switchedAccount || tripIdParam) {
        watchAbortRef.current?.abort();
        loadedFromServerRef.current = false;
        setBriefDirty(false);
        setSavedTripId(null);
        setTripVersion(1);
        setPendingIdempotencyKey(null);
        setActiveJobId(null);
        setJobSnapshot(null);
        eventsRef.current = [];
        appliedCursorRef.current = 0;
        setTimelineEvents([]);
        setAppliedCursor(0);
        setItinerary(null);
        setBackendError(null);
        setAuthError(null);
        setConnectionState({ kind: "idle" });
      }

      if (tripIdParam) {
        try {
          const tripRes = await fetch(
            `${apiBase}/api/v1/trips/${encodeURIComponent(tripIdParam)}`,
            {
              headers: {
                Accept: "application/json",
                Authorization: `Bearer ${token}`,
              },
              cache: "no-store",
            },
          );
          if (cancelled) return;
          if (tripRes.status === 401) {
            setAuthError("Your session has expired. Sign in again to open this trip.");
            return;
          }
          if (!tripRes.ok) {
            const errBody = await tripRes.json().catch(() => ({}));
            setBackendError(
              typeof errBody?.detail === "string"
                ? errBody.detail
                : `Could not open trip (HTTP ${tripRes.status}).`,
            );
            return;
          }
          const tripData = (await tripRes.json()) as {
            id: string;
            current_version: number;
            brief?: {
              origin_name?: string;
              origin_lat?: number;
              origin_lng?: number;
              start_date?: string | null;
              end_date?: string | null;
              adults?: number;
              rooms?: number;
              preferred_modes?: string[];
              destinations?: Array<{
                name: string;
                latitude: number;
                longitude: number;
                stay_days?: number;
              }>;
            } | null;
          };
          if (cancelled) return;

          loadedFromServerRef.current = true;
          setSavedTripId(tripData.id);
          setTripVersion(tripData.current_version);
          setBriefDirty(false);

          const b = tripData.brief as {
            origin_name?: string;
            origin_lat?: number;
            origin_lng?: number;
            start_date?: string | null;
            end_date?: string | null;
            adults?: number;
            rooms?: number;
            preferred_modes?: TransportMode[];
            traveler_preferences?: string[];
            hard_constraints?: string[];
            target_budget?: { amount?: number | string } | null;
            destinations?: Array<{
              name: string;
              latitude: number;
              longitude: number;
              stay_days?: number;
            }>;
          } | null;
          if (b) {
            if (b.origin_name) setOrigin(b.origin_name);
            if (typeof b.origin_lat === "number") setOriginLat(b.origin_lat);
            if (typeof b.origin_lng === "number") setOriginLng(b.origin_lng);
            setStartDate(b.start_date ?? "");
            setEndDate(b.end_date ?? "");
            if (typeof b.adults === "number") setAdults(b.adults);
            if (typeof b.rooms === "number") setRooms(b.rooms);
            if (Array.isArray(b.preferred_modes) && b.preferred_modes.length > 0) {
              setPreferredModes(b.preferred_modes);
            } else {
              setPreferredModes(["car_petrol"]);
            }
            setTravelerPreferences(
              Array.isArray(b.traveler_preferences) ? b.traveler_preferences : [],
            );
            setHardConstraintsText(
              Array.isArray(b.hard_constraints) ? b.hard_constraints.join(", ") : "",
            );
            if (b.target_budget?.amount != null) {
              setTargetBudgetInr(String(b.target_budget.amount));
            } else {
              setTargetBudgetInr("");
            }
            setSelectedPresetId("custom");
            if (Array.isArray(b.destinations) && b.destinations.length > 0) {
              setDestinations(
                b.destinations.map((d, idx) => ({
                  id: `${idx + 1}`,
                  name: d.name,
                  lat: d.latitude,
                  lng: d.longitude,
                  stayDays: d.stay_days ?? 1,
                })),
              );
            }
          }

          if (jobIdParam) {
            const saved = readPersistedSession(user.id);
            const matching = saved && saved.jobId === jobIdParam ? saved : null;
            const initialCursor = matching ? matching.cursor : 0;
            const initialEvents = matching ? matching.events : [];

            const initialSnap = await jobApi().getJob(jobIdParam, initialCursor);
            if (cancelled) return;

            if (initialSnap.trip_id && initialSnap.trip_id !== tripData.id) {
              setBackendError("This planning job does not belong to the selected trip.");
              return;
            }

            const newEvents = (initialSnap.timeline ?? []).filter(
              (ev) => ev.sequence > initialCursor,
            );
            const mergedEvents = [...initialEvents, ...newEvents];
            const nextCursor =
              newEvents.length > 0 ? newEvents[newEvents.length - 1].sequence : initialCursor;

            eventsRef.current = mergedEvents;
            appliedCursorRef.current = nextCursor;
            setTimelineEvents(mergedEvents);
            setAppliedCursor(nextCursor);
            setActiveJobId(jobIdParam);
            setJobSnapshot(initialSnap);
            writePersistedSession(user.id, {
              tripId: tripData.id,
              jobId: jobIdParam,
              cursor: nextCursor,
              events: mergedEvents,
            });

            if (
              !initialSnap.is_expired &&
              !TERMINAL_STATUSES.has(initialSnap.status)
            ) {
              void startWatchingJob(tripData.id, jobIdParam, nextCursor);
            } else if (
              initialSnap.status === "SUCCEEDED" ||
              initialSnap.status === "PARTIAL"
            ) {
              void fetchPublishedItinerary(tripData.id);
            }
          }
        } catch (err) {
          if (!cancelled) {
            setBackendError(
              err instanceof Error ? err.message : "Network error while loading trip.",
            );
          }
        }
        return;
      }

      const saved = readPersistedSession(user.id);
      if (!saved) return;

      loadedFromServerRef.current = true;
      setSavedTripId(saved.tripId);
      setActiveJobId(saved.jobId);
      eventsRef.current = saved.events;
      appliedCursorRef.current = saved.cursor;
      setTimelineEvents(saved.events);
      setAppliedCursor(saved.cursor);
      void startWatchingJob(saved.tripId, saved.jobId, saved.cursor);
    };

    queueMicrotask(() => {
      void hydrate();
    });

    return () => {
      cancelled = true;
    };
  }, [apiBase, authLoading, jobIdParam, startWatchingJob, token, tripIdParam, user?.id]);

  const resetDraftBinding = () => {
    if (loadedFromServerRef.current && savedTripId) {
      setBriefDirty(true);
      setPendingIdempotencyKey(null);
      return;
    }
    setSavedTripId(null);
    setPendingIdempotencyKey(null);
  };

  const addDestination = () => {
    resetDraftBinding();
    setDestinations((prev) => [
      ...prev,
      { id: String(Date.now()), name: "Wayanad", lat: 11.6854, lng: 76.132, stayDays: 1 },
    ]);
  };

  const removeDestination = (id: string) => {
    if (destinations.length <= 1) return;
    resetDraftBinding();
    setDestinations((prev) => prev.filter((d) => d.id !== id));
  };

  const updateDestination = (
    id: string,
    field: keyof DestinationItem,
    value: DestinationItem[keyof DestinationItem],
  ) => {
    resetDraftBinding();
    setDestinations((prev) => prev.map((d) => (d.id === id ? { ...d, [field]: value } : d)));
  };

  const handleSelectPreset = (preset: CorridorPreset | null) => {
    resetDraftBinding();
    if (!preset) {
      setSelectedPresetId("custom");
      return;
    }
    setSelectedPresetId(preset.id);
    setOrigin(preset.origin);
    setOriginLat(preset.originLat);
    setOriginLng(preset.originLng);
    setDestinations(preset.destinations.map((d) => ({ ...d })));
  };

  const togglePreferredMode = (mode: TransportMode) => {
    resetDraftBinding();
    setPreferredModes((prev) => {
      if (prev.includes(mode)) {
        return prev.length > 1 ? prev.filter((m) => m !== mode) : prev;
      }
      return [...prev, mode];
    });
  };

  const togglePreference = (pref: string) => {
    resetDraftBinding();
    setTravelerPreferences((prev) =>
      prev.includes(pref) ? prev.filter((p) => p !== pref) : [...prev, pref],
    );
  };

  const validateBrief = (): BriefValidationErrors => {
    const errors: BriefValidationErrors = {};
    if (!origin.trim()) {
      errors.origin = "Origin hub name is required.";
    }
    if (
      !Number.isFinite(originLat) ||
      !Number.isFinite(originLng) ||
      originLat < -90 ||
      originLat > 90 ||
      originLng < -180 ||
      originLng > 180
    ) {
      errors.originCoords = "Origin latitude (-90..90) and longitude (-180..180) must be valid.";
    }
    if ((startDate && !endDate) || (!startDate && endDate)) {
      errors.dates = "Provide both departure and return dates, or leave both blank.";
    } else if (startDate && endDate && endDate < startDate) {
      errors.dates = "Return date must be on or after departure date.";
    }
    if (targetBudgetInr.trim()) {
      const parsed = Number(targetBudgetInr);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        errors.budget = "Target budget must be a positive amount in INR.";
      }
    }
    const destErrors: Record<string, string> = {};
    for (const d of destinations) {
      if (!d.name.trim()) {
        destErrors[d.id] = "Destination name is required.";
      } else if (
        !Number.isFinite(d.lat) ||
        !Number.isFinite(d.lng) ||
        d.lat < -90 ||
        d.lat > 90 ||
        d.lng < -180 ||
        d.lng > 180
      ) {
        destErrors[d.id] = "Destination coordinates must be valid.";
      } else if (!Number.isInteger(d.stayDays) || d.stayDays < 1) {
        destErrors[d.id] = "Stay must be a whole number of nights (at least 1).";
      }
    }
    if (Object.keys(destErrors).length > 0) {
      errors.destinations = destErrors;
    }
    return errors;
  };

  const validationErrors = validateBrief();
  const hasValidationError = Object.keys(validationErrors).length > 0;

  const buildBriefPayload = () => {
    const briefPayload: Record<string, unknown> = {
      origin_name: origin.trim(),
      origin_lat: originLat,
      origin_lng: originLng,
      destinations: destinations.map((d) => ({
        name: d.name.trim(),
        latitude: d.lat,
        longitude: d.lng,
        confidence: 1.0,
        stay_days: d.stayDays,
      })),
      timezone: "Asia/Kolkata",
      adults,
      rooms,
      preferred_modes: preferredModes.length > 0 ? preferredModes : ["car_petrol"],
    };
    if (startDate) briefPayload.start_date = startDate;
    if (endDate) briefPayload.end_date = endDate;
    if (targetBudgetInr.trim()) {
      briefPayload.target_budget = {
        amount: Number(targetBudgetInr),
        currency: "INR",
      };
    }
    if (travelerPreferences.length > 0) {
      briefPayload.traveler_preferences = travelerPreferences;
    }
    const parsedConstraints = hardConstraintsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parsedConstraints.length > 0) {
      briefPayload.hard_constraints = parsedConstraints;
    }
    return briefPayload;
  };

  const persistDraftTrip = async (): Promise<string | null> => {
    if (!token) {
      setAuthError("Sign in to create or update a trip draft.");
      return null;
    }
    let tripId = savedTripId;
    if (!tripId) {
      const createRes = await fetch(`${apiBase}/api/v1/trips`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ brief: buildBriefPayload() }),
      });

      if (createRes.status === 401) {
        setAuthError("Your session has expired. Sign in again to create a trip.");
        return null;
      }
      if (!createRes.ok) {
        const errBody = await createRes.json().catch(() => ({}));
        setBackendError(
          typeof errBody?.detail === "string"
            ? errBody.detail
            : `Could not create trip draft (HTTP ${createRes.status}).`,
        );
        return null;
      }

      const created = (await createRes.json()) as { id: string; current_version: number };
      tripId = created.id;
      loadedFromServerRef.current = true;
      setSavedTripId(tripId);
      setTripVersion(created.current_version);
      setBriefDirty(false);
    } else if (briefDirty) {
      const updateRes = await fetch(
        `${apiBase}/api/v1/trips/${encodeURIComponent(tripId)}/brief`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            expected_base_version: tripVersion,
            brief: buildBriefPayload(),
            command_id: crypto.randomUUID(),
          }),
        },
      );
      if (updateRes.status === 401) {
        setAuthError("Your session has expired. Sign in again to update this trip.");
        return null;
      }
      if (!updateRes.ok) {
        const errBody = await updateRes.json().catch(() => ({}));
        setBackendError(
          typeof errBody?.detail === "string"
            ? errBody.detail
            : `Could not update trip brief (HTTP ${updateRes.status}).`,
        );
        return null;
      }
      const updated = (await updateRes.json()) as { current_version: number };
      setTripVersion(updated.current_version);
      setBriefDirty(false);
    }
    return tripId;
  };

  const saveDraftOnly = async () => {
    if (submitLockRef.current || hasValidationError) return;
    if (!token) {
      setAuthError("Sign in to save a trip draft.");
      return;
    }
    submitLockRef.current = true;
    setIsSubmitting(true);
    setAuthError(null);
    setBackendError(null);
    try {
      await persistDraftTrip();
    } catch (err) {
      setBackendError(
        err instanceof Error ? err.message : "Network error while saving trip draft.",
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const triggerDurablePlan = async () => {
    if (submitLockRef.current || hasValidationError) return;
    if (!token) {
      setAuthError("Sign in to create a trip and start durable planning.");
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setAuthError(null);
    setBackendError(null);

    try {
      const tripId = await persistDraftTrip();
      if (!tripId) return;

      const idempotencyKey = pendingIdempotencyKey ?? crypto.randomUUID();
      if (!pendingIdempotencyKey) {
        setPendingIdempotencyKey(idempotencyKey);
      }

      const planRes = await fetch(`${apiBase}/api/v1/trips/${encodeURIComponent(tripId)}/plans`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ workflow: "TRAVEL" }),
      });

      if (planRes.status === 401) {
        setAuthError("Your session has expired. Sign in again to start planning.");
        return;
      }
      if (!planRes.ok) {
        const errBody = await planRes.json().catch(() => ({}));
        setBackendError(
          typeof errBody?.detail === "string"
            ? errBody.detail
            : `Could not start durable planning (HTTP ${planRes.status}). Your saved trip ID was retained for retry.`,
        );
        return;
      }

      const accepted = (await planRes.json()) as { job_id: string; status: string };
      setPendingIdempotencyKey(null);
      setItinerary(null);
      setJobSnapshot(null);
      eventsRef.current = [];
      appliedCursorRef.current = 0;
      setTimelineEvents([]);
      setAppliedCursor(0);
      setActiveJobId(accepted.job_id);
      writePersistedSession(user?.id, {
        tripId,
        jobId: accepted.job_id,
        cursor: 0,
        events: [],
      });

      void startWatchingJob(tripId, accepted.job_id, 0);
    } catch (err) {
      setBackendError(
        err instanceof Error ? err.message : "Network error communicating with planning API.",
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmitQuestion = async (question: PendingQuestionItem) => {
    if (!activeJobId || !token) {
      setAuthError("Sign in to submit your answer.");
      return;
    }

    let answer: JobAnswer["answer"];
    const qType = question.question_type?.toUpperCase();
    const choices = question.validation_rules?.choices;
    if (qType === "DATE_RANGE" || question.validation_rules?.type === "date_range") {
      const draft = dateAnswers[question.question_id] ?? {
        start: startDate || "",
        end: endDate || "",
      };
      if (!draft.start || !draft.end) {
        setBackendError("Enter both a start date and an end date to continue.");
        return;
      }
      answer = { start_date: draft.start, end_date: draft.end };
    } else if (qType === "CHOICE" || (Array.isArray(choices) && choices.length > 0)) {
      const selected = choiceAnswers[question.question_id] ?? choices?.[0] ?? "";
      if (!selected) {
        setBackendError("Select an option before submitting.");
        return;
      }
      answer = { selected };
    } else {
      const text = (textAnswers[question.question_id] ?? "").trim();
      if (!text) {
        setBackendError("Enter an answer before submitting.");
        return;
      }
      answer = { text };
    }

    setIsAnswering(true);
    setBackendError(null);
    setAuthError(null);
    try {
      await jobApi().answer(activeJobId, {
        question_id: question.question_id,
        expected_context_version: question.context_version,
        answer,
      });

      if (savedTripId) {
        void startWatchingJob(savedTripId, activeJobId, appliedCursorRef.current);
      }
    } catch (err) {
      if (err instanceof JobApiError && err.status === 401) {
        setAuthError("Your session has expired. Sign in again to submit your answer.");
      } else if (err instanceof JobApiError && err.status === 409) {
        setBackendError("Question context changed. Refreshed latest pending question.");
        try {
          const fresh = await jobApi().getJob(activeJobId, appliedCursorRef.current);
          setJobSnapshot(fresh);
          if (savedTripId && !TERMINAL_STATUSES.has(fresh.status)) {
            void startWatchingJob(savedTripId, activeJobId, appliedCursorRef.current);
          }
        } catch {
          if (savedTripId) {
            void startWatchingJob(savedTripId, activeJobId, appliedCursorRef.current);
          }
        }
      } else {
        setBackendError(err instanceof Error ? err.message : "Failed to submit answer.");
      }
    } finally {
      setIsAnswering(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJobId || !token) return;
    setIsCancelling(true);
    setBackendError(null);
    try {
      watchAbortRef.current?.abort();
      const res = await jobApi().cancel(activeJobId, { reason: "Cancelled by traveler" });
      setConnectionState({ kind: "idle" });
      setJobSnapshot((prev) =>
        prev
          ? { ...prev, status: res.status }
          : {
              job_id: res.job_id,
              status: res.status,
              is_expired: false,
              context_version: 1,
              result_available: false,
              retry_after_seconds: 0,
            },
      );
    } catch (err) {
      if (err instanceof JobApiError && err.status === 401) {
        setAuthError("Your session has expired. Sign in again to cancel this job.");
      } else {
        setBackendError(err instanceof Error ? err.message : "Failed to cancel planning job.");
      }
    } finally {
      setIsCancelling(false);
    }
  };

  const pendingQuestions = (jobSnapshot?.pending_questions ?? []) as unknown as PendingQuestionItem[];
  const isJobExpired = Boolean(jobSnapshot?.is_expired);
  const isJobActive = jobSnapshot
    ? !isJobExpired && !TERMINAL_STATUSES.has(jobSnapshot.status)
    : Boolean(activeJobId && !itinerary);

  const mapStops: MapStop[] = (itinerary?.schedule?.stops ?? []).map((stop) => ({
    name: stop.name,
    lat: stop.latitude,
    lng: stop.longitude,
    stayMinutes: stop.stay_duration_minutes,
    arrivalTime: stop.arrival_time,
    departureTime: stop.departure_time,
  }));

  const mapPlaces: MapPlace[] = (itinerary?.editorial_recommendations ?? [])
    .filter((rec) => typeof (rec.latitude ?? rec.lat) === "number" && typeof (rec.longitude ?? rec.lng) === "number")
    .map((rec) => ({
      name: rec.name ?? rec.primary_name ?? "Recommended stop",
      category: rec.category ?? "Editorial",
      fitScore: rec.fit_score,
      detourKm: rec.detour_km,
      extraDurationMins: rec.extra_duration_minutes,
      source: rec.source ?? null,
      uncertainty: rec.uncertainty,
      lat: (rec.latitude ?? rec.lat) as number,
      lng: (rec.longitude ?? rec.lng) as number,
      description: rec.description,
    }));

  const weatherStops: StopWeather[] = (itinerary?.weather_advisories ?? []).map((w) => ({
    stopName: w.stop_name ?? w.stopName ?? "Corridor Stop",
    temperatureC: w.temperature_celsius ?? w.temperatureC ?? null,
    condition: w.condition,
    humidityPercent: w.humidity_percent ?? w.humidityPercent ?? null,
    monsoonRisk: w.monsoon_risk ?? w.monsoonRisk ?? null,
    ghatCaution: w.ghat_caution ?? w.ghatCaution ?? null,
  }));

  return (
    <div className="min-h-screen pt-16 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Calm Sub-bar: Breadcrumbs & Session Status */}
      <section className="w-full bg-[var(--bg-surface-subtle)] border-b border-[var(--border-card)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-muted)] font-medium">
            <span>Trip Planner</span>
            <span className="font-mono text-[10px]">/</span>
            <span className="text-[var(--text-primary)] font-semibold">
              {savedTripId ? `Brief ${savedTripId.slice(0, 8)}` : "New Brief"}
            </span>
          </div>
          <div className="flex items-center flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)] text-[11px] font-mono">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  savedTripId && !briefDirty ? "bg-[var(--status-success)]" : "bg-[var(--status-warning)]"
                }`}
              />
              {savedTripId
                ? briefDirty
                  ? `Draft v${tripVersion} · Unsaved edits`
                  : `Draft · v${tripVersion}`
                : "Draft · Unsaved"}
            </span>
            {activeJobId && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)] text-[11px] font-mono">
                <span>Job {activeJobId.slice(0, 8)}</span>
                {jobSnapshot?.status && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] text-[10px]">
                    {jobSnapshot.status}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      </section>

      <div className="py-8 px-4 sm:px-6 max-w-7xl mx-auto space-y-8">
        {/* Header & Mode Switcher */}
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-[var(--border-card)]">
            <div className="space-y-1.5 max-w-2xl">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--text-primary)]">
                Plan your trip
              </h1>
              <p className="text-[var(--text-secondary)] text-sm sm:text-base leading-relaxed">
                Provide the details of your journey. We&apos;ll persist your brief, verify schedules, and track planning progress.
              </p>
            </div>

            <div
              className="inline-flex p-1 bg-[var(--bg-surface-subtle)] rounded-[10px] border border-[var(--border-default)] self-start lg:self-auto shrink-0"
              role="tablist"
              aria-label="Brief input mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === "structured"}
                onClick={() => setInputMode("structured")}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inputMode === "structured"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Structured Inputs
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === "narrative"}
                onClick={() => setInputMode("narrative")}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  inputMode === "narrative"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Describe in plain text
              </button>
            </div>
          </div>

          <div className="bg-[var(--bg-surface)] rounded-2xl p-5 sm:p-6 border border-[var(--border-card)] shadow-xs transition-all">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="trip-narrative-notes"
                  className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]"
                >
                  Trip Narrative (Synchronized)
                </label>
              </div>
              <span className="text-[11px] font-mono text-[var(--text-muted)]">
                Editable preview · local notes only
              </span>
            </div>
            <textarea
              id="trip-narrative-notes"
              rows={2}
              value={narrativeDraft}
              onChange={(e) => {
                setNarrativeDraft(e.target.value);
                setNarrativeSyncStatus("Edited locally (confirm structured fields below)");
              }}
              placeholder="Describe where you want to go, dates, party size, travel pace, and constraints..."
              className="w-full bg-[var(--bg-surface-subtle)]/60 rounded-[10px] p-3.5 text-sm sm:text-base text-[var(--text-primary)] border border-[var(--border-default)] focus:border-[var(--text-primary)] focus:bg-[var(--bg-surface)] focus:outline-none transition-all leading-relaxed resize-y"
            />
            <div className="mt-3 flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-[var(--border-card)]/60 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const destNames = destinations.map((d) => `${d.name} (${d.stayDays} nights)`).join(", ");
                    setNarrativeDraft(
                      `${origin} to ${destNames}. ${adults} ${adults === 1 ? "traveler" : "travelers"}, ${rooms} ${rooms === 1 ? "room" : "rooms"}${travelerPreferences.length ? `, ${travelerPreferences.join(", ")}` : ""}${hardConstraintsText.trim() ? `. Constraints: ${hardConstraintsText.trim()}` : "."}`,
                    );
                    setNarrativeSyncStatus("Synced from structured fields");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] font-medium transition-colors border border-[var(--border-default)] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Sync from structured fields</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNarrativeDraft("Bengaluru to Mysuru (2 nights). Two travelers, relaxed pace.");
                    setNarrativeSyncStatus("Reset to sample");
                  }}
                  className="px-3 py-1.5 rounded-[10px] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  Reset sample
                </button>
              </div>
              <span className="text-[11px] font-mono text-[var(--text-muted)]">
                {narrativeSyncStatus}
              </span>
            </div>
          </div>
        </div>

        {/* Sign-in gate / expired session */}
        {!authLoading && (!token || authError) && (
          <div
            role="alert"
            className="p-5 rounded-2xl bg-[var(--status-warning-bg)] border border-[var(--status-warning-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3 text-xs">
              <Lock className="h-5 w-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-[var(--text-primary)] text-sm">
                  Authentication Required
                </p>
                <p className="text-[var(--text-secondary)]">
                  {authError ??
                    "Sign in with your SWENA account to create trips and run durable planning."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={login}
              className="px-4 py-2 rounded-[10px] bg-[var(--accent-evergreen)] text-[var(--primary-foreground)] text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              Sign In
            </button>
          </div>
        )}

        {/* Backend error banner */}
        {backendError && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-[var(--status-error-bg)] border border-[var(--status-error-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-[var(--status-error)] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-[var(--text-primary)]">Planning Error</p>
                <p className="text-[var(--text-secondary)] mt-0.5">{backendError}</p>
              </div>
            </div>
            {savedTripId && !activeJobId && (
              <button
                type="button"
                onClick={triggerDurablePlan}
                disabled={isSubmitting}
                className="px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-default)] font-semibold whitespace-nowrap cursor-pointer"
              >
                Retry Plan Start
              </button>
            )}
          </div>
        )}

        {/* 2-Column Trip Brief Layout: Form (8 cols) + Sticky Summary (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8">
            <TripBriefEditor
              selectedPresetId={selectedPresetId}
              onSelectPreset={handleSelectPreset}
              origin={origin}
              onOriginChange={(val) => {
                resetDraftBinding();
                setOrigin(val);
                const activePreset = CORRIDOR_PRESETS.find((p) => p.id === selectedPresetId);
                if (activePreset && val.trim() !== activePreset.origin) {
                  setSelectedPresetId("custom");
                }
              }}
              originLat={originLat}
              onOriginLatChange={(val) => {
                resetDraftBinding();
                setSelectedPresetId("custom");
                setOriginLat(val);
              }}
              originLng={originLng}
              onOriginLngChange={(val) => {
                resetDraftBinding();
                setSelectedPresetId("custom");
                setOriginLng(val);
              }}
              destinations={destinations}
              onAddDestination={addDestination}
              onRemoveDestination={removeDestination}
              onUpdateDestination={(id, field, value) => {
                if (field === "name" || field === "lat" || field === "lng") {
                  setSelectedPresetId("custom");
                }
                updateDestination(id, field, value);
              }}
              startDate={startDate}
              onStartDateChange={(val) => {
                resetDraftBinding();
                setStartDate(val);
              }}
              endDate={endDate}
              onEndDateChange={(val) => {
                resetDraftBinding();
                setEndDate(val);
              }}
              adults={adults}
              onAdultsChange={(val) => {
                resetDraftBinding();
                setAdults(val);
              }}
              rooms={rooms}
              onRoomsChange={(val) => {
                resetDraftBinding();
                setRooms(val);
              }}
              targetBudgetInr={targetBudgetInr}
              onTargetBudgetInrChange={(val) => {
                resetDraftBinding();
                setTargetBudgetInr(val);
              }}
              preferredModes={preferredModes}
              onTogglePreferredMode={togglePreferredMode}
              travelerPreferences={travelerPreferences}
              onTogglePreference={togglePreference}
              hardConstraintsText={hardConstraintsText}
              onHardConstraintsTextChange={(val) => {
                resetDraftBinding();
                setHardConstraintsText(val);
              }}
              validationErrors={validationErrors}
            />
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
            <TripSummarySidebar
              origin={origin}
              destinations={destinations}
              startDate={startDate}
              endDate={endDate}
              adults={adults}
              rooms={rooms}
              preferredModes={preferredModes}
              travelerPreferences={travelerPreferences}
              hardConstraintsText={hardConstraintsText}
              targetBudgetInr={targetBudgetInr}
              savedTripId={savedTripId}
              tripVersion={tripVersion}
              briefDirty={briefDirty}
              pendingIdempotencyKey={pendingIdempotencyKey}
              activeJobId={activeJobId}
              jobStatus={jobSnapshot?.status}
              isAuthenticated={Boolean(token)}
              authLoading={authLoading}
              isSubmitting={isSubmitting}
              hasValidationError={hasValidationError}
              onStartPlanning={triggerDurablePlan}
              onSaveDraft={saveDraftOnly}
            />
          </aside>
        </div>

        {/* LIVE JOB PROGRESS, QUESTIONS, AND PUBLISHED RESULT WATCHER */}
        <div className="space-y-6">
          {/* Job Progress & Timeline Card */}
          {activeJobId && (
            <div className="bg-[var(--bg-surface)] p-6 rounded-2xl border border-[var(--border-card)] shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[var(--accent-primary)]" />
                    <span>Planning Progress</span>
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Stage:{" "}
                    <span className="text-[var(--text-primary)] font-semibold">
                      {(typeof jobSnapshot?.progress?.current_step === "string"
                        ? jobSnapshot.progress.current_step
                        : undefined) ||
                        jobSnapshot?.status ||
                        "QUEUED"}
                    </span>{" "}
                    · Applied cursor:{" "}
                    <span className="font-mono text-[var(--accent-primary)]">#{appliedCursor}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {connectionState.kind === "reconnecting" && (
                    <span className="text-xs text-[var(--status-warning)] flex items-center gap-1.5">
                      <WifiOff className="h-3.5 w-3.5" />
                      Reconnecting (attempt {connectionState.attempt})...
                    </span>
                  )}
                  {connectionState.kind === "disconnected" && (
                    <button
                      type="button"
                      onClick={() =>
                        savedTripId &&
                        activeJobId &&
                        startWatchingJob(savedTripId, activeJobId, appliedCursor)
                      }
                      className="px-3 py-1.5 rounded-xl bg-[#15271F] text-[#B7C9AD] border border-[#B7C9AD]/30 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Reconnect from #{appliedCursor}</span>
                    </button>
                  )}
                  {isJobActive && (
                    <button
                      type="button"
                      onClick={handleCancelJob}
                      disabled={isCancelling}
                      className="px-3 py-1.5 rounded-xl bg-[#271E15] text-[#D4A373] border border-[#D4A373]/30 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>{isCancelling ? "Cancelling..." : "Cancel Job"}</span>
                    </button>
                  )}
                </div>
              </div>

              {connectionState.kind === "disconnected" && (
                <div className="p-3 rounded-xl bg-[#271E15]/80 border border-[#D4A373]/40 text-xs text-[#D4A373]">
                  Connection lost: {connectionState.message}. Your job is still running on the
                  server; click Reconnect to resume from cursor #{appliedCursor}.
                </div>
              )}

              {/* Pending Questions (WAITING_USER) */}
              {!isJobExpired && jobSnapshot?.status === "WAITING_USER" && pendingQuestions.length > 0 && (
                <div className="space-y-3 pt-3 border-t border-[var(--border-card)]">
                  {pendingQuestions.map((q) => {
                    const qType = q.question_type?.toUpperCase();
                    const choices = q.validation_rules?.choices;
                    const isDateRange =
                      qType === "DATE_RANGE" || q.validation_rules?.type === "date_range";
                    const isChoice =
                      qType === "CHOICE" || (Array.isArray(choices) && choices.length > 0);
                    const dateDraft = dateAnswers[q.question_id] ?? {
                      start: startDate || "",
                      end: endDate || "",
                    };

                    return (
                      <div
                        key={q.question_id}
                        className="p-4 rounded-2xl bg-[var(--bg-surface-subtle)] border border-[var(--accent-primary)]/40 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 text-xs">
                            <HelpCircle className="h-4 w-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
                            <div>
                              <p className="font-semibold text-[var(--text-primary)]">{q.prompt}</p>
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                Context version v{q.context_version}
                              </p>
                            </div>
                          </div>
                        </div>

                        {isDateRange ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <div>
                              <label className="block text-[var(--text-secondary)] mb-1 font-medium">
                                Start date
                              </label>
                              <input
                                type="date"
                                aria-label="Question start date"
                                value={dateDraft.start}
                                onChange={(e) =>
                                  setDateAnswers((prev) => ({
                                    ...prev,
                                    [q.question_id]: { ...dateDraft, start: e.target.value },
                                  }))
                                }
                                className="w-full min-h-[40px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[var(--text-secondary)] mb-1 font-medium">
                                End date
                              </label>
                              <input
                                type="date"
                                aria-label="Question end date"
                                value={dateDraft.end}
                                onChange={(e) =>
                                  setDateAnswers((prev) => ({
                                    ...prev,
                                    [q.question_id]: { ...dateDraft, end: e.target.value },
                                  }))
                                }
                                className="w-full min-h-[40px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                              />
                            </div>
                          </div>
                        ) : isChoice && choices && choices.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {choices.map((choice) => {
                              const selected = choiceAnswers[q.question_id] ?? choices[0];
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  onClick={() =>
                                    setChoiceAnswers((prev) => ({
                                      ...prev,
                                      [q.question_id]: choice,
                                    }))
                                  }
                                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                                    selected === choice
                                      ? "bg-[var(--accent-evergreen)] text-[var(--primary-foreground)] border-[var(--accent-evergreen)]"
                                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)]"
                                  }`}
                                >
                                  {choice}
                                </button>
                              );
                            })}
                          </div>
                        ) : isChoice ? (
                          <input
                            type="text"
                            aria-label="Question choice"
                            value={choiceAnswers[q.question_id] ?? ""}
                            onChange={(e) =>
                              setChoiceAnswers((prev) => ({
                                ...prev,
                                [q.question_id]: e.target.value,
                              }))
                            }
                            placeholder="Enter selected option..."
                            className="w-full min-h-[40px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-xs text-[var(--text-primary)]"
                          />
                        ) : (
                          <input
                            type="text"
                            aria-label="Question answer"
                            value={textAnswers[q.question_id] ?? ""}
                            onChange={(e) =>
                              setTextAnswers((prev) => ({
                                ...prev,
                                [q.question_id]: e.target.value,
                              }))
                            }
                            placeholder="Enter your answer..."
                            className="w-full min-h-[40px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-xl px-3 py-2 text-xs text-[var(--text-primary)]"
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => handleSubmitQuestion(q)}
                          disabled={isAnswering}
                          className="px-4 py-2 rounded-[10px] bg-[var(--cta-primary)] hover:bg-[var(--cta-primary-hover)] text-[var(--cta-primary-text)] text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          {isAnswering ? "Submitting..." : "Submit Answer"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Terminal failure / cancellation / superseded / expired recovery banner */}
              {jobSnapshot &&
                (isJobExpired ||
                  jobSnapshot.status === "FAILED" ||
                  jobSnapshot.status === "CANCELLED" ||
                  jobSnapshot.status === "SUPERSEDED") && (
                  <div className="p-4 rounded-2xl bg-[#271E15]/80 border border-[#D4A373]/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="font-bold text-[#F7F7F2]">
                        {isJobExpired ? "Job expired" : `Job ${jobSnapshot.status.toLowerCase()}`}
                      </p>
                      <p className="text-[#A9B8AD]">
                        {isJobExpired
                          ? "This planning job passed its execution deadline. Start a new plan for this trip."
                          : (typeof jobSnapshot.error?.message === "string"
                              ? jobSnapshot.error.message
                              : typeof jobSnapshot.error?.detail === "string"
                                ? jobSnapshot.error.detail
                                : null) ||
                            (jobSnapshot.status === "SUPERSEDED"
                              ? "This planning job was superseded by a newer trip version or execution."
                              : jobSnapshot.status === "CANCELLED"
                                ? "Planning was cancelled before completion."
                                : "No itinerary was published for this execution.")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void triggerDurablePlan()}
                        disabled={isSubmitting}
                        className="btn-sage px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap"
                      >
                        Start New Plan
                      </button>
                      <Link
                        href="/journeys"
                        className="px-3 py-2 rounded-xl bg-[#15271F] text-[#B7C9AD] border border-[#233e32] text-xs font-semibold whitespace-nowrap"
                      >
                        Back to Your Journeys
                      </Link>
                    </div>
                  </div>
                )}

              {/* Committed Timeline Events */}
              {timelineEvents.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-[#233e32] max-h-56 overflow-y-auto">
                  {timelineEvents.map((ev) => (
                    <div
                      key={ev.id || `${activeJobId}-${ev.sequence}`}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-[#0D1915]/70"
                    >
                      <span className="text-[#F7F7F2]">
                        <span className="font-mono text-[#B7C9AD] mr-2">#{ev.sequence}</span>
                        {EVENT_LABELS[ev.event_type] ?? ev.event_type}
                      </span>
                      <span className="text-[10px] font-mono text-[#A9B8AD]">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Empty state before planning */}
          {!activeJobId && !itinerary && (
            <div className="glass-card p-8 rounded-3xl border border-[#233e32] text-center space-y-2">
              <Compass className="h-8 w-8 text-[#B7C9AD] mx-auto" />
              <h2 className="text-base font-bold text-[#F7F7F2]">Ready for Durable Planning</h2>
              <p className="text-xs text-[#A9B8AD] max-w-md mx-auto">
                Configure your origin, destinations, and optional dates, then start a durable
                planning job. Live progress, questions, route geometry, and budget will appear here.
              </p>
            </div>
          )}

          {/* Published Itinerary View */}
          {itinerary && (
            <div className="space-y-6">
              {/* Partial / Infeasible / Unavailable Geometry Banner */}
              {(itinerary.status === "partial" ||
                itinerary.routing_status === "ROUTING_UNAVAILABLE" ||
                itinerary.route_status === "INFEASIBLE" ||
                !itinerary.map_geojson) && (
                <div className="p-4 rounded-2xl bg-[#271E15]/80 border border-[#D4A373]/40 text-xs space-y-1">
                  <div className="flex items-center gap-2 font-bold text-[#F7F7F2]">
                    <AlertTriangle className="h-4 w-4 text-[#D4A373]" />
                    <span>
                      Partial or Unrouted Result ({itinerary.routing_status || itinerary.route_status || itinerary.status})
                    </span>
                  </div>
                  {itinerary.route_diagnostics.length > 0 ? (
                    <ul className="list-disc pl-5 text-[#A9B8AD] space-y-0.5">
                      {itinerary.route_diagnostics.map((diag, idx) => (
                        <li key={idx}>{diag}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[#A9B8AD]">
                      Authoritative road geometry is unavailable for this proposal; stops and
                      advisories are preserved without fabricated polylines.
                    </p>
                  )}
                </div>
              )}

              {/* Subheader & Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#233e32] pb-3">
                <div className="flex items-center flex-wrap gap-2">
                  {(
                    [
                      ["itinerary", "Solved Schedule"],
                      ["map", "Corridor Map"],
                      ["budget", "Itemized Budget"],
                      ["recommendations", "Corridor Places"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActiveTab(key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                        activeTab === key
                          ? "bg-[#15271F] text-[#B7C9AD] border border-[#B7C9AD]/30"
                          : "text-[#A9B8AD] hover:text-[#F7F7F2]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {savedTripId && (
                  <Link
                    href={`/trips/${savedTripId}`}
                    className="text-xs text-[#B7C9AD] bg-[#15271F] hover:bg-[#1c352a] border border-[#B7C9AD]/30 px-3 py-1.5 rounded-xl flex items-center gap-1.5 font-semibold"
                  >
                    <span>Open Full Trip View</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>

              {/* TAB 1: SOLVED SCHEDULE */}
              {activeTab === "itinerary" && (
                <div className="space-y-4">
                  {weatherStops.length > 0 ? (
                    <CorridorWeatherAdvisory stops={weatherStops} />
                  ) : (
                    <div className="p-3 rounded-xl bg-[#15271F]/60 border border-[#233e32] text-xs text-[#A9B8AD]">
                      Weather status: <span className="font-mono text-[#B7C9AD]">{itinerary.weather_status}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-3">
                    <div className="glass-card p-4 rounded-2xl border border-[#233e32]">
                      <span className="text-[11px] text-[#A9B8AD] block">Route Status</span>
                      <span className="text-sm font-bold text-[#F7F7F2]">
                        {itinerary.route_status || itinerary.routing_status || "UNROUTED"}
                      </span>
                    </div>
                    <div className="glass-card p-4 rounded-2xl border border-[#233e32]">
                      <span className="text-[11px] text-[#A9B8AD] block">Total Travel Time</span>
                      <span className="text-sm font-bold text-[#F7F7F2]">
                        {itinerary.schedule
                          ? `${Math.floor(itinerary.schedule.total_travel_minutes / 60)}h ${
                              itinerary.schedule.total_travel_minutes % 60
                            }m`
                          : "Unavailable"}
                      </span>
                    </div>
                    <div className="glass-card p-4 rounded-2xl border border-[#233e32]">
                      <span className="text-[11px] text-[#A9B8AD] block">Solver</span>
                      <span className="text-sm font-bold text-[#B7C9AD] flex items-center gap-1">
                        <CheckCircle2 className="h-4 w-4" />
                        {itinerary.schedule?.is_optimal ? "Optimal" : itinerary.status}
                      </span>
                    </div>
                  </div>

                  <div className="glass-card p-6 rounded-3xl border border-[#233e32] space-y-4">
                    <h3 className="text-sm font-bold text-[#F7F7F2] uppercase tracking-wider">
                      Published Stop Schedule
                    </h3>
                    {itinerary.schedule && itinerary.schedule.stops.length > 0 ? (
                      <div className="relative pl-6 border-l-2 border-[#233e32] space-y-6 ml-3">
                        {itinerary.schedule.stops.map((stop, idx) => (
                          <div key={`${stop.position}-${stop.name}`} className="relative">
                            <div className="absolute -left-[31px] top-0.5 h-4 w-4 rounded-full bg-[#15271F] border-2 border-[#B7C9AD]" />
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono text-[#B7C9AD]">
                                    Stop #{stop.position}
                                  </span>
                                  <h4 className="text-sm font-bold text-[#F7F7F2]">{stop.name}</h4>
                                  {(stop.is_hours_assumed || stop.hours_status === "HOURS_ASSUMED") && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#271E15] text-[#D4A373] text-[10px] font-mono">
                                      HOURS_ASSUMED
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#A9B8AD] mt-1">
                                  Arrival: <span className="text-[#F7F7F2]">{stop.arrival_time}</span>{" "}
                                  • Departure:{" "}
                                  <span className="text-[#F7F7F2]">{stop.departure_time}</span>
                                </p>
                              </div>
                              {idx > 0 && itinerary.schedule?.legs[idx - 1] && (
                                <div className="bg-[#0D1915] px-3 py-1.5 rounded-xl border border-[#233e32] text-xs">
                                  <span className="font-semibold text-[#B7C9AD]">
                                    {itinerary.schedule.legs[idx - 1].distance_km} km (
                                    {itinerary.schedule.legs[idx - 1].duration_minutes}m)
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#A9B8AD]">
                        No solved driving schedule was produced for this result.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: CORRIDOR MAP */}
              {activeTab === "map" && (
                <div className="space-y-4">
                  <div className="bg-[#15271F] p-4 rounded-2xl border border-[#233E32] flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#F7F7F2]">
                      <MapIcon className="w-4 h-4 text-[#B7C9AD]" />
                      <span>Authoritative Route Map</span>
                    </div>
                    <span className="text-xs font-mono text-[#B7C9AD]">
                      {itinerary.route_id ? `Route ${itinerary.route_id.slice(0, 8)}` : "No route geometry"}
                    </span>
                  </div>
                  {itinerary.map_geojson ? (
                    <div className="h-[480px] w-full rounded-2xl overflow-hidden border border-[#233E32]">
                      <CorridorMapWrapper
                        geoJson={itinerary.map_geojson}
                        stops={mapStops}
                        places={mapPlaces}
                        timezone={itinerary.timezone}
                      />
                    </div>
                  ) : (
                    <div className="p-6 rounded-2xl bg-[#0D1915] border border-[#233e32] text-xs text-[#A9B8AD]">
                      No road geometry is available for this itinerary. Per fail-closed routing rules,
                      straight-line polylines are not drawn.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: ITEMIZED BUDGET */}
              {activeTab === "budget" && (
                <div className="glass-card rounded-3xl p-6 border border-[#233e32] space-y-4">
                  <h3 className="text-sm font-bold text-[#F7F7F2] uppercase tracking-wider flex items-center gap-2">
                    <Receipt className="h-4 w-4 text-[#B7C9AD]" />
                    <span>Itemized Budget</span>
                  </h3>
                  <div className="divide-y divide-[#15271F] text-xs">
                    {itinerary.budget_lines.map((line, idx) => (
                      <div key={`${line.category}-${idx}`} className="py-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#F7F7F2]">{line.category}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[#15271F] text-[#B7C9AD] text-[10px] font-mono">
                              {line.amount === null ? "UNKNOWN" : line.estimated ? "ESTIMATED" : "QUOTED"}
                            </span>
                          </div>
                          <span className="text-[#A9B8AD]">
                            {line.unknown_reason || line.basis}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-[#F7F7F2]">
                          {line.amount === null ? "UNKNOWN" : `${line.currency} ${line.amount}`}
                        </span>
                      </div>
                    ))}
                  </div>
                  {itinerary.budget_summary && (
                    <div className="pt-3 border-t border-[#233e32] flex items-center justify-between text-xs">
                      <span className="text-[#A9B8AD]">
                        Known total ({itinerary.budget_summary.is_complete ? "complete" : `${itinerary.budget_summary.unknown_count} unknown items`})
                      </span>
                      <span className="font-mono font-bold text-[#B7C9AD] text-sm">
                        {itinerary.budget_summary.known_total.currency}{" "}
                        {itinerary.budget_summary.known_total.amount}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: CORRIDOR PLACES */}
              {activeTab === "recommendations" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {itinerary.editorial_recommendations.length > 0 ? (
                    itinerary.editorial_recommendations.map((rec, idx) => (
                      <div
                        key={`${rec.name ?? rec.primary_name ?? idx}`}
                        className="glass-card p-5 rounded-2xl border border-[#233e32] space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#F7F7F2] text-sm">
                            {rec.name ?? rec.primary_name ?? "Editorial Place"}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#15271F] text-[#B7C9AD] text-[10px] font-mono">
                            {rec.uncertainty}
                          </span>
                        </div>
                        {rec.description && <p className="text-[#A9B8AD]">{rec.description}</p>}
                        {rec.source && (
                          <p className="text-[11px] text-[#B7C9AD]">Source: {rec.source}</p>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="col-span-full p-6 rounded-2xl bg-[#0D1915] border border-[#233e32] text-xs text-[#A9B8AD]">
                      No editorial corridor recommendations were returned for this itinerary.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--bg-canvas)] flex flex-col items-center justify-center text-[var(--accent-primary)] gap-3">
          <div className="h-8 w-8 rounded-full border-2 border-[var(--accent-primary)] border-t-transparent animate-spin" />
          <span className="text-xs font-mono tracking-wider uppercase">
            Loading SWENA planner...
          </span>
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
