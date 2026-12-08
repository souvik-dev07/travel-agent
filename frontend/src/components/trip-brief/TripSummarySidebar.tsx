"use client";

import React from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Lock,
  RefreshCw,
} from "lucide-react";
import type { DestinationItem, TransportMode } from "./corridor-presets";
import { TRANSPORT_MODE_OPTIONS } from "./corridor-presets";

interface TripSummarySidebarProps {
  origin: string;
  destinations: DestinationItem[];
  startDate: string;
  endDate: string;
  adults: number;
  rooms: number;
  preferredModes: TransportMode[];
  travelerPreferences: string[];
  hardConstraintsText: string;
  targetBudgetInr: string;
  savedTripId: string | null;
  tripVersion: number;
  briefDirty: boolean;
  pendingIdempotencyKey: string | null;
  activeJobId: string | null;
  jobStatus?: string | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  isSubmitting: boolean;
  hasValidationError: boolean;
  onStartPlanning: () => void;
  onSaveDraft: () => void;
}

function computeNightCount(startDate: string, endDate: string): number | null {
  if (!startDate || !endDate) return null;
  const start = Date.parse(startDate);
  const end = Date.parse(endDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

export function TripSummarySidebar({
  origin,
  destinations,
  startDate,
  endDate,
  adults,
  rooms,
  preferredModes,
  travelerPreferences,
  hardConstraintsText,
  targetBudgetInr,
  savedTripId,
  tripVersion,
  briefDirty,
  pendingIdempotencyKey,
  activeJobId,
  jobStatus,
  isAuthenticated,
  authLoading,
  isSubmitting,
  hasValidationError,
  onStartPlanning,
  onSaveDraft,
}: TripSummarySidebarProps) {
  const nights = computeNightCount(startDate, endDate);
  const corridorNames = [origin.trim() || "Origin", ...destinations.map((d) => d.name.trim() || "Stop")];
  const modeLabels = preferredModes
    .map((m) => TRANSPORT_MODE_OPTIONS.find((opt) => opt.value === m)?.label ?? m)
    .join(", ");

  const parsedConstraints = hardConstraintsText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const focusSummary = [
    ...travelerPreferences.slice(0, 2),
    ...parsedConstraints.slice(0, 2),
  ].join(", ");

  const statusPill = !isAuthenticated
    ? { label: "Sign in required", dotClass: "bg-[var(--status-warning)]" }
    : activeJobId
      ? { label: jobStatus || "Job active", dotClass: "bg-[var(--status-success)]" }
      : savedTripId && !briefDirty
        ? { label: `Draft v${tripVersion} saved`, dotClass: "bg-[var(--status-success)]" }
        : { label: "Ready to verify", dotClass: "bg-[var(--accent-sage)]" };

  return (
    <div className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] shadow-sm p-6 space-y-5">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-card)]">
        <div>
          <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
            Overview
          </span>
          <h2 className="font-bold text-lg text-[var(--text-primary)]">Trip summary</h2>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] font-mono text-[11px] font-medium border border-[var(--border-default)]">
          <span className={`w-1.5 h-1.5 rounded-full ${statusPill.dotClass}`} />
          {statusPill.label}
        </span>
      </div>

      <dl className="space-y-3 text-xs">
        <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--bg-surface-subtle)]">
          <dt className="text-[var(--text-muted)] shrink-0">Corridor</dt>
          <dd className="text-right font-medium text-[var(--text-primary)]">
            {corridorNames.join(" → ")}
          </dd>
        </div>

        <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--bg-surface-subtle)]">
          <dt className="text-[var(--text-muted)] shrink-0">Window</dt>
          <dd className="text-right">
            {startDate && endDate ? (
              <>
                <span className="font-medium text-[var(--text-primary)] block font-mono tabular-nums">
                  {startDate} → {endDate}
                </span>
                {nights !== null && (
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    ({nights + 1} days / {nights} nights)
                  </span>
                )}
              </>
            ) : (
              <span className="text-[var(--text-muted)]">Dates omitted (planner will ask)</span>
            )}
          </dd>
        </div>

        <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--bg-surface-subtle)]">
          <dt className="text-[var(--text-muted)] shrink-0">Party</dt>
          <dd className="font-medium text-[var(--text-primary)]">
            {adults} {adults === 1 ? "Traveler" : "Travelers"} · {rooms}{" "}
            {rooms === 1 ? "Room" : "Rooms"}
          </dd>
        </div>

        <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--bg-surface-subtle)]">
          <dt className="text-[var(--text-muted)] shrink-0">Focus</dt>
          <dd className="font-medium text-[var(--text-primary)] text-right max-w-[180px]">
            {focusSummary || modeLabels || "Standard corridor verification"}
          </dd>
        </div>

        <div className="flex items-start justify-between gap-3 py-1.5">
          <dt className="text-[var(--text-muted)] shrink-0">Estimated budget</dt>
          <dd className="text-right">
            <span className="font-semibold text-[var(--text-primary)] font-mono tabular-nums block">
              {targetBudgetInr.trim()
                ? `₹${Number(targetBudgetInr).toLocaleString("en-IN")}`
                : "Calculated on plan"}
            </span>
            <span className="block text-[10px] text-[var(--text-muted)]">
              All-inclusive stay &amp; transit
            </span>
          </dd>
        </div>
      </dl>

      <div className="p-3.5 bg-[var(--bg-surface-subtle)]/60 rounded-[10px] border border-[var(--border-default)] space-y-2 text-xs">
        <span className="font-semibold text-[var(--text-primary)] block text-[11px] uppercase tracking-wider">
          Automated validation ready:
        </span>
        <ul className="space-y-1.5 text-[var(--text-muted)] text-[11px]">
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-sage)] shrink-0" />
            <span>Versioned draft persisted to account</span>
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-sage)] shrink-0" />
            <span>Daylight sunset windows for hill sectors</span>
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent-sage)] shrink-0" />
            <span>Mountain road viability &amp; route solver</span>
          </li>
        </ul>
      </div>

      {hasValidationError && (
        <div
          role="alert"
          className="p-3 rounded-[10px] bg-[var(--status-error-bg)] border border-[var(--status-error-border)] text-[var(--status-error)] text-xs flex items-start gap-2"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Fix the highlighted brief fields before saving or starting planning.</span>
        </div>
      )}

      <div className="pt-2 space-y-2.5">
        <button
          type="button"
          onClick={onStartPlanning}
          disabled={isSubmitting || authLoading || !isAuthenticated || hasValidationError}
          aria-label={savedTripId && pendingIdempotencyKey ? "Retry Plan Start" : "Start Durable Plan"}
          data-testid="start-planning-button"
          className="w-full h-12 bg-[var(--cta-primary)] hover:bg-[var(--cta-primary-hover)] text-white font-semibold text-sm rounded-[10px] flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2"
        >
          {isSubmitting ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>Starting planning...</span>
            </>
          ) : savedTripId && pendingIdempotencyKey ? (
            <>
              <RefreshCw className="h-4 w-4" />
              <span>Retry Plan Start</span>
            </>
          ) : !isAuthenticated ? (
            <>
              <Lock className="h-4 w-4" />
              <span>Sign in to start planning</span>
            </>
          ) : (
            <>
              <span>Start planning</span>
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onSaveDraft}
          disabled={isSubmitting || authLoading || !isAuthenticated || hasValidationError}
          data-testid="save-draft-button"
          className="w-full h-10 bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-default)] font-medium text-xs rounded-[10px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          {savedTripId ? (briefDirty ? "Update draft" : "Draft saved") : "Save draft"}
        </button>

        <p className="text-center text-[11px] text-[var(--text-muted)] pt-1 leading-normal">
          You can review and edit every leg before anything is finalized.
        </p>
      </div>
    </div>
  );
}
