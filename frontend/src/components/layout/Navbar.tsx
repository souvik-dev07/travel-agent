"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bookmark,
  ChevronDown,
  LogOut,
  Menu,
  Moon,
  Search,
  Shield,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { cn } from "@/lib/utils";

const MARKETING_ROUTES = new Set(["/", "/about", "/about-us", "/contact", "/login"]);

export function Navbar() {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const isMarketing = MARKETING_ROUTES.has(pathname);

  if (isMarketing) {
    return (
      <header className="sticky top-0 z-50 border-b border-border bg-bg/90 backdrop-blur-md transition-colors">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5 focus:outline-none">
            <div className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-evergreen text-xs font-semibold tracking-wider text-on-evergreen">
              SW
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-semibold uppercase tracking-wider text-evergreen leading-none">
                SWENA
              </span>
              {pathname !== "/" && (
                <span className="mt-0.5 font-mono text-[9px] uppercase tracking-widest text-text-muted leading-none">
                  Travel Intelligence
                </span>
              )}
            </div>
          </Link>

          <nav
            className="hidden md:flex items-center gap-8 text-sm font-medium"
            aria-label="Main"
          >
            <Link
              href="/"
              className={cn(
                "flex items-center gap-1.5 transition-colors",
                pathname === "/"
                  ? "font-semibold text-evergreen"
                  : "text-text-muted hover:text-evergreen"
              )}
            >
              {pathname === "/" && (
                <span className="h-1.5 w-1.5 rounded-full bg-tomato" />
              )}
              <span>Home</span>
            </Link>
            <Link
              href="/about-us"
              className={cn(
                "flex items-center gap-1.5 transition-colors",
                pathname === "/about-us" || pathname === "/about"
                  ? "border-b-2 border-evergreen pb-0.5 font-semibold text-evergreen"
                  : "text-text-muted hover:text-evergreen"
              )}
            >
              <span>About</span>
            </Link>
            <Link
              href="/contact"
              className={cn(
                "flex items-center gap-1.5 transition-colors",
                pathname === "/contact"
                  ? "border-b-2 border-evergreen pb-0.5 font-semibold text-evergreen"
                  : "text-text-muted hover:text-evergreen"
              )}
            >
              <span>Contact</span>
            </Link>
          </nav>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "light"
                  ? "Switch to dark mode"
                  : "Switch to light mode"
              }
              className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-card text-text-muted hover:text-evergreen transition-colors"
            >
              {theme === "light" ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </button>
            <Link
              href="/dashboard"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-tomato px-5 py-2.5 text-sm font-semibold tracking-wide text-on-tomato shadow-sm hover:bg-tomato-hover transition-colors"
            >
              Start planning
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle menu"
              className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-card text-evergreen"
            >
              {mobileOpen ? (
                <X className="h-5 w-5" />
              ) : (
                <Menu className="h-5 w-5" />
              )}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden border-t border-border bg-bg px-6 py-4 space-y-2">
            <Link
              href="/"
              onClick={() => setMobileOpen(false)}
              className="block py-2 text-sm font-medium text-evergreen"
            >
              Home
            </Link>
            <Link
              href="/about-us"
              onClick={() => setMobileOpen(false)}
              className="block py-2 text-sm font-medium text-evergreen"
            >
              About
            </Link>
            <Link
              href="/contact"
              onClick={() => setMobileOpen(false)}
              className="block py-2 text-sm font-medium text-evergreen"
            >
              Contact
            </Link>
            <Link
              href="/dashboard"
              onClick={() => setMobileOpen(false)}
              className="block py-2 text-sm font-medium text-evergreen"
            >
              Dashboard
            </Link>
          </div>
        )}
      </header>
    );
  }

  // App Shell Header: Plan a Trip | Route Optimizer | Media Analyzer
  const isPlanner =
    pathname.startsWith("/dashboard/trip-planner") ||
    (pathname.startsWith("/trips/") && !pathname.endsWith("/route"));
  const isRoute =
    pathname.startsWith("/dashboard/route-optimizer") ||
    pathname.endsWith("/route");
  const isMedia =
    pathname.startsWith("/dashboard/media-analyzer") ||
    pathname.startsWith("/media");

  return (
    <header className="sticky top-0 z-50 border-b border-border/70 bg-bg/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/dashboard" className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-evergreen font-mono text-sm font-bold tracking-tight text-on-evergreen shadow-sm">
            S
          </div>
          <span className="text-lg font-bold tracking-tight text-evergreen">
            SWENA
          </span>
        </Link>

        <nav
          aria-label="App workspace"
          className="hidden md:flex items-center gap-1 rounded-xl border border-border/60 bg-surface p-1"
        >
          <Link
            href="/dashboard/trip-planner"
            className={cn(
              "flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all",
              isPlanner
                ? "bg-surface-card text-evergreen shadow-xs font-semibold"
                : "text-text-muted hover:bg-surface-card/70 hover:text-evergreen"
            )}
          >
            {isPlanner && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            )}
            <span>Plan a Trip</span>
          </Link>
          <Link
            href="/dashboard/route-optimizer"
            className={cn(
              "flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all",
              isRoute
                ? "bg-surface-card text-evergreen shadow-xs font-semibold"
                : "text-text-muted hover:bg-surface-card/70 hover:text-evergreen"
            )}
          >
            {isRoute && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            )}
            <span>Route Optimizer</span>
          </Link>
          <Link
            href="/dashboard/media-analyzer"
            className={cn(
              "flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all",
              isMedia
                ? "bg-surface-card text-evergreen shadow-xs font-semibold"
                : "text-text-muted hover:bg-surface-card/70 hover:text-evergreen"
            )}
          >
            {isMedia && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            )}
            <span>Media Analyzer</span>
          </Link>
        </nav>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-card text-text-muted hover:text-evergreen"
          >
            {theme === "light" ? (
              <Moon className="h-4 w-4" />
            ) : (
              <Sun className="h-4 w-4" />
            )}
          </button>

          <Link
            href="/journeys"
            className="hidden sm:flex items-center gap-2 rounded-lg border border-border bg-surface-card px-3 py-1.5 text-xs text-text-muted shadow-2xs hover:border-evergreen/40"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="font-medium text-evergreen">Search</span>
            <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold">
              ⌘K
            </kbd>
          </Link>

          <div className="relative border-l border-border pl-2.5">
            <button
              type="button"
              onClick={() => setProfileOpen((v) => !v)}
              aria-expanded={profileOpen}
              className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-left hover:bg-surface-soft transition-colors"
            >
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-evergreen font-mono text-[10px] font-bold text-on-evergreen">
                TD
              </div>
              <div className="hidden sm:flex flex-col">
                <span className="text-xs font-semibold leading-none text-evergreen">
                  {user?.name ?? "Travel Desk"}
                </span>
                <span className="font-mono text-[10px] leading-tight text-text-muted">
                  #TD-704
                </span>
              </div>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 text-text-muted transition-transform",
                  profileOpen && "rotate-180"
                )}
              />
            </button>

            {profileOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 flex w-72 flex-col gap-2.5 rounded-2xl border border-border bg-surface-card p-3 shadow-2xl">
                <div className="flex items-center justify-between rounded-xl border border-border-card bg-surface/60 p-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-evergreen font-mono text-xs font-bold text-on-evergreen">
                      TD
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-evergreen">
                          {user?.name ?? "Travel Desk"}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-success">
                          <span className="h-1.5 w-1.5 rounded-full bg-success" />
                          Active
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-text-muted">
                        {user?.email ?? "#TD-704 · Ops Console"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProfileOpen(false)}
                    className="rounded-lg p-1 text-text-muted hover:text-evergreen"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <Link
                  href="/journeys"
                  onClick={() => setProfileOpen(false)}
                  className="rounded-xl border border-border bg-bg p-3 hover:border-evergreen/50 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Bookmark className="h-4 w-4 text-evergreen" />
                      <span className="text-xs font-bold text-evergreen">
                        Your Journeys
                      </span>
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-text-muted">
                    Access saved trip briefs, routes &amp; candidate dossiers
                  </p>
                </Link>

                <div className="flex flex-col gap-0.5 border-t border-border-card pt-1 text-xs font-medium">
                  <Link
                    href="/dashboard"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-evergreen hover:bg-surface"
                  >
                    <SlidersHorizontal className="h-4 w-4 text-text-muted" />
                    <span>Dashboard Home</span>
                  </Link>
                  <Link
                    href="/about-us"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-evergreen hover:bg-surface"
                  >
                    <Shield className="h-4 w-4 text-text-muted" />
                    <span>Methodology &amp; Privacy</span>
                  </Link>
                </div>

                <div className="border-t border-border-card pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      void logout();
                      setProfileOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-tomato hover:bg-tomato/10"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
