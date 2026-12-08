"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  Camera,
  FolderOpen,
  GitBranch,
  Map as MapIcon,
} from "lucide-react";
import { listTrips, type TripResponse } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";
import { cn } from "@/lib/utils";

const EXAMPLES = [
  {
    label: "Eastern Himalayan Foothills",
    text: "7 days in Darjeeling and Kurseong in November. Two travelers, slow pace, heritage tea stays, strict daylight driving.",
  },
  {
    label: "Western Ghats Coffee Circuit",
    text: "4 days in Coorg and Wayanad in November. Coffee estate stays, light walks, daylight driving only.",
  },
  {
    label: "Spiti High Pass Transition",
    text: "8 days from Shimla to Kaza via Kalpa in September. Gradual acclimatization, paved roads only.",
  },
];

export default function DashboardHomePage() {
  const router = useRouter();
  const { user, loading: authLoading, getToken } = useAuth();
  const [briefMode, setBriefMode] = useState<"quick" | "structured">("quick");
  const [narrative, setNarrative] = useState("");
  const [trips, setTrips] = useState<TripResponse[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(true);

  useEffect(() => {
    if (authLoading || !user) return;
    listTrips(getToken(), 5, 0)
      .then((res) => setTrips(res.items))
      .catch(() => setTrips([]))
      .finally(() => setLoadingTrips(false));
  }, [authLoading, user, getToken]);

  const handleContinue = (e: React.FormEvent) => {
    e.preventDefault();
    const q = narrative.trim()
      ? `?narrative=${encodeURIComponent(narrative.trim())}`
      : "";
    router.push(`/dashboard/trip-planner${q}`);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6">
      {/* Top 3 Tool Cards */}
      <section className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <Link
          href="/dashboard/trip-planner"
          className="group rounded-[16px] border-2 border-evergreen bg-surface-card p-6 shadow-xs transition-all hover:shadow-md"
        >
          <div className="mb-5 flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-evergreen">
              <Calendar className="h-5 w-5" />
            </div>
            <span className="rounded-full bg-sage-soft px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-evergreen">
              ACTIVE TOOL
            </span>
          </div>
          <h2 className="text-lg font-semibold text-evergreen">Trip Planner</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
            Turn dates, pace, and destinations into a verifiable day-by-day plan
            with daylight curfews.
          </p>
        </Link>

        <Link
          href="/dashboard/route-optimizer"
          className="group rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs transition-all hover:border-evergreen/50 hover:shadow-md"
        >
          <div className="mb-5 flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-evergreen">
              <GitBranch className="h-5 w-5" />
            </div>
            <span className="font-mono text-[11px] text-text-muted">
              Mountain Transit
            </span>
          </div>
          <h2 className="text-lg font-semibold text-evergreen">
            Route Optimizer
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
            Sequence mountain waypoints, calculate driving speeds, and avoid
            travelling past dusk.
          </p>
        </Link>

        <Link
          href="/dashboard/media-analyzer"
          className="group rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs transition-all hover:border-evergreen/50 hover:shadow-md"
        >
          <div className="mb-5 flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-evergreen">
              <Camera className="h-5 w-5" />
            </div>
            <span className="font-mono text-[11px] text-text-muted">
              Terrain Match
            </span>
          </div>
          <h2 className="text-lg font-semibold text-evergreen">
            Media Identifier
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
            Verify coordinates, ridge horizons, and field provenance from
            photographs.
          </p>
        </Link>
      </section>

      {/* Quick Brief Launcher Card */}
      <section className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-border bg-surface p-1 text-xs">
            <button
              type="button"
              onClick={() => setBriefMode("quick")}
              className={cn(
                "rounded-lg px-3.5 py-1.5 font-medium transition-colors",
                briefMode === "quick"
                  ? "bg-surface-card font-semibold text-evergreen shadow-xs"
                  : "text-text-muted hover:text-evergreen"
              )}
            >
              Quick Brief (Natural language)
            </button>
            <button
              type="button"
              onClick={() => {
                setBriefMode("structured");
                router.push("/dashboard/trip-planner");
              }}
              className={cn(
                "rounded-lg px-3.5 py-1.5 font-medium transition-colors",
                briefMode === "structured"
                  ? "bg-surface-card font-semibold text-evergreen shadow-xs"
                  : "text-text-muted hover:text-evergreen"
              )}
            >
              Structured inputs
            </button>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] text-text-muted">
            <span className="h-2 w-2 rounded-full bg-success" />
            <span>Ledger Engine Nominal</span>
            <span>·</span>
            <span>WORKSPACE: ACTIVE</span>
          </div>
        </div>

        <form onSubmit={handleContinue} className="space-y-4">
          <div>
            <label
              htmlFor="quick-brief-input"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen"
            >
              DESCRIBE YOUR TRAVEL GOALS &amp; OPERATING CONDITIONS
            </label>
            <textarea
              id="quick-brief-input"
              rows={4}
              value={narrative}
              onChange={(e) => setNarrative(e.target.value)}
              placeholder="e.g. 7 days in Darjeeling and Kurseong in November. Two travelers, slow pace, heritage tea stays, strict daylight driving."
              className="mt-2 w-full rounded-xl border border-border bg-bg/60 p-4 text-sm text-evergreen placeholder:text-text-muted/70 focus:border-evergreen focus:bg-surface-card focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-text-muted">Examples:</span>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setNarrative(ex.text)}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-evergreen hover:bg-surface-soft transition-colors"
              >
                {ex.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border-card pt-4">
            <span className="text-xs text-text-muted">
              Opens an editable brief before execution. Nothing is finalized
              without review.
            </span>
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-tomato px-5 text-sm font-semibold text-on-tomato shadow-sm hover:bg-tomato-hover transition-colors"
            >
              <span>Continue to brief</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </section>

      {/* Recent Journeys */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold text-evergreen">
              Recent journeys
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Pick up where you left off. Every proposal and route is saved in
              your local workspace.
            </p>
          </div>
          <Link
            href="/journeys"
            className="rounded-lg border border-border bg-surface-card px-3.5 py-2 text-xs font-medium text-evergreen hover:bg-surface"
          >
            View all journeys
          </Link>
        </div>

        {loadingTrips ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-[16px] border border-border-card bg-surface-card"
              />
            ))}
          </div>
        ) : trips.length === 0 ? (
          <div className="rounded-[16px] border border-border-card bg-surface-card p-8 text-center space-y-2">
            <FolderOpen className="mx-auto h-7 w-7 text-text-muted" />
            <p className="text-sm font-medium text-evergreen">
              No saved journeys yet
            </p>
            <p className="text-xs text-text-muted">
              Start a brief above or open Trip Planner to create your first
              corridor.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {trips.map((t) => {
              const href = t.has_published_itinerary
                ? `/trips/${t.id}`
                : t.resumable_job_id
                  ? `/dashboard/trip-planner?tripId=${t.id}&jobId=${t.resumable_job_id}`
                  : `/dashboard/trip-planner?tripId=${t.id}`;

              return (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-[16px] border border-border-card bg-surface-card p-4 shadow-xs"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-evergreen">
                      <MapIcon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-evergreen">
                          {t.display_label ??
                            (t.brief
                              ? `${t.brief.origin} to ${t.brief.destination}`
                              : `Trip ${t.id.slice(0, 8)}`)}
                        </span>
                        <span className="rounded-full bg-success/10 px-2.5 py-0.5 font-mono text-[10px] font-medium text-success">
                          {t.resumable_job_status ??
                            t.latest_job_status ??
                            (t.has_published_itinerary
                              ? "Ready for review"
                              : "Draft")}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-text-muted">
                        v{t.version} · {t.brief?.travelers ?? 2} Travelers
                      </p>
                    </div>
                  </div>

                  <Link
                    href={href}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-border bg-surface-card px-4 text-xs font-medium text-evergreen hover:bg-surface"
                  >
                    <span>Resume</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
