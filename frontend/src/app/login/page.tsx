"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/AuthProvider";

export default function LoginPage() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const dummyUser = {
        id: "demo-traveler",
        email: email.trim() || "traveler@swena.local",
        name: "Demo Traveler",
        access_token: "dummy-dev-token",
      };
      localStorage.setItem("swena-dummy-user", JSON.stringify(dummyUser));
      await refresh();
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-16 sm:px-6">
      <div className="rounded-[16px] border border-border-subtle bg-surface-card p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight text-evergreen">
          Sign in to SWENA
        </h1>
        <p className="mt-2 text-sm text-text-muted">
          Access your saved trip briefs, active planning jobs, and published
          corridor itineraries.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-text"
            >
              Email address
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="traveler@example.com"
              className="mt-1.5 w-full min-h-[44px] rounded-[10px] border border-border bg-bg px-3.5 text-sm text-text placeholder:text-text-muted focus:border-evergreen focus:outline-none focus:ring-2 focus:ring-evergreen/20"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[10px] border border-error/30 bg-error/10 px-3.5 py-2.5 text-sm text-error"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-[10px] bg-tomato px-4 text-sm font-semibold text-on-tomato hover:opacity-95 disabled:opacity-50 transition-opacity"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
