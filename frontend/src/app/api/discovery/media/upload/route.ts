import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { backendBaseUrl } from "@/lib/backend-api";

export async function POST(request: Request) {
  const token = (await cookies()).get("swena_session")?.value;
  const localAuthBypass =
    process.env.NODE_ENV === "development" && process.env.LOCAL_AUTH_BYPASS === "true";
  if (!token && !localAuthBypass) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ detail: "Invalid multipart form upload." }, { status: 400 });
  }

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  try {
    const response = await fetch(`${backendBaseUrl()}/api/v1/discovery/media/upload`, {
      method: "POST",
      headers,
      body: formData,
      cache: "no-store",
    });

    const responseText = await response.text();
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        return NextResponse.json(JSON.parse(responseText), { status: response.status });
      } catch {
        return NextResponse.json(
          { detail: "Backend returned an invalid JSON response." },
          { status: 502 }
        );
      }
    }
    return NextResponse.json(
      { detail: responseText || "Unexpected backend response." },
      { status: response.status }
    );
  } catch {
    return NextResponse.json(
      { detail: "Backend is temporarily unavailable." },
      { status: 503 }
    );
  }
}
