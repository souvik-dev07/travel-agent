"use client";

import { useState } from "react";
import { Clock, Compass, Handshake } from "lucide-react";
import { submitContactInquiry } from "@/lib/api";
import { cn } from "@/lib/utils";

const TOPICS = [
  "General inquiry",
  "Route & terrain data",
  "Trip planning feedback",
  "Partnerships",
];

export default function ContactPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState(TOPICS[0]);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await submitContactInquiry({
        name,
        email,
        inquiry_type: topic,
        message,
      });
      setSubmitted(true);
      setName("");
      setEmail("");
      setMessage("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit inquiry"
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-12">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
        {/* Left Column */}
        <div className="space-y-6 lg:col-span-5">
          <div>
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-tomato">
              CONTACT
            </span>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight text-evergreen sm:text-5xl">
              Get in touch.
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-text-muted sm:text-base">
              Have questions about SWENA, route data, or travel planning? Send
              us a message and our team will get back to you.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex items-start gap-4 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-evergreen">
                <Compass className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-evergreen">
                  Route &amp; Corridor Feedback
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-text-muted">
                  Notice changes in mountain pass statuses, seasonal openings,
                  or pavement conditions? Let us know so we can update regional
                  route baselines.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-evergreen">
                <Handshake className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-evergreen">
                  Partnerships &amp; Field Research
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-text-muted">
                  We collaborate with alpine research teams, local transit
                  guides, and geospatial organizations across the Himalayas and
                  Western Ghats.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 rounded-[16px] border border-border-card bg-surface-card p-5 shadow-xs">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-evergreen">
                <Clock className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-evergreen">
                  Direct Assistance
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-text-muted">
                  Need personalized itinerary guidance or experiencing issues
                  with our trip generation tools? Our support team is here to
                  assist.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Form */}
        <div className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs sm:p-8 lg:col-span-7">
          <div className="border-b border-border-card pb-4">
            <h2 className="text-xl font-semibold text-evergreen">
              Send a message
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Please provide your details below and we will route your inquiry
              directly.
            </p>
          </div>

          {submitted ? (
            <div className="mt-6 rounded-[12px] border border-success/30 bg-success/10 p-4 text-sm text-success">
              Your inquiry has been logged. Thank you for reaching out.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              <div>
                <label
                  htmlFor="name"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen"
                >
                  YOUR NAME <span className="text-tomato">*</span>
                </label>
                <input
                  id="name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Rohan Mehta"
                  className="mt-1.5 w-full min-h-[44px] rounded-[10px] border border-border bg-bg/60 px-3.5 text-sm text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="email"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen"
                >
                  EMAIL ADDRESS <span className="text-tomato">*</span>
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="rohan.mehta@example.com"
                  className="mt-1.5 w-full min-h-[44px] rounded-[10px] border border-border bg-bg/60 px-3.5 text-sm text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none"
                />
              </div>

              <div>
                <span className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen">
                  TOPIC <span className="text-tomato">*</span>
                </span>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {TOPICS.map((t) => (
                    <label
                      key={t}
                      className={cn(
                        "flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[10px] border px-3.5 text-xs font-medium transition-colors",
                        topic === t
                          ? "border-evergreen bg-surface text-evergreen"
                          : "border-border bg-bg/60 text-text-muted hover:bg-surface"
                      )}
                    >
                      <input
                        type="radio"
                        name="topic"
                        value={t}
                        checked={topic === t}
                        onChange={() => setTopic(t)}
                      />
                      <span>{t}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="message"
                    className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen"
                  >
                    MESSAGE <span className="text-tomato">*</span>
                  </label>
                  <span className="font-mono text-[11px] text-text-muted tabular-nums">
                    {message.length} / 1200
                  </span>
                </div>
                <textarea
                  id="message"
                  rows={4}
                  maxLength={1200}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Inquiring about seasonal route road status between Manali and Padum via Shinku La."
                  className="mt-1.5 w-full rounded-[10px] border border-border bg-bg/60 p-3.5 text-sm text-evergreen focus:border-evergreen focus:bg-surface-card focus:outline-none"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-error/30 bg-error/10 px-4 py-3 text-xs text-error"
                >
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] items-center rounded-[10px] bg-evergreen px-6 font-mono text-xs font-semibold uppercase tracking-wider text-on-evergreen hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? "SENDING..." : "SEND MESSAGE"}
                </button>
                <span className="font-mono text-[11px] text-text-muted">
                  Response sent via verified email
                </span>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
