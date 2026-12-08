"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bookmark,
  ChevronDown,
  Compass,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  User,
  X,
} from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTheme } from "@/components/providers/ThemeProvider";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function Navbar() {
  const pathname = usePathname();
  const { user, login, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const isAppRoute =
    pathname?.startsWith("/dashboard") ||
    pathname?.startsWith("/journeys") ||
    pathname?.startsWith("/trips");

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 40);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (isAppRoute) {
    const initials = user?.name
      ? user.name
          .split(/\s+/)
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase()
      : "TD";

    return (
      <>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-[var(--accent-evergreen)] focus:text-white focus:font-semibold focus:rounded-lg"
        >
          Skip to main content
        </a>

        <header className="fixed top-0 left-0 right-0 z-40 h-16 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-[var(--border-default)]/70">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-full flex items-center justify-between gap-4">
            {/* Left: SWENA Logo matching ui-pages */}
            <Link
              href="/"
              className="flex items-center gap-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-lg py-1"
              aria-label="SWENA Home"
            >
              <div className="w-8 h-8 rounded-lg bg-[#102D25] flex items-center justify-center text-white font-mono font-bold text-sm tracking-tight shadow-xs">
                S
              </div>
              <span className="font-bold text-lg tracking-tight text-[var(--text-primary)]">
                SWENA
              </span>
            </Link>

            {/* Center: Segmented Navigation Pill matching ui-pages */}
            <nav
              aria-label="Primary Navigation"
              className="hidden md:flex items-center gap-1 bg-[var(--bg-surface-subtle)] p-1 rounded-xl border border-[var(--border-card)]"
            >
              <Link
                href="/dashboard"
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                  pathname?.startsWith("/dashboard")
                    ? "text-[var(--text-primary)] bg-[var(--bg-surface)] shadow-xs font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/70"
                }`}
              >
                {pathname?.startsWith("/dashboard") && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                )}
                <span>Plan a Trip</span>
              </Link>
              <Link
                href="/journeys"
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                  pathname?.startsWith("/journeys")
                    ? "text-[var(--text-primary)] bg-[var(--bg-surface)] shadow-xs font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]/70"
                }`}
              >
                {pathname?.startsWith("/journeys") && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                )}
                <span>Your Journeys</span>
              </Link>
              <span
                title="Media Analyzer is not yet mounted in this release"
                className="px-4 py-1.5 rounded-lg text-sm font-medium text-[var(--text-muted)]/60 cursor-not-allowed"
              >
                Media Analyzer
              </span>
            </nav>

            {/* Right: Theme Toggle, Search pill, and Account Trigger */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle color theme"
                title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                className="p-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                disabled
                title="Global command search is not yet wired"
                className="hidden sm:flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--text-muted)] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-lg opacity-70 cursor-not-allowed"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="font-medium text-[var(--text-primary)]">Search</span>
                <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-[var(--bg-surface-subtle)] rounded border border-[var(--border-default)]">
                  ⌘K
                </kbd>
              </button>

              <div className="relative flex items-center pl-2 border-l border-[var(--border-default)]">
                {user ? (
                  <>
                    <button
                      type="button"
                      aria-expanded={profileOpen}
                      aria-haspopup="true"
                      onClick={() => setProfileOpen((v) => !v)}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    >
                      <div className="w-6 h-6 rounded-full bg-[#102D25] text-white flex items-center justify-center font-mono text-[10px] font-bold">
                        {initials}
                      </div>
                      <div className="hidden sm:flex flex-col text-left">
                        <span className="text-xs font-semibold text-[var(--text-primary)] leading-none truncate max-w-[110px]">
                          {user.name}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--text-muted)] leading-tight">
                          SWENA Account
                        </span>
                      </div>
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${
                          profileOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {profileOpen && (
                      <div
                        role="dialog"
                        aria-label="Account Menu"
                        className="absolute right-0 top-full mt-2 w-72 bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-default)] shadow-xl z-50 p-3 flex flex-col gap-2.5"
                      >
                        <div className="flex items-center justify-between p-2.5 bg-[var(--bg-surface-subtle)] rounded-xl border border-[var(--border-card)]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-[#102D25] text-white flex items-center justify-center font-mono text-xs font-bold shrink-0">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[var(--text-primary)] truncate">
                                {user.name}
                              </p>
                              <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                                {user.email}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label="Close menu"
                            onClick={() => setProfileOpen(false)}
                            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <Link
                          href="/journeys"
                          className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-card)] hover:border-[var(--accent-primary)] transition-colors block"
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <Bookmark className="h-4 w-4 text-[var(--accent-primary)]" />
                            <span className="text-xs font-bold text-[var(--text-primary)]">
                              Your Journeys
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Open saved trip briefs &amp; active jobs
                          </p>
                        </Link>

                        <button
                          type="button"
                          onClick={() => logout()}
                          className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-[var(--cta-primary)] hover:bg-[var(--cta-primary)]/10 transition-colors text-xs font-semibold cursor-pointer"
                        >
                          <LogOut className="h-4 w-4" />
                          <span>Sign out</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => login()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#102D25] text-white text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>Sign in</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </header>
      </>
    );
  }

  const navLinks = [
    { name: "Explore", href: "/#journeys" },
    { name: "Your Journeys", href: "/journeys" },
    { name: "How it works", href: "/#how-it-works" },
    { name: "About", href: "/about" },
    { name: "Contact", href: "/contact" },
  ];

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#B7C9AD] focus:text-[#102D25] focus:font-semibold focus:rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B7C9AD]"
      >
        Skip to main content
      </a>

      <header
        className={`fixed top-0 left-0 right-0 z-40 h-16 sm:h-20 transition-all duration-300 ${
          scrolled
            ? "bg-[var(--bg-canvas)]/95 backdrop-blur-md border-b border-[var(--border-default)] shadow-sm"
            : "bg-[var(--bg-canvas)]/80 backdrop-blur-sm border-b border-[var(--border-card)]/60"
        }`}
      >
        <div className="mx-auto max-w-7xl h-full px-5 sm:px-8 flex items-center justify-between">
          <Link
            href="/"
            className="group flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-lg py-1 px-1.5"
            aria-label="SWENA Home"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-evergreen)] border border-[var(--border-default)] text-[var(--primary-foreground)] transition-colors">
              <Compass className="h-4 w-4" />
            </div>
            <span className="text-lg font-bold tracking-tight text-[var(--text-primary)]">SWENA</span>
          </Link>

          <nav className="hidden lg:flex items-center gap-7" aria-label="Primary Navigation">
            {navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.name}
                  href={link.href}
                  className={`text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-md px-2 py-1 ${
                    isActive
                      ? "text-[var(--text-primary)] font-semibold"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                  aria-current={isActive ? "page" : undefined}
                >
                  {link.name}
                </Link>
              );
            })}
          </nav>

          <div className="hidden lg:flex items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="p-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]">
                  <User className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  <span className="truncate max-w-[120px] font-medium">{user.name}</span>
                </div>
                <button
                  onClick={() => logout()}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] border border-transparent hover:border-[var(--border-default)] transition-colors flex items-center gap-1 cursor-pointer"
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => login()}
                className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1.5 px-2 py-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded-md"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
            )}

            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-lg bg-[var(--cta-primary)] px-4 py-2 text-xs font-semibold text-[var(--cta-primary-text)] hover:bg-[var(--cta-primary-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2"
            >
              Plan my trip
            </Link>
          </div>

          <div className="flex lg:hidden items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center rounded-lg bg-[var(--cta-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--cta-primary-text)] hover:bg-[var(--cta-primary-hover)] transition-colors"
            >
              Plan my trip
            </Link>

            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <button
                  type="button"
                  className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  aria-label="Open mobile navigation menu"
                >
                  <Menu className="h-5 w-5" />
                </button>
              </SheetTrigger>
              <SheetContent
                side="right"
                className="w-72 bg-[var(--bg-canvas)] border-l border-[var(--border-default)] p-6 text-[var(--text-primary)] flex flex-col justify-between"
              >
                <div>
                  <SheetHeader className="text-left pb-6 border-b border-[var(--border-default)]/60">
                    <SheetTitle className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
                      <Compass className="h-4 w-4 text-[var(--accent-primary)]" />
                      <span>SWENA</span>
                    </SheetTitle>
                  </SheetHeader>

                  <nav className="flex flex-col gap-4 mt-8" aria-label="Mobile Navigation">
                    {navLinks.map((link) => (
                      <Link
                        key={link.name}
                        href={link.href}
                        className="text-base font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors py-1"
                        onClick={() => setMobileMenuOpen(false)}
                      >
                        {link.name}
                      </Link>
                    ))}
                  </nav>
                </div>

                <div className="pt-6 border-t border-[var(--border-default)]/60 space-y-4">
                  {user ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
                        <User className="h-4 w-4 text-[var(--accent-primary)]" />
                        <span className="font-medium truncate">{user.name}</span>
                      </div>
                      <button
                        onClick={() => {
                          logout();
                          setMobileMenuOpen(false);
                        }}
                        className="w-full py-2.5 rounded-lg border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        login();
                        setMobileMenuOpen(false);
                      }}
                      className="w-full py-2.5 rounded-lg border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] flex items-center justify-center gap-1.5"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>Sign in with SWENA</span>
                    </button>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </>
  );
}
