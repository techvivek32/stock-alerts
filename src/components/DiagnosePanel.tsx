"use client";

import { useState } from "react";

interface Diagnosis {
  interval: string;
  minAgree: number;
  watchlistCount: number;
  evaluated: number;
  tooShort: number;
  strategies: {
    key: string;
    name: string;
    buy: number;
    sell: number;
    neutral: number;
    triggers: number;
    topReasons: { reason: string; count: number }[];
  }[];
  consensus: {
    wouldSignal: number;
    belowMinAgree: number;
    noFreshTrigger: number;
    conflicting: number;
    candidates: {
      symbol: string;
      side: string;
      agree: number;
      confidence: number;
      trigger: string | null;
    }[];
  };
  errors: string[];
}

function Bar({
  buy,
  sell,
  neutral,
}: {
  buy: number;
  sell: number;
  neutral: number;
}) {
  const total = Math.max(1, buy + sell + neutral);
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-ink-800">
      <div
        className="bg-bull-500"
        style={{ width: `${(buy / total) * 100}%` }}
      />
      <div
        className="bg-bear-500"
        style={{ width: `${(sell / total) * 100}%` }}
      />
    </div>
  );
}

/**
 * Explains the current state of the watchlist without acting on it. The usual
 * reason for silence is that nothing has triggered yet, and seeing that
 * spelled out is more useful than guessing.
 */
export default function DiagnosePanel() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Diagnosis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/diagnose", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? "Failed");
      setData(json);
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-ink-800 bg-ink-900">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Why am I not getting alerts?</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-500">
            Checks every stock on the watchlist right now and shows how each
            strategy voted, without creating any signals.
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={loading}
          className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-300 transition hover:border-ink-500 hover:text-ink-100 disabled:opacity-50"
        >
          {loading ? "Checking…" : "Explain current state"}
        </button>
        {data && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="text-xs text-ink-500 transition hover:text-ink-300"
          >
            {open ? "Hide" : "Show"}
          </button>
        )}
      </div>

      {error && (
        <p className="border-t border-bear-500/20 bg-bear-500/10 px-4 py-2.5 text-xs text-bear-400">
          {error}
        </p>
      )}

      {open && data && (
        <div className="border-t border-ink-800 px-4 py-4">
          <p className="nums text-xs text-ink-300">
            {data.evaluated} of {data.watchlistCount} stocks evaluated on{" "}
            <strong>{data.interval}</strong> candles, needing{" "}
            <strong>{data.minAgree}</strong> strategies to agree.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            {[
              {
                label: "Would signal now",
                value: data.consensus.wouldSignal,
                tone: "text-bull-400",
                hint: "a fresh trigger with enough agreement",
              },
              {
                label: "No fresh trigger",
                value: data.consensus.noFreshTrigger,
                tone: "text-ink-300",
                hint: "trend already in place, nothing new fired",
              },
              {
                label: "Strategies disagree",
                value: data.consensus.conflicting,
                tone: "text-amber-400",
                hint: "votes on both sides, deliberately skipped",
              },
              {
                label: "Below agreement bar",
                value: data.consensus.belowMinAgree,
                tone: "text-ink-300",
                hint: `fewer than ${data.minAgree} agreed`,
              },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-lg border border-ink-800 bg-ink-950/50 p-3"
              >
                <div className="text-[10px] uppercase tracking-wider text-ink-500">
                  {s.label}
                </div>
                <div className={`nums mt-1 text-xl font-bold ${s.tone}`}>
                  {s.value}
                </div>
                <div className="mt-0.5 text-[10px] leading-snug text-ink-500">
                  {s.hint}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 space-y-3">
            {data.strategies.map((s) => (
              <div
                key={s.key}
                className="rounded-lg border border-ink-800 bg-ink-950/50 p-3"
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-xs font-semibold">{s.name}</span>
                  <span className="nums ml-auto text-[11px] text-ink-500">
                    <span className="text-bull-400">{s.buy} buy</span> ·{" "}
                    <span className="text-bear-400">{s.sell} sell</span> ·{" "}
                    {s.neutral} neutral ·{" "}
                    <span className="text-accent-400">
                      {s.triggers} fresh trigger{s.triggers === 1 ? "" : "s"}
                    </span>
                  </span>
                </div>
                <div className="mt-2">
                  <Bar buy={s.buy} sell={s.sell} neutral={s.neutral} />
                </div>
                {s.topReasons.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[11px] text-ink-500">
                    {s.topReasons.map((r, i) => (
                      <li key={i}>
                        <span className="nums text-ink-300">{r.count}×</span>{" "}
                        {r.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          {data.consensus.candidates.length > 0 && (
            <div className="mt-5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-500">
                Clearing the bar right now
              </h4>
              <div className="mt-2 flex flex-wrap gap-2">
                {data.consensus.candidates.map((c) => (
                  <span
                    key={c.symbol}
                    className={`nums rounded-md border px-2 py-1 text-[11px] ${
                      c.side === "BUY"
                        ? "border-bull-500/30 bg-bull-500/5 text-bull-400"
                        : "border-bear-500/30 bg-bear-500/5 text-bear-400"
                    }`}
                    title={`Triggered by ${c.trigger ?? "unknown"}`}
                  >
                    {c.side} {c.symbol} · {c.agree}/3
                  </span>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-ink-500">
                These already have signals, or will on the next scan. A stock is
                not re-signalled while an earlier call on it is still open or
                inside its cooldown.
              </p>
            </div>
          )}

          {data.errors.length > 0 && (
            <details className="mt-4 text-[11px] text-ink-500">
              <summary className="cursor-pointer text-amber-400">
                {data.errors.length} data error
                {data.errors.length === 1 ? "" : "s"}
              </summary>
              <ul className="mt-1 space-y-0.5">
                {data.errors.map((e, i) => (
                  <li key={i} className="break-words">
                    {e}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
