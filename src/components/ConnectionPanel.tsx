"use client";

import { useCallback, useEffect, useState } from "react";

interface Step {
  name: string;
  ok: boolean;
  skipped?: boolean;
  ms: number;
  detail: string;
  hint?: string;
}

interface CheckResult {
  live: boolean;
  demoMode: boolean;
  authMode: string;
  steps: Step[];
  summary: string;
  totalMs: number;
}

function Icon({ step }: { step: Step }) {
  if (step.skipped) {
    return <span className="text-ink-500">○</span>;
  }
  return step.ok ? (
    <span className="text-bull-400">✓</span>
  ) : (
    <span className="text-bear-400">✕</span>
  );
}

/**
 * Walks the real Groww connection end to end and shows exactly where it
 * breaks. This is the first thing to run after putting credentials in
 * .env.local.
 */
export default function ConnectionPanel({ auto = false }: { auto?: boolean }) {
  const [result, setResult] = useState<CheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/groww-check", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? "Check failed");
      setResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (auto) void run();
  }, [auto, run]);

  return (
    <section className="rounded-xl border border-ink-800 bg-ink-900">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Groww connection</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-500">
            Checks your credentials, mints a token, and pulls a real price and
            candle series. Run this after editing{" "}
            <code className="rounded bg-ink-950 px-1">.env.local</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={loading}
          className="rounded-lg bg-accent-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-accent-400 disabled:opacity-50"
        >
          {loading ? "Testing…" : "Test connection"}
        </button>
      </div>

      {error && (
        <p className="border-t border-bear-500/20 bg-bear-500/10 px-4 py-2.5 text-xs text-bear-400">
          {error}
        </p>
      )}

      {result && (
        <div className="border-t border-ink-800">
          <div
            className={`px-4 py-3 text-xs ${
              result.live
                ? "bg-bull-500/10 text-bull-400"
                : "bg-amber-500/10 text-amber-300"
            }`}
          >
            <strong className="font-semibold">
              {result.live ? "Live market data" : "Not live"}
            </strong>{" "}
            — {result.summary}
          </div>

          <ul className="divide-y divide-ink-800">
            {result.steps.map((step, i) => (
              <li key={i} className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 w-3 shrink-0 text-center text-sm">
                    <Icon step={step} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-xs font-medium text-ink-100">
                        {step.name}
                      </span>
                      {step.ms > 0 && (
                        <span className="nums text-[10px] text-ink-500">
                          {step.ms}ms
                        </span>
                      )}
                    </div>
                    <p
                      className={`mt-0.5 break-words text-[11px] leading-relaxed ${
                        step.ok ? "text-ink-300" : "text-ink-300"
                      }`}
                    >
                      {step.detail}
                    </p>
                    {step.hint && (
                      <p className="mt-1.5 rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-[11px] leading-relaxed text-amber-300">
                        {step.hint}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <p className="border-t border-ink-800 px-4 py-2 text-[10px] text-ink-500">
            Completed in {result.totalMs}ms · auth mode:{" "}
            <code className="rounded bg-ink-950 px-1">{result.authMode}</code>
            {!result.live &&
              " · restart the server after changing .env.local — env files are read once at startup"}
          </p>
        </div>
      )}
    </section>
  );
}
