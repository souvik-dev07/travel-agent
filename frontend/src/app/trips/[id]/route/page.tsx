"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  MapPin,
  RefreshCw,
  Route,
} from "lucide-react";
import {
  getRoute,
  getRouteMap,
  getRouteVersions,
  getTrip,
  replanRoute,
  solveRoute,
  type TripResponse,
} from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  Map,
  MapControls,
  MapMarker,
  MapRoute,
  MarkerContent,
} from "@/components/ui/map";

function RouteOptimizerContent() {
  const params = useParams<{ id: string }>();
  const tripId = params.id;
  const { loading: authLoading, getToken } = useAuth();

  const [trip, setTrip] = useState<TripResponse | null>(null);
  const [routeData, setRouteData] = useState<Record<string, unknown> | null>(
    null
  );
  const [routeCoords, setRouteCoords] = useState<[number, number][]>([]);
  const [versions, setVersions] = useState<Record<string, unknown>[]>([]);
  const [completedStopIds, setCompletedStopIds] = useState<string[]>([]);
  const [currentLocation, setCurrentLocation] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !tripId) return;
    const token = getToken();

    getTrip(token, tripId)
      .then(async (t) => {
        setTrip(t);
        if (t.current_route_id) {
          const [r, m, v] = await Promise.all([
            getRoute(token, t.current_route_id),
            getRouteMap(token, t.current_route_id).catch(() => null),
            getRouteVersions(token, t.current_route_id).catch(() => ({
              versions: [],
            })),
          ]);
          setRouteData(r);
          if (m && Array.isArray(m.coordinates)) {
            setRouteCoords(m.coordinates as [number, number][]);
          }
          if (Array.isArray(v.versions)) {
            setVersions(v.versions as Record<string, unknown>[]);
          }
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load route");
      })
      .finally(() => setLoading(false));
  }, [tripId, authLoading, getToken]);

  const handleSolve = async () => {
    setError(null);
    setStatusMessage(null);
    setSubmitting(true);
    try {
      const res = await solveRoute(
        getToken(),
        { trip_id: tripId },
        crypto.randomUUID()
      );
      setStatusMessage(`Route solve queued (Job ${res.job_id}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to solve route");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReplan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trip?.current_route_id) return;
    setError(null);
    setStatusMessage(null);
    setSubmitting(true);
    try {
      const res = await replanRoute(
        getToken(),
        trip.current_route_id,
        {
          current_location: currentLocation.trim() || "Current corridor",
          replan_at: new Date().toISOString(),
          completed_stop_ids: completedStopIds,
          expected_previous_version: Number(routeData?.version ?? 1),
        },
        crypto.randomUUID()
      );
      setStatusMessage(`Replan queued (Job ${res.job_id}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to replan route");
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStop = (stopId: string) => {
    setCompletedStopIds((prev) =>
      prev.includes(stopId)
        ? prev.filter((id) => id !== stopId)
        : [...prev, stopId]
    );
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-6 py-12 text-sm text-text-muted">
        Loading route optimizer...
      </div>
    );
  }

  const solverStatus = String(routeData?.status ?? "DRAFT").toUpperCase();
  const isInfeasible = solverStatus === "INFEASIBLE";
  const stops = Array.isArray(routeData?.stops)
    ? (routeData.stops as Record<string, unknown>[])
    : [];

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Rail */}
        <aside className="space-y-4 lg:col-span-5">
          <div className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                  DIRECT ROUTE OPTIMIZER
                </span>
                <h1 className="mt-0.5 text-xl font-semibold text-evergreen">
                  {trip?.brief
                    ? `${trip.brief.origin_name} → ${trip.brief.destinations?.[0]?.name ?? ""}`
                    : `Trip ${tripId.slice(0, 8)}`}
                </h1>
              </div>
              <span className="rounded-full border border-border bg-amber-wash px-2.5 py-0.5 font-mono text-[10px] text-amber-notice">
                {solverStatus}
              </span>
            </div>

            {isInfeasible && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[12px] border border-error/40 bg-error/10 p-3.5 text-xs"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" />
                <div>
                  <p className="font-semibold text-error">
                    These constraints conflict
                  </p>
                  <p className="mt-0.5 text-text-muted">
                    The solver could not find a feasible route with the current
                    time windows or stop constraints.
                  </p>
                </div>
              </div>
            )}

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

            <div className="space-y-2 border-t border-border-card pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-semibold uppercase tracking-wider text-text-muted">
                  INTERMEDIATE STOPS ({stops.length})
                </span>
                <Link
                  href={`/trips/${tripId}`}
                  className="font-medium text-evergreen underline"
                >
                  Back to itinerary
                </Link>
              </div>

              {stops.length === 0 ? (
                <p className="rounded-xl border border-border-card bg-surface/50 p-4 text-xs text-text-muted">
                  No route stops loaded yet. Click{" "}
                  <strong>Calculate route</strong> to run the solver.
                </p>
              ) : (
                <ul className="space-y-2">
                  {stops.map((stop, idx) => {
                    const stopId = String(stop.id ?? idx);
                    const checked = completedStopIds.includes(stopId);
                    return (
                      <li
                        key={stopId}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border-card bg-surface/50 p-3 text-xs"
                      >
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStop(stopId)}
                          />
                          <MapPin className="h-3.5 w-3.5 text-sage" />
                          <span className="font-medium text-evergreen">
                            {String(stop.name ?? `Stop ${idx + 1}`)}
                          </span>
                        </label>
                        {checked && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-success">
                            <CheckCircle2 className="h-3 w-3" />
                            Done
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleSolve()}
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-tomato text-xs font-semibold text-on-tomato shadow-sm hover:bg-tomato-hover disabled:opacity-50"
            >
              <Route className="h-4 w-4" />
              <span>Calculate route</span>
            </button>
          </div>

          <form
            onSubmit={handleReplan}
            className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs space-y-3"
          >
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-evergreen" />
              <h2 className="text-sm font-semibold text-evergreen">
                Manual replan
              </h2>
            </div>

            <input
              id="current_location"
              type="text"
              value={currentLocation}
              onChange={(e) => setCurrentLocation(e.target.value)}
              placeholder="Current location (e.g. Siliguri Junction)"
              className="w-full min-h-[40px] rounded-[10px] border border-border bg-bg/60 px-3 text-xs text-evergreen"
            />

            <button
              type="submit"
              disabled={submitting || !trip?.current_route_id}
              className="h-10 w-full rounded-[10px] bg-evergreen text-xs font-semibold text-on-evergreen hover:opacity-90 disabled:opacity-50"
            >
              Replan from completed stops
            </button>
          </form>
        </aside>

        {/* Right Topographic Map / Corridor Workspace */}
        <section className="space-y-4 lg:col-span-7">
          <div className="relative h-[480px] w-full overflow-hidden rounded-[16px] border border-border-card bg-surface shadow-xs">
            <Map
              center={
                routeCoords[0] ?? [88.29, 26.88]
              }
              zoom={10}
              onMapClick={(lngLat) =>
                setCurrentLocation(
                  `${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)}`
                )
              }
            >
              <MapControls center={routeCoords[0] ?? [88.29, 26.88]} zoom={10} />
              {routeCoords.length >= 2 && (
                <MapRoute coordinates={routeCoords} color="#102D25" width={4} />
              )}
              {stops.map((stop, idx) => {
                const lng = Number(stop.lng ?? stop.longitude);
                const lat = Number(stop.lat ?? stop.latitude);
                if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
                return (
                  <MapMarker
                    key={String(stop.id ?? idx)}
                    longitude={lng}
                    latitude={lat}
                  >
                    <MarkerContent>
                      <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-evergreen font-mono text-[10px] font-bold text-white shadow">
                        {idx + 1}
                      </span>
                    </MarkerContent>
                  </MapMarker>
                );
              })}
            </Map>
          </div>

          <div className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs space-y-3">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-evergreen" />
              <h2 className="text-sm font-semibold text-evergreen">
                Route versions
              </h2>
            </div>
            {versions.length === 0 ? (
              <p className="text-xs text-text-muted">
                No version history recorded yet.
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {versions.map((v, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between rounded-lg border border-border-card bg-surface/50 px-3 py-2 font-mono"
                  >
                    <span>v{String(v.version ?? i + 1)}</span>
                    <span className="text-text-muted">
                      {String(v.status ?? "RECORDED")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default function RouteOptimizerPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-6 py-12 text-sm text-text-muted">
          Loading route optimizer...
        </div>
      }
    >
      <RouteOptimizerContent />
    </Suspense>
  );
}
