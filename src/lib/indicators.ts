import { istParts } from "./time";
import type { Candle } from "./types";

/**
 * Every function returns an array the same length as its input, with `null`
 * in the warm-up positions. Keeping indices aligned to the candle array is
 * what makes "value on the previous bar" comparisons safe.
 */
export type Series = (number | null)[];

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;

  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;

  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI — the standard 14-period definition. */
export function rsi(values: number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length <= period) return out;

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const up = diff > 0 ? diff : 0;
    const down = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + up) / period;
    avgLoss = (avgLoss * (period - 1) + down) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function trueRange(candles: Candle[]): number[] {
  return candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const prevClose = candles[i - 1].c;
    return Math.max(
      c.h - c.l,
      Math.abs(c.h - prevClose),
      Math.abs(c.l - prevClose),
    );
  });
}

/** Wilder-smoothed ATR. */
export function atr(candles: Candle[], period = 14): Series {
  const tr = trueRange(candles);
  const out: Series = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  let prev = sum / period;
  out[period - 1] = prev;

  for (let i = period; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

export type Trend = "UP" | "DOWN";

export interface SupertrendPoint {
  value: number | null;
  trend: Trend | null;
}

/**
 * Supertrend (default 10, 3). Bands ratchet in the direction of the trend and
 * only reset when price closes through the opposite band.
 */
export function supertrend(
  candles: Candle[],
  period = 10,
  multiplier = 3,
): SupertrendPoint[] {
  const out: SupertrendPoint[] = candles.map(() => ({
    value: null,
    trend: null,
  }));
  const atrSeries = atr(candles, period);

  let finalUpper: number | null = null;
  let finalLower: number | null = null;
  let trend: Trend = "UP";

  for (let i = 0; i < candles.length; i++) {
    const a = atrSeries[i];
    if (a === null) continue;

    const c = candles[i];
    const mid = (c.h + c.l) / 2;
    const basicUpper = mid + multiplier * a;
    const basicLower = mid - multiplier * a;
    const prevClose = i > 0 ? candles[i - 1].c : c.c;

    finalUpper =
      finalUpper === null || basicUpper < finalUpper || prevClose > finalUpper
        ? basicUpper
        : finalUpper;

    finalLower =
      finalLower === null || basicLower > finalLower || prevClose < finalLower
        ? basicLower
        : finalLower;

    const prev = out[i - 1];
    if (prev?.trend) {
      if (prev.trend === "UP") {
        trend = c.c < finalLower ? "DOWN" : "UP";
      } else {
        trend = c.c > finalUpper ? "UP" : "DOWN";
      }
    } else {
      trend = c.c >= mid ? "UP" : "DOWN";
    }

    out[i] = { value: trend === "UP" ? finalLower : finalUpper, trend };
  }

  return out;
}

/**
 * Intraday VWAP, reset at the start of every IST trading day, computed from
 * the typical price of each bar.
 */
export function vwapDaily(candles: Candle[]): Series {
  const out: Series = new Array(candles.length).fill(null);
  let dayKey = "";
  let pv = 0;
  let vol = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const key = istParts(c.t).dateKey;
    if (key !== dayKey) {
      dayKey = key;
      pv = 0;
      vol = 0;
    }
    const typical = (c.h + c.l + c.c) / 3;
    // Volume can be absent on some feeds; fall back to an unweighted mean.
    const weight = c.v > 0 ? c.v : 1;
    pv += typical * weight;
    vol += weight;
    out[i] = vol > 0 ? pv / vol : null;
  }

  return out;
}

/** Indices of the candles belonging to the most recent IST trading day. */
export function lastSessionRange(candles: Candle[]): {
  start: number;
  end: number;
  dateKey: string;
} | null {
  if (candles.length === 0) return null;
  const dateKey = istParts(candles[candles.length - 1].t).dateKey;
  let start = candles.length - 1;
  while (start > 0 && istParts(candles[start - 1].t).dateKey === dateKey) {
    start--;
  }
  return { start, end: candles.length - 1, dateKey };
}

export function crossedAbove(
  fast: Series,
  slow: Series,
  i: number,
): boolean {
  if (i < 1) return false;
  const f0 = fast[i - 1];
  const s0 = slow[i - 1];
  const f1 = fast[i];
  const s1 = slow[i];
  if (f0 === null || s0 === null || f1 === null || s1 === null) return false;
  return f0 <= s0 && f1 > s1;
}

export function crossedBelow(
  fast: Series,
  slow: Series,
  i: number,
): boolean {
  if (i < 1) return false;
  const f0 = fast[i - 1];
  const s0 = slow[i - 1];
  const f1 = fast[i];
  const s1 = slow[i];
  if (f0 === null || s0 === null || f1 === null || s1 === null) return false;
  return f0 >= s0 && f1 < s1;
}

export function closes(candles: Candle[]): number[] {
  return candles.map((c) => c.c);
}

export function volumes(candles: Candle[]): number[] {
  return candles.map((c) => c.v);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}
