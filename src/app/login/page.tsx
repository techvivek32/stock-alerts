"use client";

import { useCallback, useEffect, useState } from "react";

interface AuthStatus {
  mongoOk: boolean;
  secretConfigured: boolean;
  userCount: number;
  connection: { host: string; db: string };
  error?: string;
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatus | null>(null);

  useEffect(() => {
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          throw new Error(data.error ?? "Sign in failed");
        }

        // Full navigation so the server re-reads the new session cookie.
        const next = new URLSearchParams(window.location.search).get("next");
        window.location.href = next && next.startsWith("/") ? next : "/";
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      }
    },
    [email, password],
  );

  const setupProblem =
    status && !status.mongoOk
      ? "MongoDB is unreachable. Start the MongoDB service, then reload."
      : status && !status.secretConfigured
        ? "SESSION_SECRET is missing from .env.local. Run: npm run seed:admin"
        : status && status.userCount === 0
          ? "No account exists yet. Run: npm run seed:admin"
          : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-7 flex items-center gap-3">
          <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="#161b27" />
            <path
              d="M10 44 L24 30 L34 38 L54 18"
              fill="none"
              stroke="#22c55e"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="54" cy="18" r="6" fill="#22c55e" />
          </svg>
          <div>
            <h1 className="text-lg font-bold tracking-tight">Stock Alert</h1>
            <p className="text-xs text-ink-500">Sign in to the dashboard</p>
          </div>
        </div>

        {setupProblem && (
          <div className="mb-4 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-300">
            {setupProblem}
          </div>
        )}

        <form
          onSubmit={submit}
          className="space-y-4 rounded-xl border border-ink-800 bg-ink-900 p-5"
        >
          <label className="block">
            <span className="text-xs font-medium text-ink-300">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
              autoFocus
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2.5 text-sm outline-none transition placeholder:text-ink-500 focus:border-accent-500"
            />
          </label>

          <label className="block">
            <span className="text-xs font-medium text-ink-300">Password</span>
            <div className="relative mt-1.5">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                className="w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2.5 pr-16 text-sm outline-none transition focus:border-accent-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-[11px] text-ink-500 transition hover:text-ink-300"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </label>

          {error && (
            <p className="rounded-lg border border-bear-500/30 bg-bear-500/10 px-3 py-2 text-xs text-bear-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-ink-500">
          This dashboard reads market data and sends alerts. It cannot place
          orders on any trading account.
        </p>

        {status?.connection && (
          <p className="mt-2 text-center text-[10px] text-ink-500">
            {status.mongoOk ? "Connected to" : "Trying"} {status.connection.host}
            {" / "}
            {status.connection.db}
          </p>
        )}
      </div>
    </main>
  );
}
