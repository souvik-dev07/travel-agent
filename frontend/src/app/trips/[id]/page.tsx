"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Calendar,
  CloudSun,
  Compass,
  Hotel,
  MapPin,
  Route,
  Sparkles,
  Utensils,
  Wallet,
} from "lucide-react";
import {
  ApiError,
  getTrip,
  getTripItinerary,
  getTripWeather,
  type TripResponse,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";

function TripItineraryContent() {
  const params = useParams<{ id: string }>();
  const tripId = params.id;
  const { loading: authLoading, getToken } = useAuth();

  const [trip, setTrip] = useState<TripResponse | null>(null);
  const [itinerary, setItinerary] = useState<Record<string, unknown> | null>(
    null
  );
  const [weather, setWeather] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [planningInProgress, setPlanningInProgress] = useState(false);

  useEffect(() => {
    if (authLoading || !tripId) return;
    const token = getToken();

    Promise.all([
      getTrip(token, tripId),
      getTripItinerary(token, tripId).catch((err) => {
        if (err instanceof ApiError && err.status === 409) {
          setPlanningInProgress(true);
          return null;
        }
        throw err;
      }),
      getTripWeather(token, tripId).catch(() => null),
    ])
      .then(([t, it, w]) => {
        setTrip(t);
        setItinerary(it);
        setWeather(w);
      })
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : "Failed to load itinerary"
        );
      })
      .finally(() => setLoading(false));
  }, [tripId, authLoading, getToken]);

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-6 py-12 text-sm text-text-muted">
        Loading itinerary proposal...
      </div>
    );
  }

  if (planningInProgress) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="space-y-4 rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
          <h1 className="text-2xl font-semibold text-evergreen">
            Planning in progress
          </h1>
          <p className="text-sm text-text-muted">
            This trip does not have a published itinerary yet. Resume the
            planning session to watch progress or answer pending questions.
          </p>
          <Link
            href={`/dashboard?tripId=${tripId}`}
            className="inline-flex min-h-[44px] items-center rounded-[10px] bg-tomato px-5 text-sm font-semibold text-on-tomato"
          >
            Resume planning
          </Link>
        </div>
      </div>
    );
  }

  if (error || !itinerary) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="space-y-3 rounded-[16px] border border-error/30 bg-error/10 p-6">
          <h1 className="text-xl font-semibold text-error">
            Itinerary unavailable
          </h1>
          <p className="text-sm text-text-muted">
            {error ?? "No published proposal was found for this trip."}
          </p>
          <Link
            href={`/dashboard?tripId=${tripId}`}
            className="inline-flex min-h-[44px] items-center rounded-[10px] border border-border bg-surface-card px-4 text-sm font-medium text-evergreen"
          >
            Back to Trip Brief
          </Link>
        </div>
      </div>
    );
  }

  const days = Array.isArray(itinerary.days)
    ? (itinerary.days as Record<string, unknown>[])
    : [];
  const isPartial =
    itinerary.status === "PARTIAL" ||
    itinerary.is_partial === true ||
    !itinerary.route_id;
  const budget = (itinerary.budget as Record<string, unknown> | undefined) ?? {};
  const food = Array.isArray(itinerary.food)
    ? (itinerary.food as Record<string, unknown>[])
    : [];
  const lodging = Array.isArray(itinerary.lodging)
    ? (itinerary.lodging as Record<string, unknown>[])
    : [];
  const hiddenPlaces = Array.isArray(itinerary.hidden_places)
    ? (itinerary.hidden_places as Record<string, unknown>[])
    : [];
  const evidence = Array.isArray(itinerary.evidence)
    ? (itinerary.evidence as Record<string, unknown>[])
    : [];

  return (
    <div>
      {/* Sub-bar */}
      <section className="w-full border-b border-border/80 bg-subbar">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-6 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-mono text-text-muted">
            <span className="font-semibold text-evergreen">
              SESSION: {tripId.slice(0, 12)}
            </span>
            <span>·</span>
            <span>
              {trip?.brief
                ? `${trip.brief.origin_name} → ${trip.brief.destinations?.[0]?.name ?? ""}`
                : "Corridor Proposal"}
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-card px-2.5 py-0.5 font-mono text-[11px] text-evergreen">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            {isPartial ? "Partial Corridor Result" : "Proposal Ready for Review"}
          </span>
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-8 px-6 py-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
          <div>
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-muted">
              AUDITED CORRIDOR PROPOSAL · NON-CUSTODIAL SCHEDULE
            </span>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-evergreen sm:text-4xl">
              Itinerary Proposal:{" "}
              {trip?.brief
                ? `${trip.brief.origin_name} to ${trip.brief.destinations?.[0]?.name ?? ""}`
                : tripId}
            </h1>
            <p className="mt-2 font-mono text-xs text-text-muted">
              Travelers: {trip?.brief?.adults ?? 2} · Days: {days.length}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/trips/${tripId}/route`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-evergreen px-4 text-xs font-semibold text-on-evergreen hover:opacity-90"
            >
              <Route className="h-4 w-4" />
              Route optimizer
            </Link>
            <Link
              href={`/dashboard?tripId=${tripId}`}
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-border bg-surface-card px-4 text-xs font-medium text-evergreen hover:bg-surface"
            >
              Edit brief
            </Link>
          </div>
        </div>

        {isPartial && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-[16px] border border-amber-border bg-amber-wash p-4 text-sm"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-notice" />
            <div>
              <p className="font-semibold text-evergreen">
                Partial corridor result
              </p>
              <p className="mt-0.5 text-xs text-text-muted">
                Some route geometry or research coverage is incomplete. The
                schedule and verified stops remain usable without a map.
              </p>
            </div>
          </div>
        )}

        {/* 8/4 Grid */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-evergreen" />
                <h2 className="text-xl font-semibold text-evergreen">
                  Corridor Timeline &amp; Day-by-Day Operations
                </h2>
              </div>
              <span className="rounded border border-border bg-surface-card px-2.5 py-0.5 font-mono text-[11px] text-text-muted">
                {days.length} DAYS
              </span>
            </div>

            {days.length === 0 ? (
              <div className="rounded-[16px] border border-border-card bg-surface-card p-6 text-sm text-text-muted">
                No day-by-day schedule items were returned.
              </div>
            ) : (
              <div className="space-y-4">
                {days.map((day, idx) => (
                  <div
                    key={idx}
                    className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-border-card pb-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="rounded bg-evergreen px-2 py-0.5 font-mono text-[11px] font-semibold text-on-evergreen">
                          DAY {String(day.day_number ?? idx + 1)}
                        </span>
                        <span className="text-sm font-semibold text-evergreen">
                          {String(day.title ?? "Corridor leg")}
                        </span>
                      </div>
                    </div>

                    {Array.isArray(day.stops) && day.stops.length > 0 ? (
                      <ul className="space-y-2 text-xs">
                        {(day.stops as Record<string, unknown>[]).map(
                          (stop, sIdx) => (
                            <li
                              key={sIdx}
                              className="flex items-center justify-between rounded-lg border border-border-card bg-surface/50 px-3.5 py-2.5"
                            >
                              <div className="flex items-center gap-2">
                                <MapPin className="h-3.5 w-3.5 shrink-0 text-sage" />
                                <span className="font-semibold text-evergreen">
                                  {String(stop.name ?? stop.title ?? "Stop")}
                                </span>
                              </div>
                              {stop.time ? (
                                <span className="font-mono text-[11px] text-text-muted tabular-nums">
                                  {String(stop.time)}
                                </span>
                              ) : null}
                            </li>
                          )
                        )}
                      </ul>
                    ) : (
                      <p className="text-xs text-text-muted">
                        {String(day.summary ?? "No stops listed.")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {hiddenPlaces.length > 0 && (
              <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-evergreen" />
                  <h2 className="text-lg font-semibold text-evergreen">
                    Candidate Alternatives &amp; Hidden Places
                  </h2>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {hiddenPlaces.map((hp, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-border-card bg-surface/50 p-4 text-xs"
                    >
                      <p className="font-semibold text-evergreen">
                        {String(hp.name ?? "Hidden place")}
                      </p>
                      {hp.description ? (
                        <p className="mt-1 text-text-muted">
                          {String(hp.description)}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {evidence.length > 0 && (
              <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
                <div className="flex items-center gap-2">
                  <Compass className="h-5 w-5 text-evergreen" />
                  <h2 className="text-lg font-semibold text-evergreen">
                    Audited Evidence &amp; System Telemetry
                  </h2>
                </div>
                <ul className="space-y-2 font-mono text-xs text-text-muted">
                  {evidence.map((ev, i) => (
                    <li
                      key={i}
                      className="rounded-lg border border-border-card bg-surface/50 px-3.5 py-2.5"
                    >
                      {String(ev.summary ?? ev.source ?? JSON.stringify(ev))}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {/* Right Sidebar */}
          <aside className="space-y-5 lg:col-span-4">
            <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <Wallet className="h-5 w-5 text-evergreen" />
                <h2 className="text-base font-semibold text-evergreen">
                  Structured Cost Basis &amp; Unknowns
                </h2>
              </div>
              <p className="font-mono text-2xl font-semibold text-evergreen tabular-nums">
                {budget.total_inr != null
                  ? `₹${Number(budget.total_inr).toLocaleString()}`
                  : "Unknown"}
              </p>
              <p className="text-xs text-text-muted">
                Unverified costs and unmetered local fees remain marked as
                Unknown.
              </p>
            </section>

            <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <CloudSun className="h-5 w-5 text-evergreen" />
                <h2 className="text-base font-semibold text-evergreen">
                  Astronomical Ephemeris &amp; Weather
                </h2>
              </div>
              {weather ? (
                <div className="space-y-1 text-xs text-text-muted">
                  <p className="font-semibold text-evergreen">
                    Status: {String(weather.status ?? "Available")}
                  </p>
                  {weather.summary ? <p>{String(weather.summary)}</p> : null}
                </div>
              ) : (
                <p className="text-xs text-text-muted">
                  Weather attribution unavailable for this corridor.
                </p>
              )}
            </section>

            {food.length > 0 && (
              <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-2.5">
                <div className="flex items-center gap-2">
                  <Utensils className="h-4 w-4 text-evergreen" />
                  <h2 className="text-base font-semibold text-evergreen">
                    Verified Dining
                  </h2>
                </div>
                <ul className="space-y-1.5 text-xs text-text-muted">
                  {food.map((f, i) => (
                    <li key={i}>{String(f.name ?? f.title ?? "Dining stop")}</li>
                  ))}
                </ul>
              </section>
            )}

            {lodging.length > 0 && (
              <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-2.5">
                <div className="flex items-center gap-2">
                  <Hotel className="h-4 w-4 text-evergreen" />
                  <h2 className="text-base font-semibold text-evergreen">
                    Lodging
                  </h2>
                </div>
                <ul className="space-y-1.5 text-xs text-text-muted">
                  {lodging.map((l, i) => (
                    <li key={i}>{String(l.name ?? l.title ?? "Stay")}</li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>

        {/* Bottom Dark Evergreen Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] bg-[#102D25] p-5 text-[#F7F5EF]">
          <div>
            <p className="text-sm font-semibold">
              Proposal Specimen Ready to Execute
            </p>
            <p className="text-xs text-[#F7F5EF]/70">
              Calibrated to corridor constraints and daylight windows.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/dashboard?tripId=${tripId}`}
              className="rounded-[10px] border border-[#F7F5EF]/30 px-4 py-2 text-xs font-medium hover:bg-[#1b3d33]"
            >
              Request changes
            </Link>
            <Link
              href="/journeys"
              className="rounded-[10px] bg-tomato px-4 py-2 text-xs font-semibold text-on-tomato hover:bg-tomato-hover"
            >
              Save plan to Your Journeys
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TripItineraryPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-6 py-12 text-sm text-text-muted">
          Loading itinerary...
        </div>
      }
    >
      <TripItineraryContent />
    </Suspense>
  );
}
