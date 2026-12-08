import Link from "next/link";
import { CorridorStoryboard } from "@/components/marketing/CorridorStoryboard";

export default function HomePage() {
  return (
    <div>
      {/* HERO & CORRIDOR STORYBOARD */}
      <section className="overflow-hidden border-b border-border pb-12 pt-16 md:pb-16 md:pt-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-10 max-w-3xl">
            <h1 className="mb-5 text-4xl font-semibold leading-[1.12] tracking-tight text-evergreen sm:text-6xl">
              Your journey, thoughtfully planned.
            </h1>
            <p className="mb-8 max-w-2xl text-lg font-normal leading-relaxed text-text-muted sm:text-xl">
              One place to plan trips, optimize routes and identify places.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                href="/dashboard"
                className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-tomato px-6 py-3 text-sm font-semibold tracking-wide text-on-tomato shadow-sm hover:bg-tomato-hover transition-colors"
              >
                Start planning
              </Link>
              <a
                href="#tools"
                className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-evergreen px-6 py-3 text-sm font-semibold tracking-wide text-on-evergreen shadow-sm hover:opacity-90 transition-opacity"
              >
                Explore tools
              </a>
            </div>
          </div>

          <CorridorStoryboard />
        </div>
      </section>

      {/* THREE DEDICATED TRAVEL INSTRUMENTS */}
      <section className="border-b border-border py-20" id="tools">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 max-w-2xl">
            <span className="mb-2 block font-mono text-xs font-medium uppercase tracking-wider text-evergreen">
              Focused Capabilities
            </span>
            <h2 className="text-3xl font-semibold tracking-tight text-evergreen sm:text-4xl">
              Three dedicated travel instruments.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
            {/* Tool 01 */}
            <div className="flex flex-col justify-between rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs hover:border-sage transition-all">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-tomato">
                    Tool 01
                  </span>
                  <span className="rounded border border-sage-soft bg-surface px-2 py-0.5 text-[11px] font-medium text-evergreen">
                    Planner
                  </span>
                </div>
                <h3 className="mb-2 text-xl font-semibold text-evergreen">
                  Trip Planner
                </h3>
                <p className="mb-6 text-sm leading-relaxed text-text-muted">
                  Turn an open travel brief into a clear, day-by-day plan with
                  daylight pacing and verified local stays.
                </p>

                <div className="mb-6 rounded-xl border border-border bg-surface/50 p-4 text-xs">
                  <div className="mb-1 font-mono text-[11px] uppercase text-text-muted">
                    Travel Brief Input
                  </div>
                  <div className="mb-3 rounded-lg border border-border-card bg-surface-card p-2.5 font-medium text-evergreen shadow-2xs">
                    “4 days in Coorg &amp; Wayanad in November. Coffee estate
                    stays, light walks, daylight driving only.”
                  </div>
                  <div className="mb-1.5 font-mono text-[11px] uppercase text-text-muted">
                    Generated 3-Day Daylight Schedule
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2">
                      <div>
                        <span className="font-semibold text-evergreen">
                          Day 1 ·{" "}
                        </span>
                        <span className="text-text-muted">
                          Bangalore → Madikeri
                        </span>
                      </div>
                      <span className="rounded bg-sage-soft/60 px-1.5 py-0.5 font-mono text-[11px] text-evergreen">
                        6h daylight
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2">
                      <div>
                        <span className="font-semibold text-evergreen">
                          Day 2 ·{" "}
                        </span>
                        <span className="text-text-muted">
                          Taneerhulla Estate Walk
                        </span>
                      </div>
                      <span className="rounded bg-sage-soft/60 px-1.5 py-0.5 font-mono text-[11px] text-evergreen">
                        Restful base
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2">
                      <div>
                        <span className="font-semibold text-evergreen">
                          Day 3 ·{" "}
                        </span>
                        <span className="text-text-muted">
                          Brahmagiri Foothill Trails
                        </span>
                      </div>
                      <span className="rounded bg-tomato/10 px-1.5 py-0.5 font-mono text-[11px] text-tomato">
                        Gate close 18:00
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <Link
                href="/dashboard"
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-tomato px-4 py-2.5 text-xs font-semibold tracking-wide text-on-tomato shadow-sm hover:bg-tomato-hover transition-colors"
              >
                Start trip planning
              </Link>
            </div>

            {/* Tool 02 */}
            <div className="flex flex-col justify-between rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs hover:border-sage transition-all">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-evergreen">
                    Tool 02
                  </span>
                  <span className="rounded border border-sage-soft bg-surface px-2 py-0.5 text-[11px] font-medium text-evergreen">
                    Optimizer
                  </span>
                </div>
                <h3 className="mb-2 text-xl font-semibold text-evergreen">
                  Route Optimizer
                </h3>
                <p className="mb-6 text-sm leading-relaxed text-text-muted">
                  Sequence stops, check mountain driving speeds, and avoid
                  travelling past dusk.
                </p>

                <div className="mb-6 rounded-xl border border-border bg-surface/50 p-4 text-xs">
                  <div className="mb-2 font-mono text-[11px] uppercase text-text-muted">
                    Corridor Waypoints &amp; Conditions
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2.5">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-evergreen font-mono text-[10px] text-on-evergreen">
                          1
                        </span>
                        <span className="font-medium text-evergreen">
                          Siliguri Junction
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-text-muted">
                        120m
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2.5">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-evergreen font-mono text-[10px] text-on-evergreen">
                          2
                        </span>
                        <span className="font-medium text-evergreen">
                          Kurseong Ridge
                        </span>
                      </div>
                      <span className="rounded bg-sage-soft/60 px-1.5 py-0.5 font-mono text-[11px] text-evergreen">
                        +1,340m · 18 hairpins
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-card p-2.5">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-evergreen font-mono text-[10px] text-on-evergreen">
                          3
                        </span>
                        <span className="font-medium text-evergreen">
                          Darjeeling Mall
                        </span>
                      </div>
                      <span className="rounded bg-tomato/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-tomato">
                        Curfew: Arrive by 17:30
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-border-card pt-2.5 font-mono text-[11px] text-text-muted">
                    <span>Pass Speed: 24 km/h avg</span>
                    <span className="font-medium text-evergreen">
                      Safe Daylight Window
                    </span>
                  </div>
                </div>
              </div>

              <Link
                href="/journeys"
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-evergreen px-4 py-2.5 text-xs font-semibold tracking-wide text-on-evergreen shadow-sm hover:opacity-90 transition-opacity"
              >
                Open route workspace
              </Link>
            </div>

            {/* Tool 03 */}
            <div className="flex flex-col justify-between rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs hover:border-sage transition-all">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Tool 03
                  </span>
                  <span className="rounded border border-border bg-bg px-2 py-0.5 text-[11px] font-medium text-text-muted">
                    Identifier
                  </span>
                </div>
                <h3 className="mb-2 text-xl font-semibold text-evergreen">
                  Media Location Identifier
                </h3>
                <p className="mb-6 text-sm leading-relaxed text-text-muted">
                  Investigate coordinates and terrain ridges from photos to
                  verify genuine locations.
                </p>

                <div className="mb-6 rounded-xl border border-border bg-surface/50 p-4 text-xs">
                  <div className="mb-2 font-mono text-[11px] uppercase text-text-muted">
                    Terrain Ridge Alignment Match
                  </div>
                  <div className="mb-3 flex h-24 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface-card p-3 text-center">
                    <span className="text-xs font-medium text-evergreen">
                      Matched: Tungabhadra Boulder Ridge
                    </span>
                    <span className="font-mono text-[10px] text-text-muted">
                      Confidence: 94% · Hampi, Karnataka
                    </span>
                  </div>
                  <div className="space-y-1 rounded-lg border border-border-card bg-surface-card p-2 font-mono text-[11px]">
                    <div className="flex justify-between text-text-muted">
                      <span>Coordinates:</span>
                      <span className="font-medium text-evergreen">
                        15°20&apos;08&quot;N 76°27&apos;36&quot;E
                      </span>
                    </div>
                    <div className="flex justify-between text-text-muted">
                      <span>Terrain Elevation:</span>
                      <span className="font-medium text-evergreen">
                        467m ASL
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <Link
                href="/media"
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] border border-border bg-surface px-4 py-2.5 text-xs font-semibold tracking-wide text-evergreen hover:bg-sage-soft transition-colors"
              >
                Try image search
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* RESTRAINED FIELD NOTES */}
      <section className="border-b border-border bg-surface/40 py-20" id="notes">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 max-w-2xl">
            <span className="mb-2 block font-mono text-xs font-medium uppercase tracking-wider text-evergreen">
              Restrained Field Notes
            </span>
            <h2 className="text-3xl font-semibold tracking-tight text-evergreen sm:text-4xl">
              Real destinations, practical ground truths.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
            <article className="flex flex-col justify-between overflow-hidden rounded-[16px] border border-border-card bg-surface-card shadow-xs">
              <div>
                <div className="relative flex h-48 items-center justify-center overflow-hidden bg-sage-soft/70">
                  <svg
                    className="h-full w-full object-cover"
                    fill="none"
                    viewBox="0 0 360 200"
                    aria-hidden="true"
                  >
                    <path
                      d="M0 130 Q90 90 180 120 T360 80 L360 200 L0 200 Z"
                      fill="#9CAF88"
                      opacity="0.45"
                    />
                    <path
                      d="M0 160 Q120 120 240 150 T360 110 L360 200 L0 200 Z"
                      fill="#102D25"
                      opacity="0.35"
                    />
                    <circle
                      cx="280"
                      cy="50"
                      fill="#FFFFFF"
                      opacity="0.8"
                      r="18"
                    />
                  </svg>
                  <div className="absolute bottom-3 left-3 rounded-md border border-border-card bg-surface-card/90 px-2 py-1 font-mono text-[11px] font-medium text-evergreen">
                    HIMACHAL · 1,600m
                  </div>
                </div>
                <div className="p-6">
                  <h3 className="mb-2 text-lg font-semibold text-evergreen">
                    Tirthan Valley &amp; GHNP Fringe
                  </h3>
                  <p className="mb-4 text-xs leading-relaxed text-text-muted">
                    Gentle deodar trails along clear trout streams. Best as a
                    restful base before winter frost affects the high passes.
                  </p>
                  <div className="space-y-1.5 border-t border-border-card pt-3 font-mono text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Road:</span>
                      <span className="font-medium text-evergreen">
                        Single-lane paved, daylight only
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Local Food:</span>
                      <span className="font-medium text-evergreen">
                        Siddu with ghee, fresh trout
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Season:</span>
                      <span className="font-medium text-evergreen">
                        October to late November
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="p-6 pt-0">
                <span className="inline-block w-full rounded border border-sage-soft bg-surface py-1.5 text-center font-mono text-[11px] text-evergreen">
                  Jalori Pass: Open seasonally
                </span>
              </div>
            </article>

            <article className="flex flex-col justify-between overflow-hidden rounded-[16px] border border-border-card bg-surface-card shadow-xs">
              <div>
                <div className="relative flex h-48 items-center justify-center overflow-hidden bg-[#E9E4D8]">
                  <svg
                    className="h-full w-full object-cover"
                    fill="none"
                    viewBox="0 0 360 200"
                    aria-hidden="true"
                  >
                    <path
                      d="M60 200 L60 110 Q110 70 160 110 L160 200 Z"
                      fill="#9CAF88"
                      opacity="0.4"
                    />
                    <path
                      d="M180 200 L180 120 Q220 80 260 120 L260 200 Z"
                      fill="#E8412C"
                      opacity="0.3"
                    />
                    <line
                      opacity="0.3"
                      stroke="#102D25"
                      strokeWidth="1.5"
                      x1="0"
                      x2="360"
                      y1="180"
                      y2="180"
                    />
                  </svg>
                  <div className="absolute bottom-3 left-3 rounded-md border border-border-card bg-surface-card/90 px-2 py-1 font-mono text-[11px] font-medium text-evergreen">
                    RAJASTHAN · SHEKHAWATI
                  </div>
                </div>
                <div className="p-6">
                  <h3 className="mb-2 text-lg font-semibold text-evergreen">
                    Mandawa &amp; Nawalgarh Havelis
                  </h3>
                  <p className="mb-4 text-xs leading-relaxed text-text-muted">
                    Open-air fresco galleries preserved on 19th-century merchant
                    homes. Best navigated on foot through narrow lanes.
                  </p>
                  <div className="space-y-1.5 border-t border-border-card pt-3 font-mono text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Road:</span>
                      <span className="font-medium text-evergreen">
                        Highway NH52 in solid condition
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Local Food:</span>
                      <span className="font-medium text-evergreen">
                        Bajra roti, sangri, pyaaz kachori
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Season:</span>
                      <span className="font-medium text-evergreen">
                        November through February
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="p-6 pt-0">
                <span className="inline-block w-full rounded border border-sage-soft bg-surface py-1.5 text-center font-mono text-[11px] text-evergreen">
                  Pacing: 2 quiet walking days
                </span>
              </div>
            </article>

            <article className="flex flex-col justify-between overflow-hidden rounded-[16px] border border-border-card bg-surface-card shadow-xs">
              <div>
                <div className="relative flex h-48 items-center justify-center overflow-hidden bg-sage-soft/70">
                  <svg
                    className="h-full w-full object-cover"
                    fill="none"
                    viewBox="0 0 360 200"
                    aria-hidden="true"
                  >
                    <path
                      d="M0 110 C100 80 200 130 360 90 L360 200 L0 200 Z"
                      fill="#102D25"
                      opacity="0.35"
                    />
                    <path
                      d="M0 140 C120 120 220 150 360 120 L360 200 L0 200 Z"
                      fill="#9CAF88"
                      opacity="0.5"
                    />
                  </svg>
                  <div className="absolute bottom-3 left-3 rounded-md border border-border-card bg-surface-card/90 px-2 py-1 font-mono text-[11px] font-medium text-evergreen">
                    KERALA GHATS · 900m
                  </div>
                </div>
                <div className="p-6">
                  <h3 className="mb-2 text-lg font-semibold text-evergreen">
                    Thirunelly &amp; Brahmagiri Foothills
                  </h3>
                  <p className="mb-4 text-xs leading-relaxed text-text-muted">
                    Cardamom estates, temple woods, and rainforest corridors
                    with wildlife movement restrictions at sundown.
                  </p>
                  <div className="space-y-1.5 border-t border-border-card pt-3 font-mono text-xs">
                    <div className="flex justify-between">
                      <span className="text-text-muted">Road:</span>
                      <span className="font-medium text-evergreen">
                        Forest gates close strictly at 18:00
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Local Food:</span>
                      <span className="font-medium text-evergreen">
                        Appam, veg stew, Malabar parotta
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-muted">Season:</span>
                      <span className="font-medium text-evergreen">
                        Post-monsoon October–March
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="p-6 pt-0">
                <span className="inline-block w-full rounded border border-tomato/20 bg-tomato/10 py-1.5 text-center font-mono text-[11px] font-medium text-tomato">
                  Night driving: Not permitted in reserve
                </span>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* EVIDENCE & HONESTY */}
      <section className="border-b border-border bg-bg py-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 max-w-2xl">
            <span className="mb-2 block font-mono text-xs font-medium uppercase tracking-wider text-evergreen">
              Evidence &amp; Honesty
            </span>
            <h2 className="text-3xl font-semibold tracking-tight text-evergreen sm:text-4xl">
              Clear proof, clear assumptions, explicit unknowns.
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              We clearly distinguish between verified facts, sensible
              assumptions, and figures that require local cash.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="flex flex-col justify-between rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded border border-sage-soft bg-surface px-2.5 py-1 font-mono text-xs font-medium text-evergreen">
                    <span className="h-1.5 w-1.5 rounded-full bg-evergreen" />
                    VERIFIED SCHEDULE
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">
                    100% Deterministic
                  </span>
                </div>
                <h4 className="mb-2 text-base font-semibold text-evergreen">
                  Official Timetable Sources
                </h4>
                <p className="mb-4 text-xs leading-relaxed text-text-muted">
                  Railway runs, state road transport express schedules, and
                  seasonal ferry manifests pulled directly from registered
                  authorities.
                </p>
                <div className="space-y-1 rounded-lg border border-border bg-surface/50 p-3 font-mono text-[11px] text-text-muted">
                  <div>Example: IRCTC Shatabdi 12007</div>
                  <div className="font-medium text-evergreen">
                    Departure 06:00 AM · Platform verified
                  </div>
                </div>
              </div>
              <div className="mt-6 border-t border-border-card pt-3 font-mono text-[11px] font-medium text-evergreen">
                Direct source links provided
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded border border-border bg-bg px-2.5 py-1 font-mono text-xs font-medium text-text-muted">
                    <span className="h-1.5 w-1.5 rounded-full bg-text-muted" />
                    PRACTICAL ASSUMPTION
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">
                    Calculated
                  </span>
                </div>
                <h4 className="mb-2 text-base font-semibold text-evergreen">
                  Terrain Pace Modeling
                </h4>
                <p className="mb-4 text-xs leading-relaxed text-text-muted">
                  Realistic driving speeds on mountain roads, hairpin buffers,
                  fuel intervals, and mandatory daylight rest breaks.
                </p>
                <div className="space-y-1 rounded-lg border border-border bg-surface/50 p-3 font-mono text-[11px] text-text-muted">
                  <div>Assumption: Ghat speed capped to 26–32 km/h</div>
                  <div className="font-medium text-evergreen">
                    Never assumes highway cruising on hills
                  </div>
                </div>
              </div>
              <div className="mt-6 border-t border-border-card pt-3 font-mono text-[11px] font-medium text-text-muted">
                Adjustable pace settings
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-[16px] border border-tomato/20 bg-surface-card p-6 shadow-xs">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded border border-tomato/20 bg-tomato/10 px-2.5 py-1 font-mono text-xs font-medium text-tomato">
                    <span className="h-1.5 w-1.5 rounded-full bg-tomato" />
                    EXPLICIT UNKNOWN
                  </span>
                  <span className="font-mono text-[11px] font-medium text-tomato">
                    Cash Needed
                  </span>
                </div>
                <h4 className="mb-2 text-base font-semibold text-evergreen">
                  Unmetered Tolls &amp; Forest Fees
                </h4>
                <p className="mb-4 text-xs leading-relaxed text-text-muted">
                  Local panchayat checkposts or forest check gates lacking
                  FASTag readers are declared openly as unknown estimates rather
                  than fake zeros.
                </p>
                <div className="space-y-1 rounded-lg border border-border bg-surface/50 p-3 font-mono text-[11px] text-text-muted">
                  <div>Entry barrier: Nagarhole border post</div>
                  <div className="font-medium text-tomato">
                    Unknown: Est. ₹50–₹150 (cash only)
                  </div>
                </div>
              </div>
              <div className="mt-6 border-t border-border-card pt-3 font-mono text-[11px] font-medium text-tomato">
                Zero fake totals or coerced numbers
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FINAL CONVERSION CALLOUT */}
      <section className="bg-sage py-20 text-on-evergreen" id="plan">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <h2 className="mb-4 text-3xl font-semibold tracking-tight text-[#102D25] sm:text-4xl">
            Ready to plan your next journey?
          </h2>
          <p className="mx-auto mb-8 max-w-xl text-base font-normal text-[#102D25]/80">
            Type your brief or destination to generate an inspectable route
            with terrain reality and daylight windows.
          </p>
          <form
            action="/dashboard"
            className="mx-auto flex max-w-2xl flex-col items-center gap-2.5 rounded-xl border border-border-card bg-surface-card p-2.5 shadow-lg sm:flex-row"
          >
            <input
              name="narrative"
              type="text"
              defaultValue="4 days in Coorg & Wayanad, November, coffee estate base"
              placeholder="e.g. 5 days in Spiti in September, slow pace, daylight driving only"
              className="w-full rounded-[10px] border border-border bg-bg/60 px-4 py-3 text-sm text-text-body placeholder:text-text-muted/70 focus:border-evergreen focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[44px] w-full shrink-0 rounded-[10px] bg-tomato px-6 py-3 text-sm font-semibold tracking-wide text-on-tomato shadow-sm hover:bg-tomato-hover transition-colors sm:w-auto"
            >
              Start planning
            </button>
          </form>
          <div className="mt-5 flex items-center justify-center gap-4 text-xs text-[#102D25]/75">
            <span>No credit card needed</span>
            <span>·</span>
            <span>Open inspection</span>
            <span>·</span>
            <span>Direct official links</span>
          </div>
        </div>
      </section>
    </div>
  );
}
