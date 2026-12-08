"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

const CORRIDORS = [
  {
    id: "western-ghats",
    label: "Western Ghats",
    startName: "Mangalore Coastal Terminus",
    startMeta: "Elev. 12m · Departure 07:00 AM",
    midName: "Sampaje Ghat Ascent",
    midMeta: "14 hairpin bends · Daytime speed ~28 km/h",
    endName: "Madikeri Ridge Summit",
    endMeta: "Elev. 1,170m · Dusk buffer safe",
    totalCorridor: "138 km · 3h 45m",
    elevationGain: "+1,158m gradual",
    daylightWindow: "06:15 AM – 05:45 PM",
    roadViability: "Clear · No monsoon closures",
  },
  {
    id: "nilgiri-ridge",
    label: "Nilgiri Ridge",
    startName: "Mettupalayam Foothills",
    startMeta: "Elev. 320m · Departure 06:45 AM",
    midName: "Coonoor 14-Hairpin Climb",
    midMeta: "14 hairpin bends · Daytime speed ~24 km/h",
    endName: "Udhagamandalam Ridge",
    endMeta: "Elev. 2,240m · Dusk buffer safe",
    totalCorridor: "52 km · 2h 15m",
    elevationGain: "+1,920m steep climb",
    daylightWindow: "06:20 AM – 05:50 PM",
    roadViability: "Clear · Kalhatti ghat restricted",
  },
  {
    id: "darjeeling-passage",
    label: "Darjeeling Passage",
    startName: "Siliguri / NJP Junction",
    startMeta: "Elev. 114m · Departure 08:00 AM",
    midName: "Kurseong Tea Saddle",
    midMeta: "NH-110 Hill Cart · Daytime speed ~25 km/h",
    endName: "Darjeeling Observatory Ridge",
    endMeta: "Elev. 2,042m · Dusk curfew 16:48 IST",
    totalCorridor: "78 km · 3h 20m",
    elevationGain: "+1,928m net lift",
    daylightWindow: "05:50 AM – 04:48 PM",
    roadViability: "Clear · Pankhabari bypass closed",
  },
];

export function CorridorStoryboard() {
  const [activeId, setActiveId] = useState(CORRIDORS[0].id);
  const active = CORRIDORS.find((c) => c.id === activeId) ?? CORRIDORS[0];

  return (
    <div className="rounded-[16px] border border-border bg-sage p-3 shadow-md sm:p-5 md:p-6">
      <div className="overflow-hidden rounded-xl border border-border-card bg-surface-card">
        <div className="flex flex-col justify-between gap-3 border-b border-border-card bg-surface/60 p-4 sm:flex-row sm:items-center sm:p-5">
          <div>
            <span className="inline-flex items-center gap-2 font-mono text-xs font-medium uppercase tracking-wider text-evergreen">
              <span className="h-2 w-2 animate-pulse rounded-full bg-tomato" />
              Interactive Route Corridor Storyboard
            </span>
            <p className="mt-0.5 text-xs text-text-muted">
              Select destination to preview terrain &amp; open in app
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-border bg-bg p-1 text-xs font-medium"
              role="tablist"
              aria-label="Corridor preview"
            >
              {CORRIDORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={c.id === active.id}
                  onClick={() => setActiveId(c.id)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs transition-colors",
                    c.id === active.id
                      ? "bg-evergreen font-medium text-on-evergreen shadow-xs"
                      : "text-text-muted hover:text-evergreen"
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-evergreen px-3 py-1.5 text-xs font-semibold text-on-evergreen hover:opacity-90 transition-opacity"
            >
              <span>Open in app</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div className="relative bg-gradient-to-b from-surface/40 via-surface-card to-bg/60 p-6 sm:p-8">
          <div className="relative flex h-64 w-full items-center justify-center sm:h-80">
            <svg
              className="h-full w-full"
              fill="none"
              preserveAspectRatio="none"
              viewBox="0 0 1000 320"
              aria-hidden="true"
            >
              <defs>
                <linearGradient
                  id="corridorElevation"
                  x1="0%"
                  x2="0%"
                  y1="0%"
                  y2="100%"
                >
                  <stop offset="0%" stopColor="#9CAF88" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#EEF1EA" stopOpacity="0.05" />
                </linearGradient>
                <linearGradient
                  id="routeCurve"
                  x1="0%"
                  x2="100%"
                  y1="0%"
                  y2="0%"
                >
                  <stop offset="0%" stopColor="#E8412C" />
                  <stop offset="50%" stopColor="#102D25" />
                  <stop offset="100%" stopColor="#9CAF88" />
                </linearGradient>
              </defs>
              <path
                d="M0,90 Q250,60 500,90 T1000,70"
                stroke="#DCE3D5"
                strokeDasharray="3 3"
                strokeWidth="1.2"
              />
              <path
                d="M0,150 Q280,120 540,160 T1000,130"
                stroke="#DCE3D5"
                strokeDasharray="3 3"
                strokeWidth="1.2"
              />
              <path
                d="M0,220 Q220,190 520,230 T1000,200"
                stroke="#DCE3D5"
                strokeDasharray="3 3"
                strokeWidth="1.2"
              />
              <path
                d="M 50,270 L 50,220 C 180,220 240,170 380,160 C 500,150 560,90 700,80 C 820,70 900,110 950,110 L 950,270 Z"
                fill="url(#corridorElevation)"
              />
              <path
                d="M 50,220 C 180,220 240,170 380,160 C 500,150 560,90 700,80 C 820,70 900,110 950,110"
                stroke="#9CAF88"
                strokeLinecap="round"
                strokeWidth="2.5"
              />
              <path
                d="M 70,230 C 200,210 260,140 400,145 C 520,150 580,75 720,70 C 830,65 890,95 930,95"
                stroke="url(#routeCurve)"
                strokeLinecap="round"
                strokeWidth="4"
              />
              <g transform="translate(70, 230)">
                <circle
                  cx="0"
                  cy="0"
                  fill="#FFFFFF"
                  r="10"
                  stroke="#E8412C"
                  strokeWidth="3"
                />
                <circle cx="0" cy="0" fill="#E8412C" r="3.5" />
              </g>
              <g transform="translate(400, 145)">
                <circle
                  cx="0"
                  cy="0"
                  fill="#FFFFFF"
                  r="9"
                  stroke="#102D25"
                  strokeWidth="2.5"
                />
                <circle cx="0" cy="0" fill="#102D25" r="3" />
              </g>
              <g transform="translate(720, 70)">
                <circle
                  cx="0"
                  cy="0"
                  fill="#FFFFFF"
                  r="9"
                  stroke="#102D25"
                  strokeWidth="2.5"
                />
                <circle cx="0" cy="0" fill="#102D25" r="3" />
              </g>
              <g transform="translate(930, 95)">
                <circle
                  cx="0"
                  cy="0"
                  fill="#FFFFFF"
                  r="8"
                  stroke="#9CAF88"
                  strokeWidth="2.5"
                />
                <circle cx="0" cy="0" fill="#9CAF88" r="2.5" />
              </g>
            </svg>

            <div className="absolute bottom-4 left-4 rounded-lg border border-border-card bg-surface-card/95 px-3 py-2 text-xs shadow-sm sm:bottom-6 sm:left-12">
              <div className="font-semibold text-evergreen">
                {active.startName}
              </div>
              <div className="font-mono text-[11px] text-text-muted">
                {active.startMeta}
              </div>
            </div>

            <div className="absolute left-[38%] top-14 hidden rounded-lg border border-border-card bg-surface-card/95 px-3 py-2 text-xs shadow-sm sm:block">
              <div className="font-semibold text-evergreen">
                {active.midName}
              </div>
              <div className="font-mono text-[11px] text-text-muted">
                {active.midMeta}
              </div>
            </div>

            <div className="absolute right-4 top-6 rounded-lg border border-border-card bg-surface-card/95 px-3 py-2 text-right text-xs shadow-sm sm:right-12 sm:top-8">
              <div className="font-semibold text-evergreen">
                {active.endName}
              </div>
              <div className="font-mono text-[11px] font-semibold text-tomato">
                {active.endMeta}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border-card pt-4 text-xs sm:grid-cols-4">
            <div>
              <span className="block text-[11px] text-text-muted">
                Total Corridor
              </span>
              <span className="font-semibold text-evergreen tabular-nums">
                {active.totalCorridor}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-text-muted">
                Elevation Gain
              </span>
              <span className="font-semibold text-evergreen tabular-nums">
                {active.elevationGain}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-text-muted">
                Daylight Window
              </span>
              <span className="font-semibold text-evergreen tabular-nums">
                {active.daylightWindow}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-text-muted">
                Road Viability
              </span>
              <span className="font-semibold text-evergreen">
                {active.roadViability}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
