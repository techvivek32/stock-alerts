"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface SearchHit {
  symbol: string;
  name: string;
  exchange: string;
}

export default function WatchlistPanel() {
  const [symbols, setSymbols] = useState<string[]>([]);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/watchlist", { cache: "no-store" });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setSymbols(data.symbols ?? []);
      setUnknown(data.unknown ?? []);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Debounced symbol search against the Groww instrument master.
  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    const q = query.trim();
    if (q.length < 1) {
      setHits([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounce.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
          cache: "no-store",
        });
        const data = await res.json();
        setHits(data.results ?? []);
      } catch {
        setHits([]);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [query]);

  const persist = useCallback(
    async (body: Record<string, unknown>, note: string) => {
      setSaving(true);
      setMessage(null);
      try {
        const res = await fetch("/api/watchlist", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? "Save failed");
        setSymbols(data.symbols ?? []);
        setUnknown(data.unknown ?? []);
        setMessage(note);
      } catch (err) {
        setMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const add = (symbol: string) => {
    const next = Array.from(new Set([...symbols, symbol.toUpperCase()]));
    setQuery("");
    setHits([]);
    void persist({ symbols: next }, `Added ${symbol}`);
  };

  const remove = (symbol: string) => {
    void persist(
      { symbols: symbols.filter((s) => s !== symbol) },
      `Removed ${symbol}`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Add a stock</h3>
        <p className="mt-1 text-xs text-ink-500">
          Searches the Groww instrument master. Only NSE cash-segment equities
          appear here — futures and options are filtered out entirely.
        </p>

        <div className="relative mt-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by symbol or company name, e.g. TATA"
            className="w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition placeholder:text-ink-500 focus:border-accent-500"
          />
          {searching && (
            <span className="absolute right-3 top-2.5 text-xs text-ink-500">
              …
            </span>
          )}
        </div>

        {hits.length > 0 && (
          <ul className="mt-2 max-h-72 divide-y divide-ink-800 overflow-y-auto rounded-lg border border-ink-800">
            {hits.map((hit) => {
              const already = symbols.includes(hit.symbol);
              return (
                <li
                  key={`${hit.exchange}-${hit.symbol}`}
                  className="flex items-center gap-3 bg-ink-950/60 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{hit.symbol}</div>
                    <div className="truncate text-xs text-ink-500">
                      {hit.name}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={already || saving}
                    onClick={() => add(hit.symbol)}
                    className="shrink-0 rounded-md bg-accent-500 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
                  >
                    {already ? "Added" : "Add"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {query.trim().length > 0 && !searching && hits.length === 0 && (
          <p className="mt-2 text-xs text-ink-500">
            No match. In demo mode the instrument list isn&apos;t downloaded, so
            search stays empty until credentials are set.
          </p>
        )}
      </div>

      <div className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold">
            Watchlist{" "}
            <span className="font-normal text-ink-500">
              ({symbols.length} stocks)
            </span>
          </h3>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                persist({ reset: true }, "Reset to Nifty 50 + Next 50")
              }
              className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-300 transition hover:border-ink-500 hover:text-ink-100 disabled:opacity-50"
            >
              Reset to Nifty 100
            </button>
            <button
              type="button"
              disabled={saving || symbols.length === 0}
              onClick={() => persist({ symbols: [] }, "Watchlist cleared")}
              className="rounded-lg border border-ink-800 px-3 py-1.5 text-xs text-ink-500 transition hover:border-bear-500/40 hover:text-bear-400 disabled:opacity-40"
            >
              Remove all
            </button>
          </div>
        </div>

        {message && (
          <p className="mt-3 rounded-lg bg-ink-850 px-3 py-2 text-xs text-ink-300">
            {message}
          </p>
        )}

        {unknown.length > 0 && (
          <p className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            Not in the Groww instrument list and therefore skipped:{" "}
            <strong>{unknown.join(", ")}</strong>. Index membership changes over
            time — remove these or replace them with the current symbol.
          </p>
        )}

        {loading ? (
          <p className="mt-4 text-xs text-ink-500">Loading…</p>
        ) : symbols.length === 0 ? (
          <p className="mt-4 text-xs text-ink-500">
            Empty. Nothing will be scanned until you add a stock.
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {symbols.map((symbol) => {
              const bad = unknown.includes(symbol);
              return (
                <span
                  key={symbol}
                  className={`group nums inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${
                    bad
                      ? "border-amber-500/30 bg-amber-500/5 text-amber-300"
                      : "border-ink-700 bg-ink-950/60 text-ink-100"
                  }`}
                >
                  {symbol}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => remove(symbol)}
                    aria-label={`Remove ${symbol}`}
                    className="text-ink-500 transition hover:text-bear-400 disabled:opacity-40"
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
