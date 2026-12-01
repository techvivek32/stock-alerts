"use client";

import { useState } from "react";
import { istDateTime, money, pct, signedMoney } from "@/lib/format";
import type { Signal, StrategyVote } from "@/lib/types";

const STATUS_STYLE: Record<
  Signal["status"],
  { label: string; className: string }
> = {
  OPEN: { label: "Open", className: "bg-accent-500/15 text-accent-400" },
  TARGET_HIT: {
    label: "Target hit",
    className: "bg-bull-500/15 text-bull-400",
  },
  STOP_HIT: { label: "Stopped", className: "bg-bear-500/15 text-bear-400" },
  EXPIRED: { label: "Expired", className: "bg-ink-700/50 text-ink-300" },
};

function VoteRow({ vote, side }: { vote: StrategyVote; side: Signal["side"] }) {
  const agrees = vote.side === side;
  const details = Object.entries(vote.detail).filter(
    ([, v]) => v !== null && v !== undefined,
  );

  return (
    <div
      className={`rounded-lg border p-3 ${
        agrees
          ? side === "BUY"
            ? "border-bull-500/30 bg-bull-500/5"
            : "border-bear-500/30 bg-bear-500/5"
          : "border-ink-800 bg-ink-950/40"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-semibold text-ink-100">{vote.name}</span>
        <div className="flex shrink-0 gap-1">
          {agrees && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                vote.fresh
                  ? "bg-accent-500/25 text-accent-400"
                  : "bg-ink-800 text-ink-300"
              }`}
              title={
                vote.fresh
                  ? "This strategy's event fired on the latest bar — it triggered the signal"
                  : "This strategy did not fire, but conditions currently favour the same side"
              }
            >
              {vote.fresh ? "TRIGGER" : "CONFIRMS"}
            </span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
              vote.side === "BUY"
                ? "bg-bull-500/20 text-bull-400"
                : vote.side === "SELL"
                  ? "bg-bear-500/20 text-bear-400"
                  : "bg-ink-800 text-ink-500"
            }`}
          >
            {vote.side ?? "NEUTRAL"}
          </span>
        </div>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-300">
        {vote.reason}
      </p>
      {details.length > 0 && (
        <dl className="nums mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-500">
          {details.map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt>{k}</dt>
              <dd className="text-ink-300">{String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function SignalCard({ signal }: { signal: Signal }) {
  const [open, setOpen] = useState(false);
  const isBuy = signal.side === "BUY";
  const status = STATUS_STYLE[signal.status];

  const pnlTone =
    signal.pnl > 0
      ? "text-bull-400"
      : signal.pnl < 0
        ? "text-bear-400"
        : "text-ink-300";

  return (
    <div
      className={`slide-in overflow-hidden rounded-xl border bg-ink-900 transition ${
        signal.status === "OPEN"
          ? isBuy
            ? "border-bull-500/25"
            : "border-bear-500/25"
          : "border-ink-800"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full cursor-pointer px-4 py-3.5 text-left transition hover:bg-ink-850"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div
            className={`flex h-10 w-14 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${
              isBuy
                ? "bg-bull-500/15 text-bull-400"
                : "bg-bear-500/15 text-bear-400"
            }`}
          >
            {signal.side}
          </div>

          <div className="min-w-[9rem] flex-1">
            <div className="flex items-center gap-2">
              <span className="text-base font-bold">{signal.symbol}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${status.className}`}
              >
                {status.label}
              </span>
              {signal.demo && (
                <span
                  className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
                  title="Built from synthetic demo prices, not real Groww market data"
                >
                  DEMO
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate text-xs text-ink-500">
              {signal.name}
            </div>
          </div>

          <div className="nums flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                Entry
              </div>
              <div className="font-semibold">{money(signal.entry)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                Target
              </div>
              <div className="font-semibold text-bull-400">
                {money(signal.target)}
                <span className="ml-1 text-[11px] font-normal text-ink-500">
                  {pct(signal.targetPct)}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                Stop
              </div>
              <div className="font-semibold text-bear-400">
                {money(signal.stop)}
                <span className="ml-1 text-[11px] font-normal text-ink-500">
                  {pct(signal.stopPct)}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                Profit at target
              </div>
              <div className="font-semibold text-bull-400">
                {money(signal.estProfit, 0)}
                <span className="ml-1 text-[11px] font-normal text-ink-500">
                  {signal.qty} sh
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                {signal.status === "OPEN" ? "Live P&L" : "Final P&L"}
              </div>
              <div className={`font-semibold ${pnlTone}`}>
                {signedMoney(signal.pnl)}
                <span className="ml-1 text-[11px] font-normal text-ink-500">
                  {pct(signal.pnlPct)}
                </span>
              </div>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-3 text-right">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-ink-500">
                Agree
              </div>
              <div className="nums text-sm font-bold">{signal.agree}/3</div>
            </div>
            <svg
              viewBox="0 0 20 20"
              className={`h-4 w-4 shrink-0 text-ink-500 transition-transform ${open ? "rotate-180" : ""}`}
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M5.5 7.5 10 12l4.5-4.5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      </button>

      {open && (
        <div className="border-t border-ink-800 bg-ink-950/50 px-4 py-4">
          <div className="nums mb-4 flex flex-wrap gap-x-8 gap-y-2 text-xs text-ink-500">
            <span>
              Signalled{" "}
              <span className="text-ink-300">
                {istDateTime(signal.createdAt)} IST
              </span>
            </span>
            <span>
              Candles <span className="text-ink-300">{signal.interval}</span>
            </span>
            <span>
              Triggered by{" "}
              <span className="text-accent-400">{signal.trigger}</span>
            </span>
            <span>
              ATR <span className="text-ink-300">{money(signal.atr)}</span>
            </span>
            <span>
              Risk:reward{" "}
              <span className="text-ink-300">1 : {signal.riskReward}</span>
            </span>
            <span>
              Loss if stopped{" "}
              <span className="text-bear-400">
                {money(signal.estLoss, 0)}
              </span>
            </span>
            {signal.lastPrice !== null && (
              <span>
                Last price{" "}
                <span className="text-ink-300">{money(signal.lastPrice)}</span>
              </span>
            )}
            {signal.status === "OPEN" && signal.peakPnl > 0 && (
              <span>
                Best so far{" "}
                <span className="text-bull-400">
                  {signedMoney(signal.peakPnl)}
                </span>
              </span>
            )}
            {signal.exitReason && (
              <span>
                Outcome{" "}
                <span className="text-ink-300">{signal.exitReason}</span>
              </span>
            )}
            <span>
              Email{" "}
              <span className="text-ink-300">
                {signal.emailSent ? "sent" : "not sent"}
              </span>
            </span>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {signal.votes.map((vote) => (
              <VoteRow key={vote.key} vote={vote} side={signal.side} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export type SignalFilter = "all" | "open" | "closed" | "BUY" | "SELL";

export default function SignalList({
  signals,
  filter,
  onFilterChange,
  onClear,
}: {
  signals: Signal[];
  filter: SignalFilter;
  onFilterChange: (f: SignalFilter) => void;
  onClear: () => void;
}) {
  const filtered = signals.filter((s) => {
    if (filter === "all") return true;
    if (filter === "open") return s.status === "OPEN";
    if (filter === "closed") return s.status !== "OPEN";
    return s.side === filter;
  });

  const tabs: { key: SignalFilter; label: string }[] = [
    { key: "all", label: `All (${signals.length})` },
    {
      key: "open",
      label: `Open (${signals.filter((s) => s.status === "OPEN").length})`,
    },
    {
      key: "BUY",
      label: `Buy (${signals.filter((s) => s.side === "BUY").length})`,
    },
    {
      key: "SELL",
      label: `Sell (${signals.filter((s) => s.side === "SELL").length})`,
    },
    {
      key: "closed",
      label: `Closed (${signals.filter((s) => s.status !== "OPEN").length})`,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => onFilterChange(tab.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filter === tab.key
                ? "bg-ink-700 text-ink-100"
                : "text-ink-500 hover:bg-ink-850 hover:text-ink-300"
            }`}
          >
            {tab.label}
          </button>
        ))}
        {signals.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto rounded-lg border border-ink-800 px-3 py-1.5 text-xs text-ink-500 transition hover:border-bear-500/40 hover:text-bear-400"
          >
            Clear history
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ink-800 bg-ink-900/50 p-10 text-center">
          <p className="text-sm font-medium text-ink-300">
            {signals.length === 0 ? "No signals yet" : "Nothing in this filter"}
          </p>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-ink-500">
            {signals.length === 0
              ? "A signal is only raised when at least two of the three strategies agree on the same stock, so quiet stretches are normal. Press Scan now to sweep the watchlist immediately."
              : "Try a different filter above."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((signal) => (
            <SignalCard key={signal.id} signal={signal} />
          ))}
        </div>
      )}
    </div>
  );
}
