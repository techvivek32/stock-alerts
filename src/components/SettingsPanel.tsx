"use client";

import { useCallback, useEffect, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import ConnectionPanel from "@/components/ConnectionPanel";
import type { Settings } from "@/lib/types";

interface NumberFieldSpec {
  key: keyof Settings;
  label: string;
  hint: string;
  step?: number;
  min?: number;
  max?: number;
}

const SIGNAL_FIELDS: NumberFieldSpec[] = [
  {
    key: "minAgree",
    label: "Strategies that must agree",
    hint: "1 means every strategy fires on its own; 3 means all three must line up.",
    step: 1,
    min: 1,
    max: 3,
  },
  {
    key: "atrTargetMult",
    label: "Target (× ATR)",
    hint: "Distance to the profit target as a multiple of recent volatility.",
    step: 0.1,
  },
  {
    key: "atrStopMult",
    label: "Stop loss (× ATR)",
    hint: "Distance to the stop. Target ÷ stop is your risk-to-reward.",
    step: 0.1,
  },
  {
    key: "capitalPerTrade",
    label: "Capital per trade (₹)",
    hint: "Used only to work out quantity and the rupee profit shown on each alert.",
    step: 500,
  },
  {
    key: "volumeMult",
    label: "Volume confirmation (× 20-bar average)",
    hint: "A crossover is ignored unless volume reaches this multiple. 0 disables the check.",
    step: 0.1,
  },
  {
    key: "openingRangeBars",
    label: "Opening range (bars)",
    hint: "How many bars of the session define the breakout range. 4 × 15min = first hour.",
    step: 1,
  },
];

const RSI_FIELDS: NumberFieldSpec[] = [
  { key: "rsiBuyMin", label: "Buy RSI min", hint: "", step: 1 },
  { key: "rsiBuyMax", label: "Buy RSI max", hint: "", step: 1 },
  { key: "rsiSellMin", label: "Sell RSI min", hint: "", step: 1 },
  { key: "rsiSellMax", label: "Sell RSI max", hint: "", step: 1 },
];

const TIMING_FIELDS: NumberFieldSpec[] = [
  {
    key: "scanIntervalSec",
    label: "Full scan every (seconds)",
    hint: "One candle request per stock each scan. 300s is comfortable for ~100 stocks.",
    step: 30,
  },
  {
    key: "priceRefreshSec",
    label: "Price refresh (seconds)",
    hint: "Re-prices open calls with a single batched request. Cheap on rate limit.",
    step: 5,
  },
  {
    key: "cooldownMin",
    label: "Cooldown per stock (minutes)",
    hint: "Blocks a repeat call on the same stock and side inside this window.",
    step: 15,
  },
  {
    key: "signalTtlHours",
    label: "Expire unresolved calls after (hours)",
    hint: "A call that hits neither target nor stop is closed as expired.",
    step: 6,
  },
];

export default function SettingsPanel({
  onSaved,
}: {
  onSaved?: (settings: Settings) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [intervals, setIntervals] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/settings", { cache: "no-store" });
    const data = await res.json();
    setSettings(data.settings);
    setIntervals(data.intervals ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: Partial<Settings>) => {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Save failed");
      setSettings(data.settings);
      setMessage("Saved");
      onSaved?.(data.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return (
      <div className="rounded-xl border border-ink-800 bg-ink-900 p-4 text-xs text-ink-500">
        Loading settings…
      </div>
    );
  }

  const numberField = (spec: NumberFieldSpec) => (
    <label key={String(spec.key)} className="block">
      <span className="text-xs font-medium text-ink-300">{spec.label}</span>
      <input
        type="number"
        step={spec.step ?? 1}
        min={spec.min}
        max={spec.max}
        value={String(settings[spec.key] as number)}
        onChange={(e) =>
          setSettings({
            ...settings,
            [spec.key]: Number(e.target.value),
          } as Settings)
        }
        onBlur={(e) =>
          save({ [spec.key]: Number(e.target.value) } as Partial<Settings>)
        }
        className="nums mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition focus:border-accent-500"
      />
      {spec.hint && (
        <span className="mt-1 block text-[11px] leading-relaxed text-ink-500">
          {spec.hint}
        </span>
      )}
    </label>
  );

  const toggle = (
    key: keyof Settings,
    label: string,
    hint: string,
  ) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-ink-800 bg-ink-950/50 p-3">
      <input
        type="checkbox"
        checked={Boolean(settings[key])}
        onChange={(e) => save({ [key]: e.target.checked } as Partial<Settings>)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-500"
      />
      <span>
        <span className="block text-xs font-medium text-ink-100">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-500">
          {hint}
        </span>
      </span>
    </label>
  );

  return (
    <div className="space-y-4">
      <AccountPanel />

      <ConnectionPanel />

      {(message || error) && (
        <p
          className={`rounded-lg px-3 py-2 text-xs ${
            error
              ? "border border-bear-500/30 bg-bear-500/10 text-bear-400"
              : "bg-ink-850 text-ink-300"
          }`}
        >
          {error ?? message}
        </p>
      )}

      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Signal rules</h3>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block">
            <span className="text-xs font-medium text-ink-300">
              Candle interval
            </span>
            <select
              value={settings.candleInterval}
              onChange={(e) => save({ candleInterval: e.target.value })}
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition focus:border-accent-500"
            >
              {intervals.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] leading-relaxed text-ink-500">
              Timeframe all three strategies read. 15minute suits swing calls;
              5minute is noisier and more intraday.
            </span>
          </label>
          {SIGNAL_FIELDS.map(numberField)}
        </div>

        <h4 className="mt-6 text-xs font-semibold uppercase tracking-wider text-ink-500">
          RSI gate
        </h4>
        <p className="mt-1 text-[11px] text-ink-500">
          A bullish crossover is only accepted while RSI sits inside the buy
          band — this is what keeps the app from buying something already
          overbought.
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-4">
          {RSI_FIELDS.map(numberField)}
        </div>
      </section>

      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Timing</h3>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TIMING_FIELDS.map(numberField)}
        </div>
      </section>

      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Behaviour</h3>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {toggle(
            "autoScan",
            "Scan automatically",
            "Keeps the background loop running so alerts arrive without this page open. After a server restart, load the dashboard once to start it.",
          )}
          {toggle(
            "marketHoursOnly",
            "Only scan during market hours",
            "Mon–Fri, 09:15–15:30 IST. Use Force to scan anyway.",
          )}
          {toggle(
            "soundEnabled",
            "Play a chime for new alerts",
            "Rising tone for buy, falling for sell. Needs sound enabled once per tab.",
          )}
          {toggle(
            "emailEnabled",
            "Email each new alert",
            "Sent the moment a signal is raised, whether or not this page is open. Recipient is set under Alert email above.",
          )}
        </div>
      </section>

      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Trading holidays</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
          Weekends are handled automatically, but NSE holidays change each year
          and are not published through the API — add them here as{" "}
          <code className="rounded bg-ink-950 px-1">YYYY-MM-DD</code>, one per
          line, so the scanner stays idle on those days.
        </p>
        <textarea
          defaultValue={settings.holidays.join("\n")}
          onBlur={(e) =>
            save({
              holidays: e.target.value
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
          rows={4}
          placeholder="2026-01-26&#10;2026-03-04"
          className="nums mt-3 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition placeholder:text-ink-500 focus:border-accent-500"
        />
      </section>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => save({ reset: true } as unknown as Partial<Settings>)}
          className="rounded-lg border border-ink-700 px-3 py-2 text-xs text-ink-300 transition hover:border-ink-500 hover:text-ink-100 disabled:opacity-50"
        >
          Reset everything to defaults
        </button>
        {saving && <span className="text-xs text-ink-500">Saving…</span>}
      </div>
    </div>
  );
}
