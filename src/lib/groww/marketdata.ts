import { formatGrowwTime, parseGrowwTime } from "../time";
import type { Candle, Instrument } from "../types";
import { isDemoMode } from "./auth";
import { growwGet } from "./client";
import { demoCandles, demoLtp } from "./demo";

const LTP_PATH = "/v1/live-data/ltp";
const CANDLES_PATH = "/v1/historical/candles";

/** Groww accepts at most 50 exchange_symbols per LTP call. */
const LTP_BATCH = 50;

export type Exchange = "NSE" | "BSE";
export type Segment = "CASH" | "FNO";

/** How many calendar days of history each interval is allowed to span. */
const MAX_SPAN_DAYS: Record<string, number> = {
  "1minute": 30,
  "2minute": 30,
  "3minute": 30,
  "5minute": 30,
  "10minute": 90,
  "15minute": 90,
  "30minute": 90,
  "1hour": 180,
  "4hour": 180,
  "1day": 180,
  "1week": 180,
  "1month": 180,
};

export const SUPPORTED_INTERVALS = Object.keys(MAX_SPAN_DAYS);

/** Bars per NSE session (09:15-15:30 = 375 minutes), used to size requests. */
function barsPerSession(interval: string): number {
  const minutes: Record<string, number> = {
    "1minute": 1,
    "2minute": 2,
    "3minute": 3,
    "5minute": 5,
    "10minute": 10,
    "15minute": 15,
    "30minute": 30,
    "1hour": 60,
    "4hour": 240,
  };
  const m = minutes[interval];
  if (!m) return 1; // 1day and coarser
  return Math.ceil(375 / m);
}

/**
 * Calendar days of history needed to collect `wantBars` bars, allowing for
 * weekends and holidays (~5 trading days per 7 calendar days).
 */
export function spanDaysFor(interval: string, wantBars: number): number {
  const perDay = barsPerSession(interval);
  const tradingDays = Math.ceil(wantBars / perDay);
  const calendarDays = Math.ceil((tradingDays * 7) / 5) + 5;
  const cap = MAX_SPAN_DAYS[interval] ?? 90;
  return Math.max(2, Math.min(calendarDays, cap));
}

interface CandlesPayload {
  candles?: unknown[][];
  start_time?: string | number;
  end_time?: string | number;
}

/**
 * Historical OHLCV for one instrument, oldest bar first.
 * Rows arrive as [timestamp, open, high, low, close, volume, open_interest].
 */
export async function fetchCandles(
  instrument: Instrument,
  interval: string,
  wantBars: number,
): Promise<Candle[]> {
  if (isDemoMode()) {
    return demoCandles(instrument.trading_symbol, interval, wantBars);
  }

  const now = Date.now();
  const spanMs = spanDaysFor(interval, wantBars) * 24 * 60 * 60 * 1000;

  const payload = await growwGet<CandlesPayload>(CANDLES_PATH, {
    exchange: instrument.exchange,
    segment: instrument.segment,
    groww_symbol: instrument.groww_symbol,
    candle_interval: interval,
    start_time: formatGrowwTime(now - spanMs),
    end_time: formatGrowwTime(now),
  });

  const rows = Array.isArray(payload.candles) ? payload.candles : [];
  const candles: Candle[] = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const t = parseGrowwTime(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5] ?? 0);

    if (!Number.isFinite(t)) continue;
    if (![o, h, l, c].every(Number.isFinite)) continue;
    if (c <= 0) continue;

    candles.push({ t, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }

  candles.sort((a, b) => a.t - b.t);
  return candles;
}

/**
 * Last traded price for many symbols at once, keyed by trading_symbol.
 * Symbols are sent as EXCHANGE_SYMBOL (e.g. NSE_RELIANCE) and the response
 * comes back under those same composite keys.
 */
export async function fetchLtpMap(
  instruments: Instrument[],
  segment: Segment = "CASH",
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (instruments.length === 0) return out;

  if (isDemoMode()) {
    for (const inst of instruments) {
      out.set(inst.trading_symbol, demoLtp(inst.trading_symbol));
    }
    return out;
  }

  for (let i = 0; i < instruments.length; i += LTP_BATCH) {
    const batch = instruments.slice(i, i + LTP_BATCH);
    const keyToSymbol = new Map<string, string>();
    const exchangeSymbols = batch.map((inst) => {
      const key = `${inst.exchange}_${inst.trading_symbol}`;
      keyToSymbol.set(key, inst.trading_symbol);
      return key;
    });

    const payload = await growwGet<Record<string, unknown>>(LTP_PATH, {
      segment,
      exchange_symbols: exchangeSymbols.join(","),
    });

    for (const [key, raw] of Object.entries(payload ?? {})) {
      const price = Number(raw);
      if (!Number.isFinite(price) || price <= 0) continue;
      const symbol = keyToSymbol.get(key) ?? key.split("_").slice(1).join("_");
      out.set(symbol, price);
    }
  }

  return out;
}
