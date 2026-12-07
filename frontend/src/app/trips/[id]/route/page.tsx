"use client";

import React, { use } from "react";
import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import CorridorMapWrapper from "@/components/map/CorridorMapWrapper";
import {
  buildSampleRouteOptimizationPayload,
  isTerminalRouteJobStatus,
} from "@/lib/routeOptimizationSubmission";
import { useRouteOptimization } from "@/lib/useRouteOptimization";
import type { StopFeatureProperties } from "@/types/routing";
import {
  Compass,
  ArrowLeft,
  Navigation,
  RefreshCw,
  AlertTriangle,
  Clock,
  Fuel,
  MapPin,
  RotateCcw,
  Lock,
} from "lucide-react";

interface RouteOptimizationPageProps {
  params: Promise<{ id: string }>;
}

export default function RouteOptimizationPage({ params }: RouteOptimizationPageProps) {
  const resolvedParams = use(params);
  const tripId = resolvedParams.id;

  const {
    jobId,
    routeMap,
    jobStatus,
    error,
    geometryNotice,
    isSubmitting,
    isPolling,
    submitRouteOptimization,
    startPolling,
  } = useRouteOptimization({ autoRecover: true });

  const activeStops = (routeMap?.features || [])
    .filter((f) => f.properties?.feature_type === "stop")
    .map((f) => f.properties as StopFeatureProperties)
    .sort((a, b) => a.stop_order - b.stop_order);

  const handleSampleRouteSubmit = async () => {
    await submitRouteOptimization(buildSampleRouteOptimizationPayload());
  };

  const routeStatus = routeMap?.properties?.status || routeMap?.status;
  const totalDistKm = routeMap?.properties?.total_distance_m
    ? (routeMap.properties.total_distance_m / 1000).toFixed(1)
    : routeMap?.total_distance_m
      ? (routeMap.total_distance_m / 1000).toFixed(1)
      : null;

  const totalDurationStr = (() => {
    const s = routeMap?.properties?.total_travel_seconds ?? routeMap?.total_travel_seconds;
    if (s === undefined) return null;
    const hours = Math.floor(s / 3600);
    const mins = Math.round((s % 3600) / 60);
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  })();

  const fuelCost = routeMap?.properties?.fuel_cost ?? routeMap?.fuel_cost;
  const diagnostics = routeMap?.properties?.diagnostics || routeMap?.diagnostics || [];

  return (
    <div className="min-h-screen bg-[#0A1410] text-[#F7F7F2] flex flex-col font-sans">
      <Navbar />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Breadcrumb Navigation & Header */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href={`/trips/${tripId}`}
              className="inline-flex items-center gap-1.5 text-xs text-[#A9B8AD] hover:text-[#B7C9AD] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Trip Details</span>
            </Link>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#F7F7F2] flex items-center gap-2.5">
              <Compass className="w-7 h-7 text-[#B7C9AD]" />
              <span>Route Optimizer & Geospatial Map</span>
            </h1>
          </div>
        </div>

        {/* Polling / Solving Progress Banner */}
        {isPolling && (
          <div className="mb-6 bg-[#15271F] border border-[rgba(183,201,173,0.3)] rounded-2xl p-4 flex items-center gap-4 shadow-xl animate-pulse">
            <div className="w-6 h-6 rounded-full border-2 border-[#B7C9AD] border-t-transparent animate-spin shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-[#F7F7F2] flex items-center gap-2">
                <span>Solving Vehicle Routing Problem with Time Windows...</span>
                <span className="text-[10px] uppercase tracking-wider bg-[#102D25] text-[#B7C9AD] px-2 py-0.5 rounded-full border border-[#233E32]">
                  {jobStatus}
                </span>
              </div>
              <p className="text-xs text-[#A9B8AD] truncate">
                Job ID: {jobId} • Polling routing matrix and OR-Tools solver status.
              </p>
            </div>
          </div>
        )}

        {/* Error Card with Retry Button */}
        {error && (
          <div className="mb-6 bg-red-950/80 border border-red-700/80 rounded-2xl p-4 flex items-start justify-between gap-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-red-200">Optimization Error</div>
                <div className="text-xs text-red-300 mt-1 leading-relaxed">{error}</div>
              </div>
            </div>
            <button
              onClick={() =>
                jobId && !isTerminalRouteJobStatus(jobStatus)
                  ? startPolling(jobId)
                  : handleSampleRouteSubmit()
              }
              className="px-3 py-1.5 bg-red-900/60 hover:bg-red-800/60 border border-red-600/50 rounded-lg text-xs font-semibold text-red-100 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Honest notice when real road polyline geometry is unavailable */}
        {geometryNotice && (
          <div
            role="status"
            className="mb-6 bg-amber-950/60 border border-amber-700/80 rounded-2xl p-4 flex items-start gap-3 shadow-xl"
          >
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-amber-200">Road Geometry Unavailable</div>
              <p className="text-xs text-amber-300/90 mt-1 leading-relaxed">{geometryNotice}</p>
            </div>
          </div>
        )}

        {/* Main Grid: Left Map Canvas, Right Summary and Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-10">
          {/* Map Column (2 Span on desktop) */}
          <div className="lg:col-span-2 space-y-4">
            <div className="h-130 w-full rounded-2xl overflow-hidden border border-[#233E32] shadow-2xl relative">
              <CorridorMapWrapper geoJson={routeMap} />
            </div>

            {/* Diagnostics Banner if INFEASIBLE or Warnings */}
            {diagnostics.length > 0 && (
              <div
                className={`p-4 rounded-xl border ${
                  routeStatus === "INFEASIBLE"
                    ? "bg-red-950/60 border-red-800/80 text-red-200"
                    : "bg-amber-950/60 border-amber-800/80 text-amber-200"
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider mb-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>
                    {routeStatus === "INFEASIBLE"
                      ? "Mathematical Hard Constraint Infeasibility"
                      : "Route Optimization Advisory"}
                  </span>
                </div>
                <ul className="text-xs space-y-1 pl-5 list-disc">
                  {diagnostics.map((diag, i) => (
                    <li key={i}>{diag}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Right Column: Trip Summary Card, Stops List & Honest Feature Status */}
          <div className="space-y-6">
            {/* Trip Summary Card */}
            <div className="bg-[#15271F] rounded-2xl border border-[#233E32] p-5 shadow-xl">
              <h2 className="text-sm font-bold text-[#F7F7F2] uppercase tracking-wider mb-4 flex items-center justify-between">
                <span>Trip Execution Metrics</span>
                {routeStatus && (
                  <span
                    id="route-status-badge"
                    data-testid="route-status-badge"
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                      routeStatus === "FEASIBLE" || routeStatus === "OPTIMAL"
                        ? "bg-emerald-950 text-emerald-300 border-emerald-700"
                        : routeStatus === "PARTIAL"
                          ? "bg-amber-950 text-amber-300 border-amber-700"
                          : "bg-red-950 text-red-300 border-red-700"
                    }`}
                  >
                    {routeStatus}
                  </span>
                )}
              </h2>

              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-[#0D1915] p-3 rounded-xl border border-[#233E32]">
                  <div className="text-[10px] text-[#A9B8AD] flex items-center gap-1 mb-1">
                    <Navigation className="w-3 h-3 text-[#B7C9AD]" />
                    <span>Distance</span>
                  </div>
                  <div className="text-base font-bold text-[#F7F7F2]">
                    {totalDistKm ? `${totalDistKm} km` : "N/A"}
                  </div>
                </div>

                <div className="bg-[#0D1915] p-3 rounded-xl border border-[#233E32]">
                  <div className="text-[10px] text-[#A9B8AD] flex items-center gap-1 mb-1">
                    <Clock className="w-3 h-3 text-[#B7C9AD]" />
                    <span>Duration</span>
                  </div>
                  <div className="text-base font-bold text-[#F7F7F2]">
                    {totalDurationStr || "N/A"}
                  </div>
                </div>

                <div className="bg-[#0D1915] p-3 rounded-xl border border-[#233E32] col-span-2">
                  <div className="text-[10px] text-[#A9B8AD] flex items-center gap-1 mb-1">
                    <Fuel className="w-3 h-3 text-[#B7C9AD]" />
                    <span>Fuel Estimate</span>
                  </div>
                  <div className="text-base font-bold text-[#B7C9AD]">
                    {fuelCost ? `₹${fuelCost}` : "Not quoted"}
                  </div>
                </div>
              </div>

              {activeStops.length > 0 && (
                <div className="mb-4 space-y-1.5">
                  <div className="text-[10px] text-[#A9B8AD] font-semibold uppercase tracking-wider">
                    Optimized Stops ({activeStops.length})
                  </div>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    {activeStops.map((stop) => (
                      <div
                        key={stop.id}
                        className="p-2.5 rounded-lg border border-[#233E32] bg-[#0D1915] text-xs flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <MapPin className="w-3.5 h-3.5 text-[#B7C9AD] shrink-0" />
                          <span className="truncate font-medium text-[#F7F7F2]">
                            {stop.stop_order}. {stop.name}
                          </span>
                        </div>
                        {stop.dwell_seconds > 0 && (
                          <span className="text-[10px] text-[#A9B8AD] shrink-0">
                            {Math.round(stop.dwell_seconds / 60)}m stay
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isPolling && (
                <button
                  onClick={handleSampleRouteSubmit}
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 bg-[#B7C9AD] hover:bg-[#a5b99a] text-[#102D25] font-bold text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Navigation className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? "Submitting..."
                      : routeMap
                        ? "Recalculate Optimal Route"
                        : "Generate Optimal Route"}
                  </span>
                </button>
              )}
            </div>

            {/* Disabled Replan & Version History Panel */}
            <div className="bg-[#15271F]/70 rounded-2xl border border-[#233E32] p-5 shadow-xl">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-sm font-bold text-[#F7F7F2] uppercase tracking-wider flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#A9B8AD]" />
                  <span>Mid-Trip Replan & Versions</span>
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#233E32] bg-[#0D1915] px-2 py-0.5 text-[10px] font-semibold text-[#A9B8AD]">
                  <Lock className="w-3 h-3" />
                  Unavailable
                </span>
              </div>

              <p className="text-[11px] text-[#A9B8AD] leading-relaxed mb-3">
                Persisted route version history and mid-trip live replanning endpoints are not
                enabled on this backend yet, so those controls are disabled instead of failing.
                Use &ldquo;Recalculate Optimal Route&rdquo; above to run a fresh optimization job.
              </p>

              <button
                type="button"
                disabled
                aria-disabled="true"
                className="w-full py-2.5 px-4 bg-[#102D25]/60 text-[#A9B8AD] border border-[#233E32] font-bold text-xs rounded-xl flex items-center justify-center gap-2 opacity-50 cursor-not-allowed"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Mid-Trip Replanning Disabled</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
