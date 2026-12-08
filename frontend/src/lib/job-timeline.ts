import {
  ApiError,
  getJobStatus,
  type JobEvent,
  type JobStatusResponse,
} from "@/lib/api";

const TERMINAL_STATUSES = new Set([
  "SUCCEEDED",
  "FAILED",
  "PARTIAL",
  "CANCELLED",
  "SUPERSEDED",
  "EXECUTION_SUCCEEDED",
  "EXECUTION_FAILED",
  "EXECUTION_PARTIAL",
  "JOB_CANCELLED",
]);

export interface WatchJobOptions {
  jobId: string;
  getToken: () => string | null;
  initialCursor?: string;
  signal?: AbortSignal;
  onSnapshot: (snapshot: JobStatusResponse) => void;
  onEvent: (event: JobEvent) => void;
  onConnectionChange?: (state: "connected" | "reconnecting" | "lost") => void;
}

export async function watchJob({
  jobId,
  getToken,
  initialCursor = "0",
  signal,
  onSnapshot,
  onEvent,
  onConnectionChange,
}: WatchJobOptions): Promise<JobStatusResponse> {
  let cursor = initialCursor;
  const seenSequences = new Set<number>();
  let consecutiveErrors = 0;

  while (!signal?.aborted) {
    try {
      const snapshot = await getJobStatus(getToken(), jobId, cursor, 100);
      consecutiveErrors = 0;
      onConnectionChange?.("connected");

      for (const ev of snapshot.timeline) {
        if (!seenSequences.has(ev.sequence)) {
          seenSequences.add(ev.sequence);
          onEvent(ev);
        }
      }

      onSnapshot(snapshot);

      if (snapshot.next_cursor && snapshot.next_cursor !== cursor) {
        cursor = snapshot.next_cursor;
        // Drain full pages immediately
        if (snapshot.timeline.length >= 100) {
          continue;
        }
      }

      if (TERMINAL_STATUSES.has(snapshot.status.toUpperCase())) {
        return snapshot;
      }

      const waitMs = Math.max(1, snapshot.retry_after_seconds ?? 5) * 1000;
      await sleep(waitMs, signal);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      consecutiveErrors += 1;
      onConnectionChange?.(consecutiveErrors >= 4 ? "lost" : "reconnecting");

      if (
        err instanceof ApiError &&
        ![429, 502, 503, 504].includes(err.status) &&
        err.status !== 0
      ) {
        throw err;
      }

      if (consecutiveErrors > 4) {
        throw err;
      }

      const backoffMs = Math.min(16000, 1000 * 2 ** (consecutiveErrors - 1));
      await sleep(backoffMs, signal);
    }
  }

  throw new DOMException("Aborted", "AbortError");
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
