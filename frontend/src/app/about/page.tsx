import Link from "next/link";
import { Building2, Clock, Compass, Eye, Info } from "lucide-react";

export default function AboutPage() {
  return (
    <div>
      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-12 pt-16">
        <span className="font-mono text-xs font-medium uppercase tracking-wider text-text-muted">
          ABOUT SWENA
        </span>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-evergreen sm:text-5xl">
          Travel intelligence for places where details matter.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-text-muted sm:text-lg">
          SWENA helps travelers plan multi-day journeys, check mountain road
          realities, and identify locations before setting out. Built for the
          Indian subcontinent, where elevation, daylight windows, and seasonal
          routes require practical facts rather than generic advice.
        </p>
      </section>

      {/* Example 01: Plan a trip */}
      <section className="mx-auto max-w-6xl px-6 py-12">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <span className="inline-block rounded-full bg-surface-soft px-3 py-1 font-mono text-[11px] font-medium text-evergreen">
              Example 01 / Itinerary Synthesis
            </span>
            <h2 className="text-3xl font-semibold text-evergreen">
              Plan a trip
            </h2>
            <p className="text-sm leading-relaxed text-text-muted">
              Turn a brief with dates, group pace, and preferences into a
              realistic day-by-day itinerary with daylight driving limits.
            </p>
            <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px] text-text-muted">
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                Daylight-Only Routing
              </span>
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                Pacing Buffers
              </span>
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                Rest Constraints
              </span>
            </div>
          </div>

          <div className="rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs lg:col-span-7">
            <div className="mb-4 flex items-center justify-between border-b border-border-card pb-3 text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-evergreen">
                <span className="h-2 w-2 rounded-full bg-success" />
                Trip Brief: Eastern Himalayan Foothills
              </span>
              <span className="font-mono text-text-muted">
                Kolkata → Darjeeling · 8 Days
              </span>
            </div>
            <div className="mb-4 grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-border-card bg-surface/60 p-2.5">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Group Profile
                </span>
                <span className="font-medium text-evergreen">
                  Family · Relaxed Pace
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-2.5">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Driving Rule
                </span>
                <span className="font-medium text-evergreen">
                  Strict Daylight Driving
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-2.5">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Accommodation
                </span>
                <span className="font-medium text-evergreen">
                  Heritage Tea Estates
                </span>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg border border-border-card p-3">
                <div className="flex items-center gap-3">
                  <span className="rounded bg-evergreen px-2 py-0.5 font-mono text-[10px] text-on-evergreen">
                    DAY 01
                  </span>
                  <div>
                    <p className="font-semibold text-evergreen">
                      Siliguri to Kurseong via Pankhabari
                    </p>
                    <p className="text-[11px] text-text-muted">
                      Ascent through tea gardens · Hill climb section
                    </p>
                  </div>
                </div>
                <span className="rounded bg-success/10 px-2 py-0.5 font-mono text-[10px] text-success">
                  Safe Daylight
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border-card p-3">
                <div className="flex items-center gap-3">
                  <span className="rounded bg-evergreen px-2 py-0.5 font-mono text-[10px] text-on-evergreen">
                    DAY 02
                  </span>
                  <div>
                    <p className="font-semibold text-evergreen">
                      Kurseong to Darjeeling (Chauk Bazaar)
                    </p>
                    <p className="text-[11px] text-text-muted">
                      Passing Ghoom saddle (2,258m) · Light traffic buffer
                    </p>
                  </div>
                </div>
                <span className="rounded bg-success/10 px-2 py-0.5 font-mono text-[10px] text-success">
                  Safe Daylight
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Example 02: Improve a route */}
      <section className="mx-auto max-w-6xl px-6 py-12">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="order-2 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs lg:order-1 lg:col-span-7">
            <div className="mb-4 flex items-center justify-between border-b border-border-card pb-3 text-xs">
              <span className="font-semibold text-evergreen">
                Mountain Route Model
              </span>
              <span className="font-mono text-text-muted">
                NH 110 Corridor · 71.4 km
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center text-xs">
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Speed Cap
                </span>
                <span className="font-mono font-semibold text-evergreen">
                  22–25 km/h
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Dusk Curfew
                </span>
                <span className="font-mono font-semibold text-tomato">
                  16:48 IST
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block font-mono text-[10px] uppercase text-text-muted">
                  Daylight Buffer
                </span>
                <span className="font-mono font-semibold text-success">
                  +60 mins safe
                </span>
              </div>
            </div>
          </div>

          <div className="order-1 space-y-4 lg:order-2 lg:col-span-5">
            <span className="inline-block rounded-full bg-surface-soft px-3 py-1 font-mono text-[11px] font-medium text-evergreen">
              Example 02 / Terrain &amp; Speed Calibrations
            </span>
            <h2 className="text-3xl font-semibold text-evergreen">
              Improve a route
            </h2>
            <p className="text-sm leading-relaxed text-text-muted">
              Sequence waypoints, account for mountain driving speeds, and set
              arrival times ahead of dusk.
            </p>
            <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px] text-text-muted">
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                Hairpin Caps (22–25 km/h)
              </span>
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                Sunset 16:48 IST
              </span>
              <span className="rounded border border-border bg-surface-card px-2.5 py-1">
                +1,928m Net Elevation
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Field Verification */}
      <section className="mx-auto max-w-6xl px-6 py-14">
        <div className="mb-8 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-wider text-text-muted">
            FIELD VERIFICATION
          </span>
          <h2 className="mt-2 text-3xl font-semibold text-evergreen">
            How results are checked
          </h2>
          <p className="mt-2 text-sm text-text-muted">
            Reliability in mountain geography comes from knowing where data
            starts and where assumptions stop.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 space-y-3">
            <Building2 className="h-5 w-5 text-evergreen" />
            <h3 className="text-base font-semibold text-evergreen">
              Direct sources
            </h3>
            <p className="text-xs leading-relaxed text-text-muted">
              Schedules, official gazette notices, and ferry or rail manifests
              are checked directly at official portals rather than aggregated
              feeds.
            </p>
            <p className="border-t border-border-card pt-3 font-mono text-[11px] text-text-muted">
              Primary government &amp; carrier registry
            </p>
          </div>

          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 space-y-3">
            <Clock className="h-5 w-5 text-evergreen" />
            <h3 className="text-base font-semibold text-evergreen">
              Telemetry freshness
            </h3>
            <p className="text-xs leading-relaxed text-text-muted">
              Timestamps and observation dates are shown openly for every
              schedule, road advisory, and pass status.
            </p>
            <p className="border-t border-border-card pt-3 font-mono text-[11px] text-text-muted">
              Visible observation timestamps
            </p>
          </div>

          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 space-y-3">
            <Eye className="h-5 w-5 text-evergreen" />
            <h3 className="text-base font-semibold text-evergreen">
              Visible uncertainty
            </h3>
            <p className="text-xs leading-relaxed text-text-muted">
              Unmetered local fees, panchayat tolls, and seasonal trail
              conditions that cannot be verified are labeled as explicit
              unknowns instead of zero.
            </p>
            <p className="border-t border-border-card pt-3 font-mono text-[11px] text-text-muted">
              No assumed or hidden defaults
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-3 rounded-[12px] border border-border-card bg-surface-card p-4 text-xs text-text-muted">
          <Info className="h-4 w-4 shrink-0 text-evergreen" />
          <span>
            <strong>Practical Note:</strong> SWENA does not claim guaranteed
            road conditions or instantaneous field alerts. Nature, weather, and
            administrative closures change rapidly in mountain terrain.
          </span>
        </div>
      </section>

      {/* Dark Evergreen CTA Banner */}
      <section className="bg-[#102D25] py-16 text-center text-[#F7F5EF]">
        <div className="mx-auto max-w-2xl px-6 space-y-5">
          <Compass className="mx-auto h-7 w-7 text-sage" />
          <h2 className="text-3xl font-semibold">
            Ready to explore your next journey?
          </h2>
          <p className="text-sm text-[#F7F5EF]/75">
            Plan a custom mountain brief or inspect an existing corridor with
            daylight-conscious timelines.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              href="/dashboard"
              className="inline-flex min-h-[44px] items-center rounded-[10px] bg-tomato px-6 text-sm font-semibold text-on-tomato hover:bg-tomato-hover"
            >
              Open app
            </Link>
            <Link
              href="/#tools"
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[#F7F5EF]/30 px-6 text-sm font-semibold text-[#F7F5EF] hover:bg-[#1b3d33]"
            >
              Explore tools
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
