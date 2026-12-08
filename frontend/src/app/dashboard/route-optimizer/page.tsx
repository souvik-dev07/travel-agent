"use client";

import { useState } from "react";
import Link from "next/link";
import { MapPin, Plus, Route, X } from "lucide-react";
import { solveRoute } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  Map,
  MapControls,
  MapMarker,
  MapRoute,
  MarkerContent,
} from "@/components/ui/map";

interface WaypointItem {
  id: string;
  name: string;
  lng: number;
  lat: number;
}

const INITIAL_STOPS: WaypointItem[] = [
  { id: "siliguri", name: "Siliguri Terminal (Hub)", lng: 88.4316, lat: 26.7271 },
  {
    id: "kurseong",
    name: "Kurseong (Eagle's Crag & Makaibari)",
    lng: 88.2788,
    lat: 26.8825,
  },
  { id: "ghoom", name: "Ghoom Monastery (Yiga Choeling)", lng: 88.2483, lat: 27.0091 },
  {
    id: "darjeeling",
    name: "Darjeeling Mall Road / Chowrasta",
    lng: 88.2636,
    lat: 27.041,
  },
];

export default function DashboardRouteOptimizerPage() {
  const { getToken } = useAuth();
  const [origin, setOrigin] = useState("Siliguri Junction / NJP Terminal (WB)");
  const [destination, setDestination] = useState(
    "Darjeeling Mall Road / Chowrasta (via Ghoom)"
  );
  const [stops, setStops] = useState<WaypointItem[]>(INITIAL_STOPS);
  const [pickedCoords, setPickedCoords] = useState<{
    lng: number;
    lat: number;
  } | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleMapClick = (lngLat: { lng: number; lat: number }) => {
    setPickedCoords(lngLat);
    if (pickMode) {
      const nextIndex = stops.length + 1;
      setStops((prev) => [
        ...prev,
        {
          id: `picked-${Date.now()}`,
          name: `Picked Waypoint #${nextIndex} (${lngLat.lat.toFixed(4)}, ${lngLat.lng.toFixed(4)})`,
          lng: lngLat.lng,
          lat: lngLat.lat,
        },
      ]);
      setPickMode(false);
    }
  };

  const handleSolve = async () => {
    setError(null);
    setStatusMessage(null);
    setSubmitting(true);
    try {
      const res = await solveRoute(
        getToken(),
        {
          origin,
          destination,
          waypoints: stops.map((s) => ({
            name: s.name,
            lat: s.lat,
            lng: s.lng,
          })),
        },
        crypto.randomUUID()
      );
      setStatusMessage(`Route solve queued (Job ${res.job_id}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to solve route");
    } finally {
      setSubmitting(false);
    }
  };

  const routeCoords: [number, number][] = stops.map((s) => [s.lng, s.lat]);

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="space-y-4 lg:col-span-5">
          <div className="space-y-4 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                  DIRECT ROUTE OPTIMIZER
                </span>
                <h1 className="mt-0.5 text-xl font-semibold text-evergreen">
                  Darjeeling Ghat Passage
                </h1>
                <p className="mt-1 text-xs text-text-muted">
                  Waypoints are verified against daylight curfews, hairpin
                  grade caps, and verified road surfaces.
                </p>
              </div>
              <span className="rounded-full border border-amber-border bg-amber-wash px-2.5 py-0.5 font-mono text-[10px] text-amber-notice">
                Draft route
              </span>
            </div>

            <div className="space-y-3 border-t border-border-card pt-3">
              <div>
                <label className="block font-mono text-[10px] uppercase text-text-muted">
                  Start / Origin Point
                </label>
                <input
                  type="text"
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                  className="mt-1 w-full rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-xs font-medium text-evergreen"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase text-text-muted">
                  End / Destination Point
                </label>
                <input
                  type="text"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  className="mt-1 w-full rounded-[10px] border border-border bg-surface/60 px-3 py-2 text-xs font-medium text-evergreen"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-border-card pt-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  WAYPOINTS ({stops.length})
                </span>
                <button
                  type="button"
                  onClick={() => setPickMode((v) => !v)}
                  className="rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-[10px] font-semibold text-evergreen hover:bg-surface-soft"
                >
                  {pickMode ? "Click map to place..." : "+ Pick on map"}
                </button>
              </div>

              <ul className="space-y-2">
                {stops.map((s, idx) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border-card bg-surface/50 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-evergreen font-mono text-[10px] text-on-evergreen">
                        {idx + 1}
                      </span>
                      <div className="truncate">
                        <span className="block truncate font-medium text-evergreen">
                          {s.name}
                        </span>
                        <span className="font-mono text-[10px] text-text-muted tabular-nums">
                          {s.lat.toFixed(4)}° N, {s.lng.toFixed(4)}° E
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${s.name}`}
                      onClick={() =>
                        setStops((prev) => prev.filter((p) => p.id !== s.id))
                      }
                      className="rounded p-1 text-text-muted hover:text-error"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>

              <button
                type="button"
                onClick={() =>
                  setStops((prev) => [
                    ...prev,
                    {
                      id: `mirik-${Date.now()}`,
                      name: "Mirik Lake (+38km)",
                      lng: 88.1872,
                      lat: 26.8858,
                    },
                  ])
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2 text-xs font-medium text-evergreen hover:bg-surface"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Mirik Lake scenic stop</span>
              </button>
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
        </aside>

        <section className="space-y-3 lg:col-span-7">
          <div className="relative h-[560px] w-full overflow-hidden rounded-[16px] border border-border-card bg-surface shadow-xs">
            <Map
              center={[88.29, 26.88]}
              zoom={10}
              onMapClick={handleMapClick}
            >
              <MapControls center={[88.29, 26.88]} zoom={10} />
              <MapRoute coordinates={routeCoords} color="#102D25" width={4} />

              {stops.map((s, idx) => (
                <MapMarker
                  key={s.id}
                  longitude={s.lng}
                  latitude={s.lat}
                >
                  <MarkerContent>
                    <div className="flex flex-col items-center">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-evergreen font-mono text-[10px] font-bold text-white shadow">
                        {idx + 1}
                      </span>
                      <span className="mt-1 rounded-md border border-border-card bg-surface-card/95 px-2 py-0.5 text-[10px] font-semibold text-evergreen shadow-sm whitespace-nowrap">
                        {s.name.split("(")[0].trim()}
                      </span>
                    </div>
                  </MarkerContent>
                </MapMarker>
              ))}
            </Map>

            {/* Bottom WGS84 Coordinate Telemetry Bar */}
            <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex items-center gap-3 rounded-lg border border-border-card bg-surface-card/95 px-3 py-1.5 font-mono text-[10px] text-text-muted shadow-sm">
              <MapPin className="h-3.5 w-3.5 text-evergreen" />
              <span>
                {pickedCoords
                  ? `Picked: ${pickedCoords.lat.toFixed(4)}° N, ${pickedCoords.lng.toFixed(4)}° E`
                  : "WGS84 · Click map to inspect or pick waypoint"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between px-1 text-xs text-text-muted">
            <span>Powered by MapLibre GL (mapcn)</span>
            <Link
              href="/journeys"
              className="font-medium text-evergreen underline"
            >
              Open saved trip route from Your Journeys
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
