import { Camera, Compass, Info, Shield, Sun } from "lucide-react";

export default function MediaIdentifierPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-card pb-4">
        <div className="flex items-center gap-3">
          <span className="rounded bg-evergreen px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-on-evergreen">
            TOOL 03 · DIRECT INSTRUMENT
          </span>
          <span className="text-sm font-medium text-evergreen">
            Media Location Identifier{" "}
            <span className="text-text-muted">
              (Photographic Terrain Analysis)
            </span>
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-info/30 bg-info/10 px-3 py-1 font-mono text-[11px] text-info">
          <Info className="h-3.5 w-3.5" />
          Preview only · Upload API unmounted
        </span>
      </div>

      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold text-evergreen">
          Optical Cartographic Solver
        </h1>
        <p className="max-w-2xl text-sm text-text-muted">
          Identify a place from an image. Upload a landscape photograph,
          mountain horizon, or architectural snapshot. SWENA matches ridge
          profiles, temple geometry, and sun shadows against terrain elevation
          models.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-4">
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-surface/50 p-6 text-center">
              <Camera className="mb-3 h-8 w-8 text-sage" />
              <p className="text-sm font-semibold text-evergreen">
                Photo upload unavailable in preview mode
              </p>
              <p className="mt-1 max-w-sm text-xs text-text-muted">
                Backend media upload and terrain triangulation endpoints are not
                yet mounted in the API contract.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block text-[10px] text-text-muted">
                  Focal Length
                </span>
                <span className="font-mono font-semibold text-evergreen">
                  35.0 mm
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block text-[10px] text-text-muted">
                  Sensitivity
                </span>
                <span className="font-mono font-semibold text-evergreen">
                  ISO 100
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block text-[10px] text-text-muted">
                  Aperture
                </span>
                <span className="font-mono font-semibold text-evergreen">
                  f/8.0 · 1/320s
                </span>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <span className="block text-[10px] text-text-muted">
                  GPS Tag
                </span>
                <span className="font-mono font-semibold text-text-muted">
                  Not detected
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-5">
          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-evergreen">
                Photographic Solver Pipeline
              </h2>
              <span className="rounded bg-surface px-2 py-0.5 font-mono text-[10px] text-text-muted">
                PIPELINE-V4
              </span>
            </div>
            <div className="space-y-2 text-xs">
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <p className="font-semibold text-evergreen">
                  1. File Upload &amp; Integrity Check
                </p>
                <p className="text-text-muted">
                  Awaiting backend upload endpoint
                </p>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <p className="font-semibold text-evergreen">
                  2. Horizon &amp; Ridge Vector Extraction
                </p>
                <p className="text-text-muted">
                  Canny edge detector with optical perspective correction
                </p>
              </div>
              <div className="rounded-lg border border-border-card bg-surface/60 p-3">
                <p className="font-semibold text-evergreen">
                  3. Digital Elevation Model (DEM) Match
                </p>
                <p className="text-text-muted">
                  Alignment against ALOS World 3D (30m mesh)
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <section className="grid grid-cols-1 gap-6 pt-4 md:grid-cols-3">
        <div className="rounded-[16px] border border-border-card bg-surface-card p-5 space-y-2">
          <Compass className="h-5 w-5 text-evergreen" />
          <h3 className="text-sm font-semibold text-evergreen">
            Terrain Profile Matching
          </h3>
          <p className="text-xs leading-relaxed text-text-muted">
            Compares visible ridge silhouettes against 30-meter SRTM and ALOS
            global elevation rasters.
          </p>
        </div>
        <div className="rounded-[16px] border border-border-card bg-surface-card p-5 space-y-2">
          <Sun className="h-5 w-5 text-evergreen" />
          <h3 className="text-sm font-semibold text-evergreen">
            Solar Shadow Ephemeris
          </h3>
          <p className="text-xs leading-relaxed text-text-muted">
            Estimates camera compass heading from shadow throw angles and
            EXIF timestamps.
          </p>
        </div>
        <div className="rounded-[16px] border border-border-card bg-surface-card p-5 space-y-2">
          <Shield className="h-5 w-5 text-evergreen" />
          <h3 className="text-sm font-semibold text-evergreen">
            No Social Guessing
          </h3>
          <p className="text-xs leading-relaxed text-text-muted">
            Does not scrape social media geotags. Identifications rest on
            optical geometry and topography.
          </p>
        </div>
      </section>
    </div>
  );
}
