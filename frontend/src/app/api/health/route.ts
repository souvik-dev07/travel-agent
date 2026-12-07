import { NextResponse } from "next/server";

import { backendBaseUrl } from "@/lib/backend-api";
import { sanitizeItineraryModelStatus } from "@/lib/modelStatus";

export async function GET() {
  try {
    const response = await fetch(`${backendBaseUrl()}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    const payload = response.ok ? await response.json().catch(() => null) : null;
    const itineraryModel =
      payload && typeof payload === "object"
        ? sanitizeItineraryModelStatus((payload as { itinerary_model?: unknown }).itinerary_model)
        : null;
    return NextResponse.json(
      {
        status: response.ok ? "connected" : "offline",
        itinerary_model: itineraryModel,
      },
      { status: response.ok ? 200 : 503 }
    );
  } catch {
    return NextResponse.json({ status: "offline", itinerary_model: null }, { status: 503 });
  }
}
