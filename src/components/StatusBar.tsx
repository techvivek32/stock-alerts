"use client";

import { ago, durationMs, inSeconds, istTime } from "@/lib/format";
import type { EngineStatus } from "@/lib/types";

function Dot({ tone }: { tone: "good" | "bad" | "warn" | "idle" }) {
  const colour =
    tone === "good"
      ? "bg-bull-500"
      : tone === "bad"
        ? "bg-bear-500"
        : tone === "warn"
          ? "bg-amber-400"
          : "bg-ink-500";
  return (
    <span className="relative flex h-2 w-2">
      {tone === "good" && (
        <span
          className={`absolute inline-flex h-full w-full rounded-full ${colour} opacity-60 animate-ping`}
        />
      )}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${colour}`} />
    </span>
  );
}

function Field({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wider text-ink-500">
        {label}
      </span>
      <span className={`nums text-sm font-medium ${tone ?? "text-ink-100"}`}>
        {value}
      </span>
    </div>
  );
}

export default function StatusBar({
  status,
  now,
  scanning,
  onScan,
}: {
  status: EngineStatus | null;
  now: number;
  scanning: boolean;
  onScan: (force: boolean) => void;
}) {
  if (!status) {
    return (
      <div className="rounded-xl border border-ink-800 bg-ink-900 p-4 text-sm text-ink-500">
        Connecting to the scan engine…
      </div>
    );
  }

  const marketTone = status.marketOpen ? "good" : "idle";

  return (
    <div className="rounded-xl border border-ink-800 bg-ink-900">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 p-4">
        <div className="flex items-center gap-2">
          <Dot tone={marketTone} />
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] uppercase tracking-wider text-ink-500">
              NSE
            </span>
            <span className="text-sm font-semibold">
              {status.marketOpen ? "Open" : "Closed"}
              <span className="ml-2 font-normal text-ink-500">
                {status.marketNote}
              </span>
            </span>
          </div>
        </div>

        <Field label="IST now" value={istTime(now)} />
        <Field
          label="Watching"
          value={`${status.watchlistCount} stocks`}
        />
        <Field
          label="Last scan"
          value={
            status.scanning
              ? "running…"
              : `${ago(status.lastScanFinishedAt, now)} · ${durationMs(status.lastScanDurationMs)}`
          }
        />
        <Field
          label="Next scan"
          value={
            status.running ? inSeconds(status.nextScanAt, now) : "engine stopped"
          }
        />
        <Field label="Prices" value={ago(status.lastPriceRefreshAt, now)} />
        <Field
          label="Open calls"
          value={`${status.openSignals} of ${status.totalSignals}`}
        />
        <Field
          label="Email"
          value={status.emailConfigured ? "configured" : "not configured"}
          tone={status.emailConfigured ? "text-bull-400" : "text-ink-500"}
        />

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => onScan(false)}
            disabled={scanning}
            className="rounded-lg bg-accent-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {scanning ? "Scanning…" : "Scan now"}
          </button>
          <button
            type="button"
            onClick={() => onScan(true)}
            disabled={scanning}
            title="Scan even though the market is closed, using the last available candles"
            className="rounded-lg border border-ink-700 px-3 py-2 text-sm text-ink-300 transition hover:border-ink-500 hover:text-ink-100 disabled:opacity-50"
          >
            Force
          </button>
        </div>
      </div>

      {status.demoMode && (
        <div className="border-t border-amber-500/20 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300">
          <strong className="font-semibold">Demo data.</strong> No Groww
          credentials found, so prices are synthetic and signals are
          meaningless. Add your keys to{" "}
          <code className="rounded bg-ink-950/60 px-1 py-0.5">.env.local</code>{" "}
          and restart to go live.
        </div>
      )}

      {!status.demoMode && !status.authOk && status.authError && (
        <div className="border-t border-bear-500/20 bg-bear-500/10 px-4 py-2.5 text-xs text-bear-400">
          <strong className="font-semibold">Groww auth failed:</strong>{" "}
          {status.authError}
        </div>
      )}

      {status.lastScanErrors.length > 0 && (
        <details className="border-t border-ink-800 px-4 py-2.5 text-xs text-ink-300">
          <summary className="cursor-pointer text-amber-400">
            {status.lastScanErrors.length} warning
            {status.lastScanErrors.length === 1 ? "" : "s"} from the last scan
          </summary>
          <ul className="mt-2 space-y-1 text-ink-500">
            {status.lastScanErrors.map((e, i) => (
              <li key={i} className="break-words">
                {e}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
