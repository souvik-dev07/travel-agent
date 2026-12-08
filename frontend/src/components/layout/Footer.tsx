"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const MARKETING_ROUTES = new Set(["/", "/about", "/about-us", "/contact", "/login"]);

export function Footer() {
  const pathname = usePathname();
  const isMarketing = MARKETING_ROUTES.has(pathname);

  if (isMarketing) {
    return (
      <footer className="border-t border-[#1b3d33] bg-[#102D25] py-16 text-xs text-[#F7F5EF]/80">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid grid-cols-2 gap-10 border-b border-[#1f453a] pb-12 md:grid-cols-4">
            <div className="col-span-2 md:col-span-1">
              <div className="mb-4 flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#F7F5EF] text-xs font-semibold text-[#102D25]">
                  SW
                </div>
                <span className="text-base font-semibold uppercase tracking-wider text-[#F7F5EF]">
                  SWENA
                </span>
              </div>
              <p className="max-w-xs text-xs leading-relaxed text-[#F7F5EF]/70">
                Travel intelligence instrument for the Indian subcontinent.
                Terrain realities, daylight windows, and verifiable evidence.
              </p>
            </div>

            <div>
              <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-[#F7F5EF]">
                Tools
              </h4>
              <ul className="space-y-2.5 text-xs">
                <li>
                  <Link
                    href="/dashboard/trip-planner"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Trip Planner
                  </Link>
                </li>
                <li>
                  <Link
                    href="/dashboard/route-optimizer"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Route Optimizer
                  </Link>
                </li>
                <li>
                  <Link
                    href="/dashboard/media-analyzer"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Media Identifier
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-[#F7F5EF]">
                About
              </h4>
              <ul className="space-y-2.5 text-xs">
                <li>
                  <Link
                    href="/about"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    About SWENA
                  </Link>
                </li>
                <li>
                  <Link
                    href="/contact"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Contact
                  </Link>
                </li>
                <li>
                  <Link
                    href="/#notes"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Field Notes
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h4 className="mb-4 font-mono text-xs font-semibold uppercase tracking-wider text-[#F7F5EF]">
                System
              </h4>
              <ul className="space-y-2.5 text-xs">
                <li>
                  <Link
                    href="/about"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Terms of Service
                  </Link>
                </li>
                <li>
                  <Link
                    href="/about"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link
                    href="/about"
                    className="hover:text-[#F7F5EF] transition-colors"
                  >
                    Source Methodology
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="flex flex-col items-center justify-between gap-4 pt-8 font-mono text-[11px] text-[#F7F5EF]/60 sm:flex-row">
            <div>© 2025 SWENA. All rights reserved.</div>
            <div>Non-custodial planning · Illustrative terrain model</div>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer className="mt-auto border-t border-border bg-footer-app">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-6 py-5 text-xs text-text-muted sm:flex-row">
        <div className="flex items-center gap-3">
          <div className="flex h-5 w-5 items-center justify-center rounded bg-evergreen font-mono text-[10px] font-semibold text-on-evergreen">
            S
          </div>
          <span className="font-medium text-evergreen">SWENA Travel Desk</span>
          <span className="text-border">•</span>
          <span>Deterministic corridor verification engine</span>
        </div>
        <div className="flex items-center gap-5 font-mono text-[11px]">
          <span>v2.14.8</span>
          <Link href="/about" className="font-sans text-xs hover:text-evergreen">
            Field Protocols
          </Link>
          <Link
            href="/contact"
            className="font-sans text-xs hover:text-evergreen"
          >
            Privacy &amp; Terms
          </Link>
        </div>
      </div>
    </footer>
  );
}
