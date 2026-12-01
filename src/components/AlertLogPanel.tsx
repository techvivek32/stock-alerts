"use client";

import { useCallback, useEffect, useState } from "react";
import { durationMs, istDateTime, money } from "@/lib/format";

interface AlertEntry {
  id: number;
  signalId: string;
  symbol: string;
  side: string;
  channel: string;
  recipient: string | null;
  status: string;
  detail: string | null;
  entry: number;
  target: number;
  stop: number;
  estProfit: number;
  agree: number;
  sentAt: number;
}

interface ScanRun {
  id: number;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  scanned: number;
  newSignals: number;
  errorCount: number;
  skipped: string | null;
  forced: number;
  demo: number;
}

interface Payload {
  alerts: AlertEntry[];
  stats: {
    total: number;
    sent: number;
    failed: number;
    skipped: number;
    byChannel: { channel: string; count: number }[];
    lastSentAt: number | null;
  };
  scanRuns: ScanRun[];
}

const STATUS_STYLE: Record<string, string> = {
  SENT: "bg-bull-500/15 text-bull-400",
  FAILED: "bg-bear-500/15 text-bear-400",
  SKIPPED: "bg-ink-700/50 text-ink-300",
};

const CHANNEL_LABEL: Record<string, string> = {
  email: "Email",
  dashboard: "Dashboard",
};

type Filter = "all" | "email" | "dashboard" | "FAILED";

export default function AlertLogPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showScans, setShowScans] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs =
        filter === "all"
          ? ""
          : filter === "FAILED"
            ? "?status=FAILED"
            : `?channel=${filter}`;
      const res = await fetch(`/api/alerts${qs}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? "Failed");
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const tabs: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "email", label: "Email" },
    { key: "dashboard", label: "Dashboard" },
    { key: "FAILED", label: "Failures" },
  ];

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: "Alerts delivered",
              value: String(data.stats.sent),
              tone: "text-bull-400",
              sub: data.stats.lastSentAt
                ? `last ${istDateTime(data.stats.lastSentAt)} IST`
                : "none yet",
            },
            {
              label: "Delivery failures",
              value: String(data.stats.failed),
              tone: data.stats.failed > 0 ? "text-bear-400" : undefined,
              sub: data.stats.failed > 0 ? "check the rows below" : "none",
            },
            {
              label: "Skipped",
              value: String(data.stats.skipped),
              sub: "channel off or not configured",
            },
            {
              label: "By channel",
              value:
                data.stats.byChannel.length === 0
                  ? "—"
                  : data.stats.byChannel
                      .map((c) => `${CHANNEL_LABEL[c.channel] ?? c.channel} ${c.count}`)
                      .join(" · "),
              sub: `${data.stats.total} total records`,
            },
          ].map((s) => (
            <div
              key={s.label}
              className="rounded-xl border border-ink-800 bg-ink-900 p-4"
            >
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                {s.label}
              </div>
              <div className={`nums mt-1.5 text-xl font-bold ${s.tone ?? ""}`}>
                {s.value}
              </div>
              <div className="mt-1 text-[11px] text-ink-500">{s.sub}</div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setFilter(t.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filter === t.key
                ? "bg-ink-700 text-ink-100"
                : "text-ink-500 hover:bg-ink-850 hover:text-ink-300"
            }`}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowScans((v) => !v)}
          className="ml-auto rounded-lg border border-ink-800 px-3 py-1.5 text-xs text-ink-500 transition hover:border-ink-700 hover:text-ink-300"
        >
          {showScans ? "Hide scan history" : "Scan history"}
        </button>
      </div>

      {error && (
        <p className="rounded-xl border border-bear-500/30 bg-bear-500/10 px-4 py-3 text-xs text-bear-400">
          {error}
        </p>
      )}

      {showScans && data && (
        <div className="overflow-hidden rounded-xl border border-ink-800 bg-ink-900">
          <div className="border-b border-ink-800 px-4 py-2.5">
            <h3 className="text-xs font-semibold">Recent scans</h3>
            <p className="mt-0.5 text-[11px] text-ink-500">
              Proof the engine is running even when it produces no alerts.
            </p>
          </div>
          <div className="max-h-72 overflow-y-auto">
            <table className="nums w-full text-left text-xs">
              <thead className="sticky top-0 bg-ink-850 text-[10px] uppercase tracking-wider text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Started</th>
                  <th className="px-4 py-2 font-medium">Took</th>
                  <th className="px-4 py-2 font-medium">Scanned</th>
                  <th className="px-4 py-2 font-medium">New</th>
                  <th className="px-4 py-2 font-medium">Errors</th>
                  <th className="px-4 py-2 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-800">
                {data.scanRuns.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 text-ink-300">
                      {istDateTime(r.startedAt)}
                    </td>
                    <td className="px-4 py-2 text-ink-500">
                      {durationMs(r.durationMs)}
                    </td>
                    <td className="px-4 py-2">{r.scanned}</td>
                    <td
                      className={`px-4 py-2 ${r.newSignals > 0 ? "font-semibold text-bull-400" : "text-ink-500"}`}
                    >
                      {r.newSignals}
                    </td>
                    <td
                      className={`px-4 py-2 ${r.errorCount > 0 ? "text-amber-400" : "text-ink-500"}`}
                    >
                      {r.errorCount}
                    </td>
                    <td className="px-4 py-2 text-ink-500">
                      {r.skipped ?? (r.forced ? "forced" : "")}
                      {r.demo ? " · demo" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-ink-500">Loading…</p>
      ) : !data || data.alerts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ink-800 bg-ink-900/50 p-10 text-center">
          <p className="text-sm font-medium text-ink-300">
            No alert deliveries recorded
          </p>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-ink-500">
            Every alert this app sends is written here — the stock, the price it
            was called at, which channel carried it, the exact time, and whether
            it got through. Nothing has been dispatched yet.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-ink-800 bg-ink-900">
          <div className="overflow-x-auto">
            <table className="nums w-full text-left text-xs">
              <thead className="bg-ink-850 text-[10px] uppercase tracking-wider text-ink-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Sent at (IST)</th>
                  <th className="px-4 py-2.5 font-medium">Alert</th>
                  <th className="px-4 py-2.5 font-medium">Entry</th>
                  <th className="px-4 py-2.5 font-medium">Target</th>
                  <th className="px-4 py-2.5 font-medium">Stop</th>
                  <th className="px-4 py-2.5 font-medium">Profit</th>
                  <th className="px-4 py-2.5 font-medium">Channel</th>
                  <th className="px-4 py-2.5 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-800">
                {data.alerts.map((a) => (
                  <tr key={a.id} className="transition hover:bg-ink-850/60">
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-300">
                      {istDateTime(a.sentAt)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span
                        className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          a.side === "BUY"
                            ? "bg-bull-500/15 text-bull-400"
                            : "bg-bear-500/15 text-bear-400"
                        }`}
                      >
                        {a.side}
                      </span>
                      <span className="font-semibold">{a.symbol}</span>
                      <span className="ml-1.5 text-ink-500">{a.agree}/3</span>
                    </td>
                    <td className="px-4 py-2.5">{money(a.entry)}</td>
                    <td className="px-4 py-2.5 text-bull-400">
                      {money(a.target)}
                    </td>
                    <td className="px-4 py-2.5 text-bear-400">
                      {money(a.stop)}
                    </td>
                    <td className="px-4 py-2.5 text-bull-400">
                      {money(a.estProfit, 0)}
                    </td>
                    <td className="px-4 py-2.5 text-ink-300">
                      {CHANNEL_LABEL[a.channel] ?? a.channel}
                      {a.recipient && (
                        <span
                          className="ml-1 text-ink-500"
                          title={a.recipient}
                        >
                          ✉
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          STATUS_STYLE[a.status] ?? "bg-ink-800 text-ink-300"
                        }`}
                        title={a.detail ?? undefined}
                      >
                        {a.status}
                      </span>
                      {a.detail && a.status !== "SENT" && (
                        <div className="mt-0.5 max-w-xs truncate text-[10px] text-ink-500">
                          {a.detail}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
