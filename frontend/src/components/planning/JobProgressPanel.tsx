"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  WifiOff,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  cancelJob,
  submitJobAnswer,
  type JobEvent,
  type JobStatusResponse,
  type PendingQuestion,
} from "@/lib/api";
import { watchJob } from "@/lib/job-timeline";
import { useAuth } from "@/components/providers/AuthProvider";

interface JobProgressPanelProps {
  jobId: string;
  tripId: string;
}

export function JobProgressPanel({ jobId, tripId }: JobProgressPanelProps) {
  const { getToken } = useAuth();
  const [snapshot, setSnapshot] = useState<JobStatusResponse | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [connectionState, setConnectionState] = useState<
    "connected" | "reconnecting" | "lost"
  >("connected");
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [retrySeed, setRetrySeed] = useState(0);

  const cursorKey = `swena-job-cursor:${jobId}`;
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    const savedCursor =
      typeof window !== "undefined"
        ? localStorage.getItem(cursorKey) ?? "0"
        : "0";

    watchJob({
      jobId,
      getToken,
      initialCursor: savedCursor,
      signal: controller.signal,
      onConnectionChange: setConnectionState,
      onEvent: (ev) => {
        setEvents((prev) => {
          if (prev.some((p) => p.sequence === ev.sequence)) return prev;
          return [...prev, ev].sort((a, b) => a.sequence - b.sequence);
        });
        if (typeof window !== "undefined") {
          localStorage.setItem(cursorKey, String(ev.sequence));
        }
      },
      onSnapshot: (snap) => {
        setError(null);
        setSnapshot(snap);
      },
    }).catch((err) => {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "Lost connection to planning job"
      );
    });

    return () => {
      controller.abort();
    };
  }, [jobId, getToken, cursorKey, retrySeed]);

  const handleCancel = async () => {
    setCancelling(true);
    try {
      const res = await cancelJob(getToken(), jobId);
      setSnapshot((prev) => (prev ? { ...prev, status: res.status } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel job");
    } finally {
      setCancelling(false);
    }
  };

  const statusUpper = (snapshot?.status ?? "PENDING").toUpperCase();
  const isWaitingUser = statusUpper === "WAITING_USER";
  const isTerminal = [
    "SUCCEEDED",
    "FAILED",
    "PARTIAL",
    "CANCELLED",
    "SUPERSEDED",
    "EXECUTION_SUCCEEDED",
    "EXECUTION_FAILED",
    "EXECUTION_PARTIAL",
    "JOB_CANCELLED",
  ].includes(statusUpper);

  const isPublished =
    statusUpper === "SUCCEEDED" ||
    statusUpper === "PARTIAL" ||
    statusUpper === "EXECUTION_SUCCEEDED" ||
    statusUpper === "EXECUTION_PARTIAL" ||
    events.some((e) => e.event_type === "PROPOSAL_PUBLISHED");

  return (
    <div className="space-y-6">
      {/* Top Session Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-semibold tracking-tight text-evergreen">
            Planning Corridor
          </h2>
          <span className="rounded border border-border bg-surface px-2.5 py-0.5 font-mono text-xs text-text-muted">
            ID: {jobId.slice(0, 12)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-card px-3 py-1 font-mono text-xs text-evergreen">
            <span className="h-2 w-2 rounded-full bg-success" />
            {statusUpper}
          </span>

          {connectionState === "reconnecting" && (
            <span className="inline-flex items-center gap-1.5 rounded-[10px] bg-amber-wash px-3 py-1.5 text-xs font-medium text-amber-notice">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              Reconnecting
            </span>
          )}
          {connectionState === "lost" && (
            <button
              type="button"
              onClick={() => setRetrySeed((s) => s + 1)}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-error/40 bg-error/10 px-3 py-1.5 text-xs font-medium text-error"
            >
              <WifiOff className="h-3.5 w-3.5" />
              Connection lost — Retry
            </button>
          )}
          {!isTerminal && (
            <button
              type="button"
              onClick={() => void handleCancel()}
              disabled={cancelling}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-border bg-surface-card px-3.5 text-xs font-medium text-evergreen hover:bg-surface disabled:opacity-50"
            >
              <XCircle className="h-4 w-4" />
              {cancelling ? "Cancelling..." : "Request cancellation"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[12px] border border-error/30 bg-error/10 px-4 py-3 text-sm text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setRetrySeed((s) => s + 1)}
            className="font-medium underline"
          >
            Retry
          </button>
        </div>
      )}

      {isWaitingUser && snapshot?.pending_questions?.length ? (
        <div className="space-y-4">
          {snapshot.pending_questions.map((q) => (
            <QuestionCard
              key={`${q.question_id}-${q.context_version}`}
              jobId={jobId}
              question={q}
              onAnswered={() => setRetrySeed((s) => s + 1)}
            />
          ))}
        </div>
      ) : null}

      {isPublished && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-success/30 bg-success/10 p-5">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-success">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>Proposal ready for review.</span>
          </div>
          <Link
            href={`/trips/${tripId}`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-evergreen px-5 text-sm font-semibold text-on-evergreen hover:opacity-90"
          >
            <span>Open itinerary</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      )}

      {/* Activity Stream + Developing Results Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between border-b border-border-card pb-3">
            <div>
              <h3 className="text-base font-semibold text-evergreen">
                Activity stream
              </h3>
              <p className="text-xs text-text-muted">
                Real-time verification of local assets and physical route
                conditions
              </p>
            </div>
            <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 font-mono text-[11px] text-text-muted tabular-nums">
              {events.length} events
            </span>
          </div>

          {events.length === 0 ? (
            <div className="flex items-center gap-2 py-4 text-sm text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>
                {snapshot?.stage
                  ? `Current stage: ${snapshot.stage}`
                  : "Waiting for worker milestones..."}
              </span>
            </div>
          ) : (
            <ol className="space-y-2.5">
              {events.map((ev) => (
                <li
                  key={`${ev.id}-${ev.sequence}`}
                  className="flex items-start justify-between gap-4 rounded-[12px] border border-border-card bg-surface/50 px-4 py-3 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
                    <div>
                      <p className="font-semibold text-evergreen">
                        {ev.event_type}
                      </p>
                      {Object.keys(ev.safe_payload).length > 0 && (
                        <p className="mt-0.5 font-mono text-[11px] text-text-muted">
                          {JSON.stringify(ev.safe_payload)}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
                    #{ev.sequence}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <aside className="space-y-4 lg:col-span-5">
          <div className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-evergreen">
                Developing results
              </h3>
              <span className="rounded border border-border bg-surface px-2 py-0.5 font-mono text-[10px] text-text-muted">
                Provisional · Subject to review
              </span>
            </div>
            <p className="text-xs text-text-muted">
              Assembled live from committed worker milestones. Only verified
              outputs are shown here.
            </p>
            <div className="rounded-xl border border-border-card bg-surface/50 p-3.5 font-mono text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-text-muted">Stage</span>
                <span className="font-medium text-evergreen">
                  {snapshot?.stage ?? statusUpper}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Retry interval</span>
                <span className="font-medium text-evergreen tabular-nums">
                  {snapshot?.retry_after_seconds ?? 5}s
                </span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function QuestionCard({
  jobId,
  question,
  onAnswered,
}: {
  jobId: string;
  question: PendingQuestion;
  onAnswered: () => void;
}) {
  const { getToken } = useAuth();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selected, setSelected] = useState(question.options?.[0] ?? "");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      let answer:
        | { start_date: string; end_date: string }
        | { selected: string }
        | { text: string };

      if (question.question_type === "date_range") {
        answer = { start_date: startDate, end_date: endDate };
      } else if (question.question_type === "choice") {
        answer = { selected };
      } else {
        answer = { text };
      }

      await submitJobAnswer(getToken(), jobId, {
        question_id: question.question_id,
        expected_context_version: question.context_version,
        answer,
      });
      onAnswered();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("This question is stale. Refreshing the latest context...");
        onAnswered();
      } else {
        setError(err instanceof Error ? err.message : "Failed to submit answer");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-[16px] border border-border-card bg-surface-card p-6 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded bg-surface px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-evergreen">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-notice" />
          REQUIRED USER DECISION
        </span>
        <span className="font-mono text-xs text-text-muted tabular-nums">
          Context v{question.context_version}
        </span>
      </div>

      <h3 className="text-xl font-semibold text-evergreen">
        {question.prompt}
      </h3>

      {question.question_type === "date_range" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`start-${question.question_id}`}
              className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
            >
              Start date
            </label>
            <input
              id={`start-${question.question_id}`}
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-[10px] border border-border bg-surface/60 px-3 text-sm text-evergreen"
            />
          </div>
          <div>
            <label
              htmlFor={`end-${question.question_id}`}
              className="block text-xs font-semibold uppercase tracking-wider text-evergreen"
            >
              End date
            </label>
            <input
              id={`end-${question.question_id}`}
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] rounded-[10px] border border-border bg-surface/60 px-3 text-sm text-evergreen"
            />
          </div>
        </div>
      )}

      {question.question_type === "choice" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(question.options ?? []).map((opt) => (
            <label
              key={opt}
              className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[12px] border border-border bg-surface/50 p-3.5 text-sm font-medium text-evergreen hover:bg-surface"
            >
              <input
                type="radio"
                name={`choice-${question.question_id}`}
                value={opt}
                checked={selected === opt}
                onChange={() => setSelected(opt)}
              />
              <span>{opt}</span>
            </label>
          ))}
        </div>
      )}

      {question.question_type !== "date_range" &&
        question.question_type !== "choice" && (
          <input
            id={`text-${question.question_id}`}
            type="text"
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Enter your response..."
            className="w-full min-h-[44px] rounded-[10px] border border-border bg-surface/60 px-3.5 text-sm text-evergreen"
          />
        )}

      {error && <p className="text-xs text-error">{error}</p>}

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-evergreen px-5 text-sm font-semibold text-on-evergreen hover:opacity-90 disabled:opacity-50"
        >
          <span>{submitting ? "Submitting..." : "Confirm selection & continue"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
