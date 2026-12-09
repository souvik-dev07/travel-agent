"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  FileEdit,
  Flower2,
  Info,
  Loader2,
  Mountain,
  PlaneTakeoff,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Users,
  Wallet,
} from "lucide-react";
import {
  ApiError,
  createTrip,
  getTrip,
  startTripPlan,
  updateTripBrief,
  type TripBrief,
  type TripResponse,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";
import { JobProgressPanel } from "@/components/planning/JobProgressPanel";
import { cn } from "@/lib/utils";

const INTEREST_TAGS = [
  "Tea estate walks",
  "Local cuisine & ferments",
  "Sunrise viewpoints",
  "Gentle walking pace",
  "Cultural & monastery visits",
  "Birdwatching & flora",
];

const DEFAULT_NARRATIVE =
  "7 days in Darjeeling and Kurseong in November. Two travelers, relaxed pace, heritage tea estate stays, daylight driving only.";

function TripBriefContent() {
  const searchParams = useSearchParams();
  const { loading: authLoading, getToken } = useAuth();

  const [trip, setTrip] = useState<TripResponse | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(() =>
    searchParams.get("jobId")
  );
  const [mode, setMode] = useState<"structured" | "narrative">("structured");

  const [narrative, setNarrative] = useState(
    () => searchParams.get("narrative") ?? DEFAULT_NARRATIVE
  );
  const [syncLabel, setSyncLabel] = useState("Fields in sync");

  const [origin, setOrigin] = useState("Kolkata (CCU / Howrah)");
  const [destination, setDestination] = useState(
    "Darjeeling via Kurseong & Mirik"
  );
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [flexibility, setFlexibility] = useState("± 1-2 days (Recommended)");
  const [travelers, setTravelers] = useState(2);
  const [rooms, setRooms] = useState("1 Room · Twin / King");
  const [stayCategory, setStayCategory] = useState(
    "Heritage tea estates & homestays"
  );
  const [budgetInr, setBudgetInr] = useState("160000");
  const [selectedInterests, setSelectedInterests] = useState<string[]>([
    "Tea estate walks",
    "Local cuisine & ferments",
    "Sunrise viewpoints",
    "Gentle walking pace",
  ]);
  const [mustVisits, setMustVisits] = useState("Tiger Hill, Batasia Loop");
  const [dietary, setDietary] = useState("");
  const [accessibility, setAccessibility] = useState("");
  const [daylightCurfew, setDaylightCurfew] = useState(true);
  const [altitudeStaging, setAltitudeStaging] = useState(true);
  const [pavedRoadsOnly, setPavedRoadsOnly] = useState(true);

  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const planIdempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const qTripId = searchParams.get("tripId");

    if (qTripId && !authLoading) {
      getTrip(getToken(), qTripId)
        .then((t) => {
          setTrip(t);
          if (t.brief) {
            setOrigin(t.brief.origin_name ?? "");
            setDestination(t.brief.destinations?.[0]?.name ?? "");
            setStartDate(t.brief.start_date ?? "");
            setEndDate(t.brief.end_date ?? "");
            setTravelers(t.brief.adults ?? 2);
            setBudgetInr(
              t.brief.target_budget?.amount != null
                ? String(t.brief.target_budget.amount)
                : ""
            );
            setMustVisits((t.brief.must_visit_places ?? []).join(", "));
            setDietary((t.brief.dietary_preferences ?? []).join(", "));
            setAccessibility(
              (t.brief.accessibility_requirements ?? []).join(", ")
            );
          }
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : "Failed to load trip");
        });
    }
  }, [searchParams, authLoading, getToken]);

  const toggleInterest = (tag: string) => {
    setSelectedInterests((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const buildBrief = (): TripBrief => ({
    origin_name: origin.trim(),
    origin_lat: 22.5726,
    origin_lng: 88.3639,
    destinations: [
      {
        name: destination.trim(),
        latitude: 27.041,
        longitude: 88.2636,
        stay_days: 3,
        is_must_visit: true,
      },
    ],
    start_date: startDate.trim() || null,
    end_date: endDate.trim() || null,
    timezone: "Asia/Kolkata",
    adults: Number(travelers) || 1,
    rooms: 1,
    target_budget: budgetInr.trim()
      ? { amount: Number(budgetInr), currency: "INR" }
      : null,
    must_visit_places: mustVisits
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    dietary_preferences: dietary
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    accessibility_requirements: accessibility
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    traveler_preferences: {
      interests: selectedInterests,
      notes: narrative.trim() || null,
    },
  });

  const handleSaveDraft = async (): Promise<TripResponse | null> => {
    setError(null);
    setStatusMessage(null);
    if (!origin.trim() || !destination.trim()) {
      setError("Origin and destination are required.");
      return null;
    }

    setSaving(true);
    try {
      const brief = buildBrief();
      let saved: TripResponse;
      if (!trip) {
        saved = await createTrip(getToken(), brief);
      } else {
        saved = await updateTripBrief(
          getToken(),
          trip.id,
          brief,
          trip.current_version,
          crypto.randomUUID()
        );
      }
      setTrip(saved);
      setStatusMessage(`Draft saved (v${saved.current_version}).`);
      return saved;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("Trip brief was updated elsewhere. Reloading latest version...");
        if (trip) {
          const latest = await getTrip(getToken(), trip.id).catch(() => null);
          if (latest) setTrip(latest);
        }
      } else {
        setError(err instanceof Error ? err.message : "Failed to save draft");
      }
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleStartPlanning = async () => {
    setError(null);
    setStatusMessage(null);

    let currentTrip = trip;
    if (!currentTrip) {
      currentTrip = await handleSaveDraft();
      if (!currentTrip) return;
    }

    setStarting(true);
    try {
      if (!planIdempotencyKeyRef.current) {
        planIdempotencyKeyRef.current = crypto.randomUUID();
      }
      const accepted = await startTripPlan(
        getToken(),
        currentTrip.id,
        planIdempotencyKeyRef.current
      );
      setActiveJobId(accepted.job_id);
      planIdempotencyKeyRef.current = null;
      setStatusMessage(`Planning started (Job ${accepted.job_id}).`);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} — Click Start planning again to retry safely.`
          : "Failed to start planning"
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <div>
      {/* Sub-bar */}
      <section className="w-full border-b border-border/80 bg-subbar">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-2.5 text-xs sm:px-6">
          <div className="flex items-center gap-2 font-medium text-text-muted">
            <span className="hover:text-evergreen">Trip Planner</span>
            <span className="font-mono text-[10px] text-border">/</span>
            <span className="font-semibold text-evergreen">
              {activeJobId ? `Run ${activeJobId.slice(0, 8)}` : "New Brief"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-card px-2.5 py-0.5 font-mono text-[11px] text-text-muted">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  trip ? "bg-success" : "bg-amber-500"
                )}
              />
              {trip ? `Saved · v${trip.current_version}` : "Draft · Unsaved"}
            </span>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {activeJobId && trip ? (
          <div className="space-y-6">
            <JobProgressPanel jobId={activeJobId} tripId={trip.id} />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveJobId(null)}
                className="inline-flex min-h-[44px] items-center rounded-[10px] border border-border bg-surface-card px-4 text-xs font-medium text-evergreen hover:bg-surface"
              >
                Back to Trip Brief
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header & Mode Switcher */}
            <div className="mb-8 space-y-4">
              <div className="flex flex-col justify-between gap-6 border-b border-border/70 pb-6 lg:flex-row lg:items-end">
                <div className="max-w-2xl space-y-1.5">
                  <h1 className="text-3xl font-semibold tracking-tight text-evergreen sm:text-4xl">
                    Plan your trip
                  </h1>
                  <p className="text-sm leading-relaxed text-evergreen/75 sm:text-base">
                    Provide the details of your journey or describe it in your
                    own words. We&apos;ll verify schedules, mountain driving
                    limits, and seasonal access.
                  </p>
                </div>

                <div
                  className="inline-flex shrink-0 self-start rounded-[10px] border border-border bg-[#EAE6DD] p-1 shadow-xs lg:self-auto"
                  role="tablist"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "structured"}
                    onClick={() => setMode("structured")}
                    className={cn(
                      "rounded-lg px-4 py-1.5 text-xs transition-all",
                      mode === "structured"
                        ? "bg-surface-card font-semibold text-evergreen shadow-xs"
                        : "font-medium text-evergreen/70 hover:text-evergreen"
                    )}
                  >
                    Structured Inputs
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "narrative"}
                    onClick={() => setMode("narrative")}
                    className={cn(
                      "rounded-lg px-4 py-1.5 text-xs transition-all",
                      mode === "narrative"
                        ? "bg-surface-card font-semibold text-evergreen shadow-xs"
                        : "font-medium text-evergreen/70 hover:text-evergreen"
                    )}
                  >
                    Describe in plain text
                  </button>
                </div>
              </div>

              {/* Synchronized Trip Narrative */}
              <div className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs sm:p-6">
                <div className="mb-3 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-2">
                    <FileEdit className="h-4 w-4 text-sage" />
                    <label
                      htmlFor="trip-narrative"
                      className="text-xs font-semibold uppercase tracking-wider text-evergreen"
                    >
                      Trip Narrative (Synchronized)
                    </label>
                  </div>
                  <span className="font-mono text-[11px] text-text-muted">
                    Editable preview · syncs instantly
                  </span>
                </div>

                <textarea
                  id="trip-narrative"
                  rows={3}
                  value={narrative}
                  onChange={(e) => setNarrative(e.target.value)}
                  placeholder="Describe where you want to go, dates, party size, travel pace, and constraints..."
                  className="w-full resize-y rounded-[10px] border border-border bg-surface/60 p-3.5 text-sm leading-relaxed text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none sm:text-base"
                />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-card/60 pt-2 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSyncLabel("Synced with form parameters!");
                        setTimeout(() => setSyncLabel("Fields in sync"), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 py-1.5 font-medium text-evergreen hover:bg-surface-soft transition-colors"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Sync to structured fields</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNarrative(DEFAULT_NARRATIVE);
                        setSyncLabel("Reset to sample");
                        setTimeout(() => setSyncLabel("Fields in sync"), 1800);
                      }}
                      className="rounded-[10px] px-3 py-1.5 text-text-muted hover:bg-surface hover:text-evergreen transition-colors"
                    >
                      Reset sample
                    </button>
                  </div>
                  <span className="font-mono text-[11px] text-text-muted">
                    {syncLabel}
                  </span>
                </div>
              </div>
            </div>

            {/* Main 8/4 Grid */}
            <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-8">
                {/* 1. Destination & Route Corridor */}
                <div className="space-y-5 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                        <Compass className="h-4 w-4" />
                      </div>
                      <h2 className="text-base font-semibold text-evergreen">
                        Destination &amp; Route Corridor
                      </h2>
                    </div>
                    <span className="font-mono text-[11px] text-text-muted">
                      2 legs detected
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="origin-field"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Origin Station / Terminal
                      </label>
                      <div className="flex items-center rounded-[10px] border border-border bg-surface/70 px-3.5 py-2.5 focus-within:border-evergreen focus-within:bg-surface-card">
                        <PlaneTakeoff className="mr-2 h-4 w-4 shrink-0 text-text-muted" />
                        <input
                          id="origin-field"
                          type="text"
                          value={origin}
                          onChange={(e) => setOrigin(e.target.value)}
                          className="w-full bg-transparent text-sm font-medium text-evergreen focus:outline-none"
                        />
                        <span className="shrink-0 rounded border border-border bg-surface-card px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
                          HUB
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="dest-field"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Target Destination Corridor
                      </label>
                      <div className="flex items-center rounded-[10px] border border-border bg-surface/70 px-3.5 py-2.5 focus-within:border-evergreen focus-within:bg-surface-card">
                        <Mountain className="mr-2 h-4 w-4 shrink-0 text-sage" />
                        <input
                          id="dest-field"
                          type="text"
                          value={destination}
                          onChange={(e) => setDestination(e.target.value)}
                          className="w-full bg-transparent text-sm font-medium text-evergreen focus:outline-none"
                        />
                        <span className="shrink-0 rounded bg-surface-soft px-1.5 py-0.5 font-mono text-[10px] text-evergreen">
                          2,042m
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-evergreen">
                      <Plus className="h-4 w-4" />
                      <span>Must-visit stops: {mustVisits || "None"}</span>
                    </span>
                    <span className="text-xs text-text-muted">
                      Suggested: Kurseong (acclimatization hub)
                    </span>
                  </div>
                </div>

                {/* 2. Dates & Flexibility */}
                <div className="space-y-5 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                        <Calendar className="h-4 w-4" />
                      </div>
                      <h2 className="text-base font-semibold text-evergreen">
                        Dates &amp; Flexibility
                      </h2>
                    </div>
                    <span className="rounded-full bg-surface px-2.5 py-0.5 font-mono text-[11px] font-medium text-evergreen">
                      {startDate && endDate ? "Dates set" : "Optional (HITL)"}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="dep-date"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Departure Date
                      </label>
                      <input
                        id="dep-date"
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-xs font-medium text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none sm:text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ret-date"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Return Date
                      </label>
                      <input
                        id="ret-date"
                        type="date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-xs font-medium text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none sm:text-sm"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="flexibility-select"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Flexibility
                      </label>
                      <select
                        id="flexibility-select"
                        value={flexibility}
                        onChange={(e) => setFlexibility(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-xs font-medium text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none sm:text-sm"
                      >
                        <option>± 1-2 days (Recommended)</option>
                        <option>Exact dates only</option>
                        <option>± 3 days (Corridor flexible)</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 3. Travelers & Stay Style */}
                <div className="space-y-5 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                        <Users className="h-4 w-4" />
                      </div>
                      <h2 className="text-base font-semibold text-evergreen">
                        Travelers &amp; Stay Style
                      </h2>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="party-count"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Travelers
                      </label>
                      <input
                        id="party-count"
                        type="number"
                        min={1}
                        value={travelers}
                        onChange={(e) => setTravelers(Number(e.target.value))}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-sm font-medium text-evergreen tabular-nums"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="room-pref"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Room Allocation
                      </label>
                      <select
                        id="room-pref"
                        value={rooms}
                        onChange={(e) => setRooms(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-xs font-medium text-evergreen sm:text-sm"
                      >
                        <option>1 Room · Twin / King</option>
                        <option>2 Rooms</option>
                        <option>Private cottage suite</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="stay-cat"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Stay Category
                      </label>
                      <select
                        id="stay-cat"
                        value={stayCategory}
                        onChange={(e) => setStayCategory(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-xs font-medium text-evergreen sm:text-sm"
                      >
                        <option>Heritage tea estates &amp; homestays</option>
                        <option>Boutique hill hotels</option>
                        <option>Comfort budget lodges</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 4. Budget & Transit Modality */}
                <div className="space-y-5 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                        <Wallet className="h-4 w-4" />
                      </div>
                      <h2 className="text-base font-semibold text-evergreen">
                        Budget &amp; Transit Modality
                      </h2>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="budget-inr"
                        className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
                      >
                        Estimated Budget (INR)
                      </label>
                      <input
                        id="budget-inr"
                        type="number"
                        min={0}
                        value={budgetInr}
                        onChange={(e) => setBudgetInr(e.target.value)}
                        className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/70 px-3 text-sm font-medium text-evergreen tabular-nums"
                      />
                      <p className="text-[11px] text-text-muted">
                        Includes permits, transport allowance, and private
                        estate stays without markup.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <span className="block text-xs font-semibold uppercase tracking-wider text-evergreen">
                        Preferred Travel Modes
                      </span>
                      <div className="space-y-2 text-xs">
                        <label className="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-surface/50 p-2 hover:bg-surface">
                          <input
                            type="checkbox"
                            defaultChecked
                            className="rounded border-border text-evergreen"
                          />
                          <span className="font-medium text-evergreen">
                            Rail (Vande Bharat / Express to NJP)
                          </span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-surface/50 p-2 hover:bg-surface">
                          <input
                            type="checkbox"
                            defaultChecked
                            className="rounded border-border text-evergreen"
                          />
                          <span className="font-medium text-evergreen">
                            Private 4WD / SUV for hill ghats
                          </span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-surface/50 p-2 hover:bg-surface">
                          <input
                            type="checkbox"
                            defaultChecked
                            className="rounded border-border text-evergreen"
                          />
                          <span className="font-medium text-evergreen">
                            Scenic toy train (DHR Ghoom loop)
                          </span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 5. Preferences & Field Interests */}
                <div className="space-y-4 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                        <Flower2 className="h-4 w-4" />
                      </div>
                      <h2 className="text-base font-semibold text-evergreen">
                        Preferences &amp; Field Interests
                      </h2>
                    </div>
                    <span className="font-mono text-[11px] text-text-muted">
                      Tap to toggle
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    {INTEREST_TAGS.map((tag) => {
                      const active = selectedInterests.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleInterest(tag)}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-all",
                            active
                              ? "bg-evergreen text-on-evergreen"
                              : "border border-border bg-surface text-evergreen hover:bg-surface-soft"
                          )}
                        >
                          <span>{tag}</span>
                          {active ? (
                            <Check className="h-3 w-3 opacity-80" />
                          ) : (
                            <Plus className="h-3 w-3 opacity-50" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 6. Advanced Constraints & Route Safety */}
                <div className="overflow-hidden rounded-[16px] border border-border-card bg-surface-card shadow-xs">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between p-5 hover:bg-surface/40 sm:p-6">
                      <div className="flex items-center gap-3">
                        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-evergreen">
                          <SlidersHorizontal className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-semibold text-evergreen sm:text-base">
                            Advanced constraints &amp; route safety
                          </h3>
                          <p className="mt-0.5 text-xs text-text-muted">
                            (3 configured, click to view/edit)
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="hidden font-mono text-xs text-text-muted sm:inline">
                          Expand
                        </span>
                        <ChevronDown className="h-5 w-5 text-text-muted transition-transform group-open:rotate-180" />
                      </div>
                    </summary>

                    <div className="space-y-4 border-t border-border-card px-6 pb-6 pt-4 text-xs">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <label
                            htmlFor="must-visits-input"
                            className="block font-semibold text-evergreen"
                          >
                            Must-visit stops
                          </label>
                          <input
                            id="must-visits-input"
                            type="text"
                            value={mustVisits}
                            onChange={(e) => setMustVisits(e.target.value)}
                            className="mt-1 w-full rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-evergreen"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="dietary-input"
                            className="block font-semibold text-evergreen"
                          >
                            Dietary restrictions
                          </label>
                          <input
                            id="dietary-input"
                            type="text"
                            value={dietary}
                            onChange={(e) => setDietary(e.target.value)}
                            placeholder="Vegetarian"
                            className="mt-1 w-full rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-evergreen"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="access-input"
                            className="block font-semibold text-evergreen"
                          >
                            Accessibility needs
                          </label>
                          <input
                            id="access-input"
                            type="text"
                            value={accessibility}
                            onChange={(e) => setAccessibility(e.target.value)}
                            placeholder="Step-free access"
                            className="mt-1 w-full rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-evergreen"
                          />
                        </div>
                      </div>

                      <label className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-surface/60 p-3.5">
                        <div>
                          <span className="font-semibold text-evergreen">
                            Daylight driving curfew
                          </span>
                          <p className="mt-0.5 text-text-muted">
                            Avoid driving past dusk in mountain sectors (16:45
                            IST sunset window).
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={daylightCurfew}
                          onChange={(e) => setDaylightCurfew(e.target.checked)}
                        />
                      </label>

                      <label className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-surface/60 p-3.5">
                        <div>
                          <span className="font-semibold text-evergreen">
                            Altitude acclimatization staging
                          </span>
                          <p className="mt-0.5 text-text-muted">
                            Staging stop at Kurseong (1,458m) before ascending
                            to Darjeeling (2,042m).
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={altitudeStaging}
                          onChange={(e) => setAltitudeStaging(e.target.checked)}
                        />
                      </label>

                      <label className="flex items-center justify-between gap-4 rounded-[10px] border border-border bg-surface/60 p-3.5">
                        <div>
                          <span className="font-semibold text-evergreen">
                            Road surface tolerance
                          </span>
                          <p className="mt-0.5 text-text-muted">
                            Paved macadam &amp; standard hill roads; avoid
                            unverified seasonal shortcuts.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={pavedRoadsOnly}
                          onChange={(e) => setPavedRoadsOnly(e.target.checked)}
                        />
                      </label>
                    </div>
                  </details>
                </div>

                {/* 7. Daylight Notice */}
                <div className="flex items-start gap-3.5 rounded-[16px] border border-amber-border bg-amber-wash p-4 sm:p-5">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-notice">
                    <Info className="h-4 w-4" />
                  </div>
                  <div className="space-y-1 text-xs">
                    <h4 className="font-semibold text-evergreen">
                      Daylight Notice
                    </h4>
                    <p className="leading-relaxed text-evergreen/80">
                      November dusk falls around <strong>16:48 IST</strong> in
                      the Sub-Himalayan foothills. Late afternoon arrivals will
                      be staged accordingly so all mountain climbs occur during
                      clear daylight.
                    </p>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Sticky Trip Summary */}
              <div className="space-y-4 lg:sticky lg:top-20 lg:col-span-4">
                <div className="space-y-5 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-sm">
                  <div className="flex items-center justify-between border-b border-border-card pb-3">
                    <div>
                      <span className="block font-mono text-[10px] uppercase tracking-wider text-text-muted">
                        Overview
                      </span>
                      <h3 className="text-lg font-bold text-evergreen">
                        Trip summary
                      </h3>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 font-mono text-[11px] font-medium text-evergreen">
                      <span className="h-1.5 w-1.5 rounded-full bg-sage" />
                      Ready to verify
                    </span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex items-start justify-between border-b border-surface py-1.5">
                      <span className="text-text-muted">Corridor</span>
                      <span className="text-right font-medium text-evergreen">
                        {origin.split(" ")[0]} → {destination.split(" ")[0]}
                      </span>
                    </div>
                    <div className="flex items-start justify-between border-b border-surface py-1.5">
                      <span className="text-text-muted">Window</span>
                      <div className="text-right">
                        <span className="block font-medium text-evergreen">
                          {startDate && endDate
                            ? `${startDate} – ${endDate}`
                            : "Dates open (HITL)"}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-start justify-between border-b border-surface py-1.5">
                      <span className="text-text-muted">Party</span>
                      <span className="font-medium text-evergreen tabular-nums">
                        {travelers} Travelers · {rooms.split("·")[0].trim()}
                      </span>
                    </div>
                    <div className="flex items-start justify-between border-b border-surface py-1.5">
                      <span className="text-text-muted">Focus</span>
                      <span className="max-w-[180px] text-right font-medium text-evergreen">
                        {selectedInterests.slice(0, 2).join(", ") ||
                          "Balanced corridor"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between py-1.5">
                      <span className="text-text-muted">Estimated budget</span>
                      <div className="text-right">
                        <span className="font-mono font-semibold text-evergreen tabular-nums">
                          {budgetInr
                            ? `₹${Number(budgetInr).toLocaleString()}`
                            : "Unknown"}
                        </span>
                        <span className="block text-[10px] text-text-muted">
                          All-inclusive stay &amp; transit
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-[10px] border border-border bg-surface/60 p-3.5 text-xs">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-evergreen">
                      Automated validation ready:
                    </span>
                    <ul className="space-y-1.5 text-[11px] text-text-muted">
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sage" />
                        <span>Rail timetables (Vande Bharat &amp; Rajdhani)</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sage" />
                        <span>Daylight sunset windows for hill sectors</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sage" />
                        <span>Mountain road viability &amp; altitude ascent</span>
                      </li>
                    </ul>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-[10px] border border-error/30 bg-error/10 p-3 text-xs text-error"
                    >
                      {error}
                    </div>
                  )}

                  {statusMessage && (
                    <div className="rounded-[10px] border border-success/30 bg-success/10 p-3 text-xs text-success">
                      {statusMessage}
                    </div>
                  )}

                  <div className="space-y-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleStartPlanning()}
                      disabled={saving || starting}
                      className="flex h-12 w-full items-center justify-center gap-2 rounded-[10px] bg-tomato text-sm font-semibold text-on-tomato shadow-sm hover:bg-tomato-hover disabled:opacity-50 transition-all"
                    >
                      {starting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <span>Start planning</span>
                          <ArrowRight className="h-4 w-4" />
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSaveDraft()}
                      disabled={saving || starting}
                      className="h-10 w-full rounded-[10px] border border-border bg-surface-card text-xs font-medium text-evergreen hover:bg-surface disabled:opacity-50 transition-colors"
                    >
                      {saving ? "Saving..." : "Save draft"}
                    </button>

                    <p className="pt-1 text-center text-[11px] leading-normal text-text-muted">
                      You can review and edit every leg before anything is
                      finalized.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-12 text-sm text-text-muted">
          Loading trip brief...
        </div>
      }
    >
      <TripBriefContent />
    </Suspense>
  );
}
