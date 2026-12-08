"use client";

import React, { useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  Info,
  MapPin,
  Mountain,
  Navigation,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import {
  CORRIDOR_PRESETS,
  PREFERENCE_CHIPS,
  SAFETY_CONSTRAINT_CHIPS,
  TRANSPORT_MODE_OPTIONS,
  type CorridorPreset,
  type DestinationItem,
  type TransportMode,
} from "./corridor-presets";

export interface BriefValidationErrors {
  origin?: string;
  originCoords?: string;
  dates?: string;
  budget?: string;
  destinations?: Record<string, string>;
}

interface TripBriefEditorProps {
  selectedPresetId: string;
  onSelectPreset: (preset: CorridorPreset | null) => void;
  origin: string;
  onOriginChange: (value: string) => void;
  originLat: number;
  onOriginLatChange: (value: number) => void;
  originLng: number;
  onOriginLngChange: (value: number) => void;
  destinations: DestinationItem[];
  onAddDestination: () => void;
  onRemoveDestination: (id: string) => void;
  onUpdateDestination: (
    id: string,
    field: keyof DestinationItem,
    value: DestinationItem[keyof DestinationItem],
  ) => void;
  startDate: string;
  onStartDateChange: (value: string) => void;
  endDate: string;
  onEndDateChange: (value: string) => void;
  adults: number;
  onAdultsChange: (value: number) => void;
  rooms: number;
  onRoomsChange: (value: number) => void;
  targetBudgetInr: string;
  onTargetBudgetInrChange: (value: string) => void;
  preferredModes: TransportMode[];
  onTogglePreferredMode: (mode: TransportMode) => void;
  travelerPreferences: string[];
  onTogglePreference: (pref: string) => void;
  hardConstraintsText: string;
  onHardConstraintsTextChange: (value: string) => void;
  validationErrors: BriefValidationErrors;
}

function computeDateBadge(startDate: string, endDate: string): string {
  if (!startDate && !endDate) return "Dates omitted";
  if (!startDate || !endDate) return "Partial dates";
  const start = Date.parse(startDate);
  const end = Date.parse(endDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "Invalid range";
  const nights = Math.round((end - start) / (1000 * 60 * 60 * 24));
  return `${nights} ${nights === 1 ? "night" : "nights"} / ${nights + 1} days`;
}

export function TripBriefEditor({
  selectedPresetId,
  onSelectPreset,
  origin,
  onOriginChange,
  originLat,
  onOriginLatChange,
  originLng,
  onOriginLngChange,
  destinations,
  onAddDestination,
  onRemoveDestination,
  onUpdateDestination,
  startDate,
  onStartDateChange,
  endDate,
  onEndDateChange,
  adults,
  onAdultsChange,
  rooms,
  onRoomsChange,
  targetBudgetInr,
  onTargetBudgetInrChange,
  preferredModes,
  onTogglePreferredMode,
  travelerPreferences,
  onTogglePreference,
  hardConstraintsText,
  onHardConstraintsTextChange,
  validationErrors,
}: TripBriefEditorProps) {
  const [showCoordEditor, setShowCoordEditor] = useState(false);
  const [safetyExpanded, setSafetyExpanded] = useState(false);

  const activePreset = CORRIDOR_PRESETS.find((p) => p.id === selectedPresetId) ?? null;
  const primaryDest = destinations[0];
  const corridorLabel = destinations.map((d) => d.name).filter(Boolean).join(" via ");

  const parsedHardConstraints = hardConstraintsText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const toggleSafetyConstraintChip = (chip: string) => {
    const exists = parsedHardConstraints.some((c) => c.toLowerCase() === chip.toLowerCase());
    const next = exists
      ? parsedHardConstraints.filter((c) => c.toLowerCase() !== chip.toLowerCase())
      : [...parsedHardConstraints, chip];
    onHardConstraintsTextChange(next.join(", "));
  };

  return (
    <div className="space-y-6">
      {/* 3.1 Destination & Route Corridor Card */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <Navigation className="h-4 w-4" />
            </div>
            <h2 className="font-semibold text-base text-[var(--text-primary)]">
              Destination &amp; Route Corridor
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[var(--text-muted)]">
            {destinations.length} {destinations.length === 1 ? "leg" : "legs"} detected
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Origin */}
          <div className="space-y-1.5">
            <label
              htmlFor="origin-hub-input"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Origin Station / Terminal
            </label>
            <div className="flex items-center min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3.5 py-2 border border-[var(--border-default)] focus-within:border-[var(--text-primary)] focus-within:bg-[var(--bg-surface)] transition-all">
              <MapPin className="h-4 w-4 text-[var(--text-muted)] mr-2 shrink-0" />
              <input
                id="origin-hub-input"
                type="text"
                aria-label="Origin Hub"
                value={origin}
                onChange={(e) => onOriginChange(e.target.value)}
                className="bg-transparent text-sm text-[var(--text-primary)] w-full focus:outline-none font-medium"
              />
              <span className="font-mono text-[10px] text-[var(--text-muted)] bg-[var(--bg-surface)] px-1.5 py-0.5 rounded border border-[var(--border-default)] shrink-0 ml-2">
                HUB
              </span>
            </div>
            {validationErrors.origin && (
              <p className="text-xs text-[var(--status-error)]">{validationErrors.origin}</p>
            )}
          </div>

          {/* Target Destination Corridor */}
          <div className="space-y-1.5">
            <label
              htmlFor="target-corridor-input"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Target Destination Corridor
            </label>
            <div className="flex items-center min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3.5 py-2 border border-[var(--border-default)] focus-within:border-[var(--text-primary)] focus-within:bg-[var(--bg-surface)] transition-all">
              <Mountain className="h-4 w-4 text-[var(--accent-sage)] mr-2 shrink-0" />
              <input
                id="target-corridor-input"
                type="text"
                value={primaryDest ? primaryDest.name : ""}
                onChange={(e) => {
                  if (primaryDest) {
                    onUpdateDestination(primaryDest.id, "name", e.target.value);
                  }
                }}
                aria-label="Primary destination"
                className="bg-transparent text-sm text-[var(--text-primary)] w-full focus:outline-none font-medium"
                placeholder={corridorLabel || "Destination"}
              />
              <span className="font-mono text-[10px] text-[var(--text-primary)] bg-[var(--bg-surface-hover)] px-1.5 py-0.5 rounded shrink-0 ml-2">
                {activePreset ? "PRESET" : "CUSTOM"}
              </span>
            </div>
          </div>
        </div>

        {/* Add Waypoint + Corridor Preset / Coordinate Toggle */}
        <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                onAddDestination();
                setShowCoordEditor(true);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--cta-primary)] transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>+ Add stop/waypoint</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCoordEditor((v) => !v)}
              className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-2 cursor-pointer"
            >
              {showCoordEditor ? "Hide coordinates" : "Coordinates & stops"}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="corridor-preset-select" className="text-xs text-[var(--text-muted)]">
              Corridor:
            </label>
            <select
              id="corridor-preset-select"
              value={selectedPresetId}
              onChange={(e) => {
                const found = CORRIDOR_PRESETS.find((p) => p.id === e.target.value) ?? null;
                onSelectPreset(found);
              }}
              className="bg-[var(--bg-surface-subtle)] rounded-lg px-2.5 py-1 border border-[var(--border-default)] text-xs text-[var(--text-primary)] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            >
              {CORRIDOR_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">Custom coordinates</option>
            </select>
          </div>
        </div>

        {/* Expandable Stop & Explicit Coordinate Editor */}
        {(showCoordEditor || validationErrors.originCoords || validationErrors.destinations) && (
          <div className="pt-3 border-t border-[var(--border-card)] space-y-3">
            <p className="text-[11px] text-[var(--text-muted)]">
              No geocoder is mounted; preset coordinates are prefilled or edit explicit latitude/longitude below.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="origin-lat-input" className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Origin Lat
                </label>
                <input
                  id="origin-lat-input"
                  type="number"
                  step="0.0001"
                  value={Number.isFinite(originLat) ? originLat : ""}
                  onChange={(e) =>
                    onOriginLatChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
                  }
                  className="w-full bg-[var(--bg-surface-subtle)] rounded-lg px-3 py-1.5 border border-[var(--border-default)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="origin-lng-input" className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Origin Lng
                </label>
                <input
                  id="origin-lng-input"
                  type="number"
                  step="0.0001"
                  value={Number.isFinite(originLng) ? originLng : ""}
                  onChange={(e) =>
                    onOriginLngChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
                  }
                  className="w-full bg-[var(--bg-surface-subtle)] rounded-lg px-3 py-1.5 border border-[var(--border-default)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                />
              </div>
            </div>
            {validationErrors.originCoords && (
              <p className="text-xs text-[var(--status-error)]">{validationErrors.originCoords}</p>
            )}

            <div className="space-y-2">
              {destinations.map((dest, idx) => {
                const destError = validationErrors.destinations?.[dest.id];
                return (
                  <div
                    key={dest.id}
                    className="p-3 rounded-[10px] bg-[var(--bg-surface-subtle)]/70 border border-[var(--border-default)] space-y-1.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        aria-label={`Destination ${idx + 1} name`}
                        value={dest.name}
                        onChange={(e) => onUpdateDestination(dest.id, "name", e.target.value)}
                        className="sm:col-span-5 bg-[var(--bg-surface)] rounded-lg px-2.5 py-1.5 border border-[var(--border-default)] text-xs font-medium text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        step="0.0001"
                        aria-label={`Destination ${idx + 1} latitude`}
                        value={Number.isFinite(dest.lat) ? dest.lat : ""}
                        onChange={(e) =>
                          onUpdateDestination(
                            dest.id,
                            "lat",
                            e.target.value === "" ? Number.NaN : Number(e.target.value),
                          )
                        }
                        className="sm:col-span-2 bg-[var(--bg-surface)] rounded-lg px-2 py-1.5 border border-[var(--border-default)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        step="0.0001"
                        aria-label={`Destination ${idx + 1} longitude`}
                        value={Number.isFinite(dest.lng) ? dest.lng : ""}
                        onChange={(e) =>
                          onUpdateDestination(
                            dest.id,
                            "lng",
                            e.target.value === "" ? Number.NaN : Number(e.target.value),
                          )
                        }
                        className="sm:col-span-2 bg-[var(--bg-surface)] rounded-lg px-2 py-1.5 border border-[var(--border-default)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                      />
                      <div className="sm:col-span-3 flex items-center justify-between gap-1 text-xs">
                        <input
                          type="number"
                          min={1}
                          max={30}
                          step={1}
                          aria-label={`Destination ${idx + 1} stay nights`}
                          value={Number.isFinite(dest.stayDays) ? dest.stayDays : ""}
                          onChange={(e) =>
                            onUpdateDestination(
                              dest.id,
                              "stayDays",
                              e.target.value === "" ? Number.NaN : Number(e.target.value),
                            )
                          }
                          className="w-12 bg-[var(--bg-surface)] rounded-lg px-1.5 py-1.5 border border-[var(--border-default)] text-center font-mono text-[var(--text-primary)]"
                        />
                        <span className="text-[var(--text-muted)]">nights</span>
                        {destinations.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onRemoveDestination(dest.id)}
                            aria-label={`Remove ${dest.name}`}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--status-error)] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {destError && <p className="text-xs text-[var(--status-error)]">{destError}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 3.2 Dates & Flexibility Card */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <Calendar className="h-4 w-4" />
            </div>
            <h2 className="font-semibold text-base text-[var(--text-primary)]">
              Dates &amp; Flexibility
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] px-2.5 py-0.5 rounded-full font-medium">
            {computeDateBadge(startDate, endDate)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="departure-date-input"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Departure Date
            </label>
            <input
              id="departure-date-input"
              type="date"
              aria-label="Departure date"
              value={startDate}
              onChange={(e) => onStartDateChange(e.target.value)}
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-primary)] font-medium focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="return-date-input"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Return Date
            </label>
            <input
              id="return-date-input"
              type="date"
              aria-label="Return date"
              value={endDate}
              onChange={(e) => onEndDateChange(e.target.value)}
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-primary)] font-medium focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="flexibility-select"
              className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider"
            >
              Flexibility
            </label>
            <select
              id="flexibility-select"
              disabled
              title="Date flexibility is not yet supported by the backend TripBrief schema"
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-muted)] opacity-60 cursor-not-allowed"
            >
              <option>Backend support pending</option>
            </select>
          </div>
        </div>

        {validationErrors.dates && (
          <p className="text-xs text-[var(--status-error)]">{validationErrors.dates}</p>
        )}
      </section>

      {/* 3.3 Travelers & Stay Style Card */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <Users className="h-4 w-4" />
            </div>
            <h2 className="font-semibold text-base text-[var(--text-primary)]">
              Travelers &amp; Stay Style
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="travelers-select"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Travelers
            </label>
            <select
              id="travelers-select"
              aria-label="Travelers"
              value={adults}
              onChange={(e) => onAdultsChange(Number(e.target.value))}
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-primary)] font-medium focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            >
              <option value={1}>1 Adult (Solo)</option>
              <option value={2}>2 Adults (Couple/Pair)</option>
              <option value={3}>3 Adults</option>
              <option value={4}>4 Adults (Small group)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="rooms-select"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Room Allocation
            </label>
            <select
              id="rooms-select"
              aria-label="Rooms"
              value={rooms}
              onChange={(e) => onRoomsChange(Number(e.target.value))}
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-primary)] font-medium focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            >
              <option value={1}>1 Room · Twin / King</option>
              <option value={2}>2 Rooms</option>
              <option value={3}>3 Rooms</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="stay-category-select"
              className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider"
            >
              Stay Category
            </label>
            <select
              id="stay-category-select"
              disabled
              title="Stay category is not yet supported by the backend TripBrief schema"
              className="w-full min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3 py-2 border border-[var(--border-default)] text-xs sm:text-sm text-[var(--text-muted)] opacity-60 cursor-not-allowed"
            >
              <option>Backend support pending</option>
            </select>
          </div>
        </div>
      </section>

      {/* 3.4 Budget & Transit Modality Card */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <Wallet className="h-4 w-4" />
            </div>
            <h2 className="font-semibold text-base text-[var(--text-primary)]">
              Budget &amp; Transit Modality
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label
              htmlFor="target-budget-input"
              className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider"
            >
              Target Budget (INR, optional)
            </label>
            <div className="flex items-center min-h-[44px] bg-[var(--bg-surface-subtle)]/70 rounded-[10px] px-3.5 py-2 border border-[var(--border-default)] focus-within:bg-[var(--bg-surface)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
              <span className="font-mono text-sm text-[var(--text-muted)] mr-2">₹</span>
              <input
                id="target-budget-input"
                type="number"
                min={1}
                step="500"
                placeholder="e.g. 45000"
                value={targetBudgetInr}
                onChange={(e) => onTargetBudgetInrChange(e.target.value)}
                className="bg-transparent w-full text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none"
              />
            </div>
            {validationErrors.budget ? (
              <p className="text-xs text-[var(--status-error)]">{validationErrors.budget}</p>
            ) : (
              <p className="text-[11px] text-[var(--text-muted)]">
                Includes permits, transport allowance, and stays without markup.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider">
              Preferred Travel Modes
            </span>
            <div className="space-y-2 text-xs">
              {TRANSPORT_MODE_OPTIONS.slice(0, 4).map((opt) => {
                const checked = preferredModes.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex items-center gap-2.5 p-2 rounded-[10px] bg-[var(--bg-surface-subtle)]/50 border border-[var(--border-default)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onTogglePreferredMode(opt.value)}
                      className="rounded border-[var(--border-default)] text-[#102D25] focus:ring-[var(--focus-ring)]"
                    />
                    <span className="font-medium text-[var(--text-primary)]">{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3.5 Preferences & Field Interests */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-card)]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <Sparkles className="h-4 w-4" />
            </div>
            <h2 className="font-semibold text-base text-[var(--text-primary)]">
              Preferences &amp; Field Interests
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[var(--text-muted)]">Tap to toggle</span>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {PREFERENCE_CHIPS.map((chip) => {
            const active = travelerPreferences.includes(chip);
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={active}
                onClick={() => onTogglePreference(chip)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  active
                    ? "bg-[#102D25] text-white"
                    : "bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--bg-surface-hover)]"
                }`}
              >
                <span>{chip}</span>
                {active ? <Check className="h-3 w-3 opacity-80" /> : <Plus className="h-3 w-3 opacity-50" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Advanced Constraints & Route Safety */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-card)] shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setSafetyExpanded((v) => !v)}
          aria-expanded={safetyExpanded}
          className="w-full flex items-center justify-between p-5 sm:p-6 text-left hover:bg-[var(--bg-surface-subtle)]/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-semibold text-sm sm:text-base text-[var(--text-primary)]">
                Advanced constraints &amp; route safety
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                ({parsedHardConstraints.length} configured, click to view/edit)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-[var(--text-muted)] hidden sm:inline">
              {safetyExpanded ? "Collapse" : "Expand"}
            </span>
            <ChevronDown
              className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${
                safetyExpanded ? "rotate-180" : ""
              }`}
            />
          </div>
        </button>

        <div className="px-6 pb-5 pt-2 border-t border-[var(--border-card)] space-y-3 text-xs">
          <div>
            <label
              htmlFor="hard-constraints-input"
              className="block text-[11px] font-semibold text-[var(--text-primary)] uppercase tracking-wider mb-1.5"
            >
              Hard Constraints
            </label>
            <input
              id="hard-constraints-input"
              type="text"
              aria-label="Hard Constraints"
              placeholder="e.g. must have halal dining, no lodging"
              value={hardConstraintsText}
              onChange={(e) => onHardConstraintsTextChange(e.target.value)}
              className="w-full min-h-[40px] bg-[var(--bg-surface-subtle)]/70 px-3 py-2 rounded-[10px] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
            />
          </div>

          {safetyExpanded && (
            <div className="space-y-2.5 pt-2">
              {SAFETY_CONSTRAINT_CHIPS.map((chip) => {
                const active = parsedHardConstraints.some(
                  (c) => c.toLowerCase() === chip.toLowerCase(),
                );
                return (
                  <div
                    key={chip}
                    className="p-3.5 rounded-[10px] bg-[var(--bg-surface-subtle)]/60 border border-[var(--border-default)] flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                      <Sun className="h-4 w-4 text-[var(--status-warning)]" />
                      <span className="capitalize">{chip}</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleSafetyConstraintChip(chip)}
                      aria-label={chip}
                      className="h-4 w-4 rounded border-[var(--border-default)] text-[#102D25] focus:ring-[var(--focus-ring)] cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 5. Practical Validation Notice (Calm Amber Style) */}
      <section className="bg-[var(--status-warning-bg)] border border-[var(--status-warning-border)] rounded-2xl p-4 sm:p-5 flex items-start gap-3.5">
        <div className="w-7 h-7 rounded-full bg-[var(--status-warning-border)]/50 flex items-center justify-center shrink-0 text-[var(--status-warning)] mt-0.5">
          <Info className="h-4 w-4" />
        </div>
        <div className="space-y-1 text-xs">
          <h4 className="font-semibold text-[var(--text-primary)]">Daylight Notice</h4>
          <p className="text-[var(--text-secondary)] leading-relaxed">
            Hill and ghat sectors are staged for clear daylight windows when you include{" "}
            <span className="font-mono font-semibold">daylight driving only</span> in your hard constraints.
          </p>
        </div>
      </section>
    </div>
  );
}
