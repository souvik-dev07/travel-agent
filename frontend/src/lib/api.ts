import { z } from "zod";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:8000";

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export const DestinationPointSchema = z.object({
  name: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  stay_days: z.number().int().min(1).optional(),
  is_must_visit: z.boolean().optional(),
});

export const MoneySchema = z.object({
  amount: z.union([z.number(), z.string()]),
  currency: z.string().default("INR"),
});

export const TripBriefSchema = z.object({
  origin_name: z.string().min(1),
  origin_lat: z.number().min(-90).max(90),
  origin_lng: z.number().min(-180).max(180),
  destinations: z.array(DestinationPointSchema).min(1),
  start_date: z.string().nullable().optional(),
  end_date: z.string().nullable().optional(),
  timezone: z.string().default("Asia/Kolkata"),
  adults: z.number().int().min(1).default(1),
  rooms: z.number().int().min(1).default(1),
  target_budget: MoneySchema.nullable().optional(),
  preferred_modes: z.array(z.string()).optional(),
  traveler_preferences: z.record(z.string(), z.unknown()).optional(),
  must_visit_places: z.array(z.string()).optional(),
  dietary_preferences: z.array(z.string()).optional(),
  accessibility_requirements: z.array(z.string()).optional(),
  hard_constraints: z.array(z.string()).optional(),
});

export type TripBrief = z.infer<typeof TripBriefSchema>;

export const TripResponseSchema = z.object({
  id: z.string(),
  owner_id: z.string().optional(),
  current_version: z.number().int().default(1),
  state: z.string().optional(),
  status: z.string().nullable().optional(),
  brief: TripBriefSchema.passthrough().nullable().optional(),
  current_route_id: z.string().nullable().optional(),
});

export type TripResponse = z.infer<typeof TripResponseSchema>;

export const TripListItemSchema = z.object({
  trip_id: z.string(),
  display_label: z.string(),
  updated_at: z.string(),
  current_version: z.number().int(),
  state: z.string(),
  resumable_job_id: z.string().nullable().optional(),
  resumable_job_status: z.string().nullable().optional(),
  latest_job_status: z.string().nullable().optional(),
  has_published_itinerary: z.boolean().default(false),
});

export type TripListItem = z.infer<typeof TripListItemSchema>;

export const TripListResponseSchema = z.object({
  items: z.array(TripListItemSchema),
  total: z.number().int().optional(),
  limit: z.number().int().optional(),
  offset: z.number().int().optional(),
  has_more: z.boolean().optional(),
});

export type TripListResponse = z.infer<typeof TripListResponseSchema>;

export const AcceptedPlanResponseSchema = z.object({
  job_id: z.string(),
  status: z.string(),
  status_url: z.string().optional(),
});

export type AcceptedPlanResponse = z.infer<typeof AcceptedPlanResponseSchema>;

export const PendingQuestionSchema = z.object({
  question_id: z.string(),
  prompt: z.string(),
  question_type: z.enum(["date_range", "choice", "text"]).or(z.string()),
  context_version: z.number().int(),
  options: z.array(z.string()).optional(),
  validation_rules: z.record(z.string(), z.unknown()).optional(),
});

export type PendingQuestion = z.infer<typeof PendingQuestionSchema>;

export const JobEventSchema = z.object({
  id: z.string(),
  sequence: z.number().int(),
  event_type: z.string(),
  timestamp: z.string(),
  safe_payload: z.record(z.string(), z.unknown()).optional().default({}),
});

export type JobEvent = z.infer<typeof JobEventSchema>;

export const JobStatusResponseSchema = z.object({
  job_id: z.string(),
  trip_id: z.string().nullable().optional(),
  status: z.string(),
  stage: z.string().nullable().optional(),
  retry_after_seconds: z.number().optional(),
  next_cursor: z.string().nullable().optional(),
  pending_questions: z.array(PendingQuestionSchema).optional().default([]),
  timeline: z.array(JobEventSchema).optional().default([]),
  result_ref: z
    .object({
      trip_id: z.string().optional(),
      route_id: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  error_message: z.string().nullable().optional(),
});

export type JobStatusResponse = z.infer<typeof JobStatusResponseSchema>;

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has("Content-Type") && rest.body) {
    reqHeaders.set("Content-Type", "application/json");
  }
  if (token) {
    reqHeaders.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: reqHeaders,
    credentials: "include",
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const message =
      typeof data === "object" && data !== null && "detail" in data
        ? typeof (data as { detail: unknown }).detail === "string"
          ? (data as { detail: string }).detail
          : `Request failed (${res.status})`
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, message, data);
  }

  return data as T;
}

export async function listTrips(
  token: string | null,
  limit = 20,
  offset = 0
): Promise<TripListResponse> {
  const data = await requestJson<unknown>(
    `/api/v1/trips?limit=${limit}&offset=${offset}`,
    { token }
  );
  return TripListResponseSchema.parse(data);
}

export async function createTrip(
  token: string | null,
  brief: TripBrief
): Promise<TripResponse> {
  const data = await requestJson<unknown>("/api/v1/trips", {
    method: "POST",
    token,
    body: JSON.stringify({ brief }),
  });
  return TripResponseSchema.parse(data);
}

export async function getTrip(
  token: string | null,
  tripId: string
): Promise<TripResponse> {
  const data = await requestJson<unknown>(`/api/v1/trips/${tripId}`, {
    token,
  });
  return TripResponseSchema.parse(data);
}

export async function updateTripBrief(
  token: string | null,
  tripId: string,
  brief: TripBrief,
  expectedBaseVersion: number,
  commandId: string
): Promise<TripResponse> {
  const data = await requestJson<unknown>(`/api/v1/trips/${tripId}/brief`, {
    method: "POST",
    token,
    body: JSON.stringify({
      brief,
      expected_base_version: expectedBaseVersion,
      command_id: commandId,
    }),
  });
  return TripResponseSchema.parse(data);
}

export async function startTripPlan(
  token: string | null,
  tripId: string,
  idempotencyKey: string
): Promise<AcceptedPlanResponse> {
  const data = await requestJson<unknown>(`/api/v1/trips/${tripId}/plans`, {
    method: "POST",
    token,
    headers: {
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ workflow: "TRAVEL" }),
  });
  return AcceptedPlanResponseSchema.parse(data);
}

export async function getJobStatus(
  token: string | null,
  jobId: string,
  cursor = "0",
  limit = 100
): Promise<JobStatusResponse> {
  const data = await requestJson<unknown>(
    `/api/v1/jobs/${jobId}?cursor=${encodeURIComponent(cursor)}&limit=${limit}`,
    { token }
  );
  return JobStatusResponseSchema.parse(data);
}

export async function submitJobAnswer(
  token: string | null,
  jobId: string,
  payload: {
    question_id: string;
    expected_context_version: number;
    answer:
      | { start_date: string; end_date: string }
      | { selected: string }
      | { text: string };
  }
): Promise<{ is_duplicate?: boolean; status?: string }> {
  return requestJson(`/api/v1/jobs/${jobId}/responses`, {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export async function cancelJob(
  token: string | null,
  jobId: string
): Promise<{ status: string; cancelled: boolean }> {
  return requestJson(`/api/v1/jobs/${jobId}/cancel`, {
    method: "POST",
    token,
    body: JSON.stringify({}),
  });
}

export async function getTripItinerary(
  token: string | null,
  tripId: string
): Promise<Record<string, unknown>> {
  return requestJson(`/api/v1/trips/${tripId}/itinerary`, { token });
}

export async function getTripWeather(
  token: string | null,
  tripId: string
): Promise<Record<string, unknown>> {
  return requestJson(`/api/v1/trips/${tripId}/weather`, { token });
}

export async function solveRoute(
  token: string | null,
  body: Record<string, unknown>,
  idempotencyKey?: string
): Promise<{ job_id: string; route_id?: string; status: string }> {
  return requestJson("/api/v1/optimization/routes", {
    method: "POST",
    token,
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    body: JSON.stringify(body),
  });
}

export async function getRoute(
  token: string | null,
  routeId: string
): Promise<Record<string, unknown>> {
  return requestJson(`/api/v1/optimization/routes/${routeId}`, { token });
}

export async function getRouteMap(
  token: string | null,
  routeId: string
): Promise<Record<string, unknown>> {
  return requestJson(`/api/v1/optimization/routes/${routeId}/map`, { token });
}

export async function getRouteVersions(
  token: string | null,
  routeId: string
): Promise<Record<string, unknown>> {
  return requestJson(`/api/v1/optimization/routes/${routeId}/versions`, {
    token,
  });
}

export async function replanRoute(
  token: string | null,
  routeId: string,
  body: Record<string, unknown>,
  idempotencyKey?: string
): Promise<{ job_id: string; route_id?: string; status: string }> {
  return requestJson(`/api/v1/optimization/routes/${routeId}/replans`, {
    method: "POST",
    token,
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    body: JSON.stringify(body),
  });
}

export async function submitContactInquiry(body: {
  name: string;
  email: string;
  inquiry_type: string;
  corridor?: string | null;
  message: string;
}): Promise<{ id?: string; status?: string; message?: string }> {
  return requestJson("/api/v1/support/inquiries", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
