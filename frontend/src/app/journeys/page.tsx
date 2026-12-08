"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpDown,
  FolderOpen,
  MoreVertical,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import { listTrips, type TripResponse } from "@/lib/api";
import { useAuth } from "@/components/providers/AuthProvider";
import { cn } from "@/lib/utils";

type FilterType = "all" | "trips" | "routes" | "drafts";

export default function JourneysPage() {
  const { user, loading: authLoading, getToken } = useAuth();
  const [trips, setTrips] = useState<TripResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<FilterType>("all");

  useEffect(() => {
    if (authLoading || !user) return;

    listTrips(getToken(), 50, 0)
      .then((res) => setTrips(res.items))
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : "Failed to load your journeys"
        );
      })
      .finally(() => setLoading(false));
  }, [authLoading, user, getToken]);

  const filtered = trips.filter((t) => {
    const label = (
      t.display_label ??
      `${t.brief?.origin ?? ""} ${t.brief?.destination ?? ""}`
    ).toLowerCase();
    if (searchQuery && !label.includes(searchQuery.toLowerCase())) return false;
    if (typeFilter === "trips" && !t.has_published_itinerary) return false;
    if (typeFilter === "routes" && !t.route_id) return false;
    if (typeFilter === "drafts" && t.has_published_itinerary) return false;
    if (
      statusFilter !== "all" &&
      (t.resumable_job_status ?? t.latest_job_status ?? "DRAFT") !==
        statusFilter
    ) {
      return false;
    }
    return true;
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-text-muted hover:text-evergreen"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to app</span>
        </Link>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-evergreen">
              Your Journeys
            </h1>
            <p className="mt-1 text-sm text-text-muted">
              Access your saved trip briefs, route calculations, and place
              investigations.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/dashboard"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-[10px] border border-border bg-surface-card px-4 text-xs font-medium text-evergreen hover:bg-surface"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import draft</span>
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-evergreen px-4 text-xs font-semibold text-on-evergreen hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ New Trip</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-[16px] border border-border-card bg-surface-card p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search saved journeys, corridors, or destinations..."
              className="h-10 w-full rounded-[10px] border border-border bg-bg pl-9 pr-3 text-xs text-evergreen placeholder:text-text-muted focus:border-evergreen focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="h-10 w-full rounded-[10px] border border-border bg-bg px-3 text-xs font-medium text-evergreen"
            >
              <option value="all">All Statuses</option>
              <option value="WAITING_USER">Needs Decision</option>
              <option value="RUNNING">In Progress</option>
              <option value="SUCCEEDED">Ready for Review</option>
              <option value="DRAFT">Draft</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <div className="flex h-10 items-center justify-between rounded-[10px] border border-border bg-bg px-3 text-xs font-medium text-evergreen">
              <span>Sort: Last Updated (Newest first)</span>
              <ArrowUpDown className="h-3.5 w-3.5 text-text-muted" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
          <span className="font-mono text-[11px] uppercase text-text-muted">
            TYPE:
          </span>
          {(
            [
              ["all", `All Types (${trips.length})`],
              [
                "trips",
                `Trip Itineraries (${trips.filter((t) => t.has_published_itinerary).length})`,
              ],
              ["routes", `Routes (${trips.filter((t) => t.route_id).length})`],
              [
                "drafts",
                `Drafts (${trips.filter((t) => !t.has_published_itinerary).length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTypeFilter(key)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                typeFilter === key
                  ? "bg-evergreen text-on-evergreen"
                  : "border border-border bg-surface text-evergreen hover:bg-surface-soft"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-[16px] border border-border-card bg-surface-card"
            />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-[16px] border border-error/30 bg-error/10 p-5 text-sm text-error"
        >
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[16px] border border-border-card bg-surface-card p-12 text-center space-y-3">
          <FolderOpen className="mx-auto h-8 w-8 text-text-muted" />
          <p className="text-sm font-medium text-evergreen">
            No saved journeys match your filters
          </p>
          <p className="text-xs text-text-muted">
            Create a new trip brief to start planning a corridor.
          </p>
          <Link
            href="/dashboard"
            className="inline-flex min-h-[44px] items-center rounded-[10px] bg-tomato px-5 text-xs font-semibold text-on-tomato"
          >
            + New Trip
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((t) => {
            const href = t.has_published_itinerary
              ? `/trips/${t.id}`
              : t.resumable_job_id
                ? `/dashboard?tripId=${t.id}&jobId=${t.resumable_job_id}`
                : `/dashboard?tripId=${t.id}`;

            const status =
              t.resumable_job_status ??
              t.latest_job_status ??
              (t.has_published_itinerary ? "Ready for Review" : "Draft");

            const actionLabel = t.has_published_itinerary
              ? "Open"
              : t.resumable_job_status === "WAITING_USER"
                ? "Resolve"
                : t.resumable_job_id
                  ? "Resume"
                  : "Open";

            return (
              <article
                key={t.id}
                className="flex flex-col justify-between gap-4 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs sm:flex-row sm:items-center"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-border bg-surface px-2 py-0.5 font-medium text-evergreen">
                      Trip Planner
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium",
                        status === "WAITING_USER"
                          ? "bg-amber-wash text-amber-notice"
                          : "bg-success/10 text-success"
                      )}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      {status}
                    </span>
                    <span className="font-mono text-[11px] text-text-muted">
                      · v{t.version}
                    </span>
                  </div>

                  <h2 className="text-lg font-semibold text-evergreen">
                    {t.display_label ??
                      (t.brief
                        ? `${t.brief.origin} to ${t.brief.destination}`
                        : `Trip ${t.id.slice(0, 8)}`)}
                  </h2>

                  <p className="font-mono text-xs text-text-muted">
                    {t.brief?.travelers ?? 2} Travelers ·{" "}
                    {t.brief?.budget_inr != null
                      ? `₹${Number(t.brief.budget_inr).toLocaleString()} est.`
                      : "Budget open"}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    href={href}
                    className={cn(
                      "inline-flex min-h-[40px] items-center rounded-[10px] px-4 text-xs font-semibold transition-colors",
                      actionLabel === "Resolve"
                        ? "border border-border bg-surface-card text-evergreen hover:bg-surface"
                        : "bg-evergreen text-on-evergreen hover:opacity-90"
                    )}
                  >
                    {actionLabel}
                  </Link>
                  <Link
                    href={href}
                    aria-label="More options"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-card text-text-muted hover:text-evergreen"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
