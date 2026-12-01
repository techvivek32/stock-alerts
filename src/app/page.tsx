"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AlertLogPanel from "@/components/AlertLogPanel";
import DiagnosePanel from "@/components/DiagnosePanel";
import SettingsPanel from "@/components/SettingsPanel";
import SignalList, { type SignalFilter } from "@/components/SignalList";
import StatusBar from "@/components/StatusBar";
import WatchlistPanel from "@/components/WatchlistPanel";
import { money, signedMoney } from "@/lib/format";
import type { EngineStatus, Settings, Signal } from "@/lib/types";
import { useAlerts } from "@/lib/useAlerts";

type Tab = "signals" | "alerts" | "watchlist" | "settings";

const POLL_MS = 5000;

function StatCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-ink-800 bg-ink-900 p-4">
      <div className="text-[10px] uppercase tracking-wider text-ink-500">
        {label}
      </div>
      <div className={`nums mt-1.5 text-2xl font-bold ${tone ?? ""}`}>
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-ink-500">{sub}</div>}
    </div>
  );
}

export default function Dashboard() {
  const [signals, setSignals] = useState<Signal[]>([]);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>("signals");
  const [filter, setFilter] = useState<SignalFilter>("all");
  const [now, setNow] = useState(() => Date.now());
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const mounted = useRef(true);

  const [currentUser, setCurrentUser] = useState<string | null>(null);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }, []);

  const soundEnabled = settings?.soundEnabled ?? true;
  const { audioReady, permission, enableSound, requestNotifications, testChime } =
    useAlerts(signals, soundEnabled);

  const poll = useCallback(async () => {
    try {
      const res = await fetch("/api/signals", { cache: "no-store" });
      const data = await res.json();
      if (!mounted.current) return;
      if (data.error) throw new Error(data.error);
      setSignals(data.signals ?? []);
      setStatus(data.status ?? null);
      setFetchError(null);
    } catch (err) {
      if (!mounted.current) return;
      setFetchError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void poll();

    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (mounted.current && d.user) setCurrentUser(d.user.email);
      })
      .catch(() => undefined);

    fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (mounted.current) setSettings(d.settings);
      })
      .catch(() => undefined);

    const pollTimer = setInterval(() => void poll(), POLL_MS);
    const clockTimer = setInterval(() => setNow(Date.now()), 1000);

    return () => {
      mounted.current = false;
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    };
  }, [poll]);

  const scan = useCallback(
    async (force: boolean) => {
      setScanning(true);
      setScanNote(null);
      try {
        const res = await fetch(`/api/scan${force ? "?force=1" : ""}`, {
          method: "POST",
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? "Scan failed");

        setSignals(data.signals ?? []);
        setStatus(data.status ?? null);

        const r = data.result;
        setScanNote(
          r.skipped
            ? `Skipped: ${r.skipped}`
            : `Scanned ${r.scanned} stocks in ${(r.durationMs / 1000).toFixed(1)}s — ${r.newSignals} new signal${r.newSignals === 1 ? "" : "s"}.`,
        );
      } catch (err) {
        setScanNote(err instanceof Error ? err.message : String(err));
      } finally {
        setScanning(false);
      }
    },
    [],
  );

  const clearHistory = useCallback(async () => {
    if (!window.confirm("Delete all stored signals and their history?")) return;
    await fetch("/api/signals", { method: "DELETE" });
    void poll();
  }, [poll]);

  const clearDemo = useCallback(async () => {
    if (
      !window.confirm(
        "Remove every signal built from synthetic demo prices? Real signals are kept.",
      )
    ) {
      return;
    }
    await fetch("/api/signals?demo=1", { method: "DELETE" });
    void poll();
  }, [poll]);

  const demoCount = useMemo(
    () => signals.filter((s) => s.demo).length,
    [signals],
  );

  const stats = useMemo(() => {
    const open = signals.filter((s) => s.status === "OPEN");
    const wins = signals.filter((s) => s.status === "TARGET_HIT");
    const losses = signals.filter((s) => s.status === "STOP_HIT");
    const resolved = wins.length + losses.length;

    return {
      openCount: open.length,
      openPnl: open.reduce((sum, s) => sum + s.pnl, 0),
      potential: open.reduce((sum, s) => sum + s.estProfit, 0),
      risk: open.reduce((sum, s) => sum + s.estLoss, 0),
      wins: wins.length,
      losses: losses.length,
      hitRate: resolved > 0 ? (wins.length / resolved) * 100 : null,
      realised: [...wins, ...losses].reduce((sum, s) => sum + s.pnl, 0),
      buys: open.filter((s) => s.side === "BUY").length,
      sells: open.filter((s) => s.side === "SELL").length,
    };
  }, [signals]);

  const needsSound = soundEnabled && !audioReady;
  const needsNotify = permission === "default";

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Stock Alert</h1>
          <p className="mt-0.5 text-xs text-ink-500">
            NSE equity cash segment only · three strategies must agree ·
            read-only, no orders are ever placed
          </p>
        </div>

        <div className="flex items-center gap-3">
          {currentUser && (
            <span className="hidden text-[11px] text-ink-500 sm:inline">
              {currentUser}
            </span>
          )}
          <button
            type="button"
            onClick={signOut}
            className="rounded-lg border border-ink-800 px-3 py-1.5 text-xs text-ink-500 transition hover:border-ink-700 hover:text-ink-300"
          >
            Sign out
          </button>
        </div>

        <nav className="flex gap-1 rounded-lg border border-ink-800 bg-ink-900 p-1">
          {(
            [
              ["signals", "Signals"],
              ["alerts", "Alert log"],
              ["watchlist", "Watchlist"],
              ["settings", "Settings"],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                tab === key
                  ? "bg-ink-700 text-ink-100"
                  : "text-ink-500 hover:text-ink-300"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {(needsSound || needsNotify) && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent-500/25 bg-accent-500/5 px-4 py-3">
          <span className="text-xs text-ink-300">
            Browsers block sound and notifications until you allow them once per
            tab.
          </span>
          {needsSound && (
            <button
              type="button"
              onClick={() => {
                void enableSound().then(() => testChime());
              }}
              className="rounded-lg bg-accent-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-accent-400"
            >
              Enable alert sound
            </button>
          )}
          {needsNotify && (
            <button
              type="button"
              onClick={() => void requestNotifications()}
              className="rounded-lg border border-accent-500/40 px-3 py-1.5 text-xs font-semibold text-accent-400 transition hover:bg-accent-500/10"
            >
              Allow desktop notifications
            </button>
          )}
        </div>
      )}

      <div className="space-y-5">
        <StatusBar
          status={status}
          now={now}
          scanning={scanning || Boolean(status?.scanning)}
          onScan={scan}
        />

        {fetchError && (
          <p className="rounded-xl border border-bear-500/30 bg-bear-500/10 px-4 py-3 text-xs text-bear-400">
            Dashboard could not reach the server: {fetchError}
          </p>
        )}

        {scanNote && (
          <p className="rounded-xl border border-ink-800 bg-ink-900 px-4 py-3 text-xs text-ink-300">
            {scanNote}
          </p>
        )}

        {tab === "signals" && (
          <>
            {demoCount > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3">
                <span className="text-xs leading-relaxed text-amber-300">
                  <strong className="font-semibold">
                    {demoCount} of these {signals.length} signals came from
                    synthetic demo prices
                  </strong>{" "}
                  — the totals below include them, so treat every rupee figure
                  on this screen as fake until these are cleared.
                </span>
                <button
                  type="button"
                  onClick={clearDemo}
                  className="ml-auto shrink-0 rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/15"
                >
                  Remove demo signals
                </button>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard
                label="Open calls"
                value={String(stats.openCount)}
                sub={`${stats.buys} buy · ${stats.sells} sell`}
              />
              <StatCard
                label="Live P&L on open"
                value={signedMoney(stats.openPnl)}
                sub="marked to the latest traded price"
                tone={
                  stats.openPnl > 0
                    ? "text-bull-400"
                    : stats.openPnl < 0
                      ? "text-bear-400"
                      : undefined
                }
              />
              <StatCard
                label="Profit if all targets hit"
                value={money(stats.potential, 0)}
                sub={`against ${money(stats.risk, 0)} at risk`}
                tone="text-bull-400"
              />
              <StatCard
                label="Closed result"
                value={signedMoney(stats.realised)}
                sub={`${stats.wins} target · ${stats.losses} stopped`}
                tone={
                  stats.realised > 0
                    ? "text-bull-400"
                    : stats.realised < 0
                      ? "text-bear-400"
                      : undefined
                }
              />
              <StatCard
                label="Hit rate"
                value={
                  stats.hitRate === null
                    ? "—"
                    : `${stats.hitRate.toFixed(0)}%`
                }
                sub={
                  stats.hitRate === null
                    ? "no closed calls yet"
                    : `${stats.wins + stats.losses} calls resolved`
                }
              />
            </div>

            <SignalList
              signals={signals}
              filter={filter}
              onFilterChange={setFilter}
              onClear={clearHistory}
            />

            <DiagnosePanel />
          </>
        )}

        {tab === "alerts" && <AlertLogPanel />}
        {tab === "watchlist" && <WatchlistPanel />}
        {tab === "settings" && <SettingsPanel onSaved={setSettings} />}
      </div>

      <footer className="mt-10 border-t border-ink-800 pt-5 text-[11px] leading-relaxed text-ink-500">
        <p>
          Signals are generated mechanically from indicator rules on Groww
          market data. They are not investment advice, they are not reviewed by
          anyone, and the quality of a call depends entirely on the settings you
          chose. This app has no order-placement code — it can read your market
          data but it cannot trade your account. Verify every call on a chart
          before acting on it.
        </p>
      </footer>
    </main>
  );
}
