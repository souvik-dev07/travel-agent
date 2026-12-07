import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";

function extractSwenaSessionToken(cookieHeader: string): string | null {
  const match = cookieHeader.match(/(^|;\s*)swena_session=([^;]*)/);
  const raw = match ? decodeURIComponent(match[2]).trim() : "";
  return raw || null;
}

function decodeSwenaSessionUser(
  sessionToken: string
): { id: string; name: string; email: string; auth_mode: string } | null {
  try {
    let payload: Record<string, unknown> = {};
    if (sessionToken.includes(".")) {
      const parts = sessionToken.split(".");
      if (parts.length < 2) return null;
      payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf-8"));
    } else {
      payload = JSON.parse(Buffer.from(sessionToken, "base64url").toString("utf-8"));
    }

    const exp = payload.exp;
    if (typeof exp === "number" && exp * 1000 < Date.now()) {
      return null;
    }

    const sub = typeof payload.sub === "string" ? payload.sub : "";
    if (!sub) return null;

    return {
      id: sub,
      name: (typeof payload.name === "string" && payload.name) || "Karnataka Explorer",
      email: (typeof payload.email === "string" && payload.email) || "traveler@swena.internal",
      auth_mode: "swyra_cookie",
    };
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const swenaSessionToken = extractSwenaSessionToken(request.headers.get("cookie") || "");

  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session) {
      return NextResponse.json({
        user: {
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          auth_mode: "better_auth",
        },
        token: swenaSessionToken,
      });
    }
  } catch {
    // Fall back to SWYRA cookie inspection when local Better Auth DB is unreachable
  }

  if (swenaSessionToken) {
    const swyraUser = decodeSwenaSessionUser(swenaSessionToken);
    if (swyraUser) {
      return NextResponse.json({
        user: swyraUser,
        token: swenaSessionToken,
      });
    }
  }

  return NextResponse.json({ user: null, token: null });
}
