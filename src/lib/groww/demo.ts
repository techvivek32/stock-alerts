/**
 * Synthetic market data so the dashboard is explorable before Groww
 * credentials exist. Prices are a seeded random walk — realistic in shape,
 * meaningless as advice. Everything here is bypassed the moment real
 * credentials are configured.
 */
import { NSE_CLOSE_MIN, NSE_OPEN_MIN, istParts, istToEpoch } from "../time";
import type { Candle } from "../types";

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 — small, fast, deterministic. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INTERVAL_MINUTES: Record<string, number> = {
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

/** Session-aligned bar timestamps, oldest first, weekends skipped. */
function sessionTimestamps(interval: string, wantBars: number): number[] {
  const stepMin = INTERVAL_MINUTES[interval] ?? 1440;
  const out: number[] = [];
  const now = Date.now();

  if (stepMin >= 1440) {
    let cursor = now;
    while (out.length < wantBars) {
      const p = istParts(cursor);
      if (p.weekday !== 0 && p.weekday !== 6) {
        out.push(istToEpoch(p.year, p.month, p.day, 9, 15));
      }
      cursor -= 24 * 60 * 60 * 1000;
    }
    return out.reverse();
  }

  let dayCursor = now;
  while (out.length < wantBars) {
    const p = istParts(dayCursor);
    if (p.weekday !== 0 && p.weekday !== 6) {
      const dayBars: number[] = [];
      for (let m = NSE_OPEN_MIN; m + stepMin <= NSE_CLOSE_MIN; m += stepMin) {
        const ts = istToEpoch(
          p.year,
          p.month,
          p.day,
          Math.floor(m / 60),
          m % 60,
        );
        if (ts <= now) dayBars.push(ts);
      }
      // Prepend whole days so ordering stays oldest-first overall.
      out.unshift(...dayBars);
    }
    dayCursor -= 24 * 60 * 60 * 1000;
  }

  return out.slice(Math.max(0, out.length - wantBars));
}

function basePrice(symbol: string): number {
  const r = rng(hashSeed(symbol));
  return Math.round((80 + r() * 3200) * 100) / 100;
}

/**
 * Every demo series is walked over this many bars regardless of how many the
 * caller wants, then sliced. Without that, asking for 2 bars and asking for
 * 260 would walk different distances from the same seed and end at wildly
 * different prices — which made the live price disagree with the candles the
 * signal was built from.
 */
const WALK_BARS = 420;

export function demoCandles(
  symbol: string,
  interval: string,
  wantBars: number,
): Candle[] {
  const total = Math.max(wantBars, WALK_BARS);
  const timestamps = sessionTimestamps(interval, total);
  const r = rng(hashSeed(`${symbol}|${interval}`));

  let price = basePrice(symbol);
  // Slow-moving drift so trend strategies have something to agree on.
  let drift = (r() - 0.5) * 0.0012;
  const vol = 0.0035 + r() * 0.006;
  const baseVolume = 50_000 + Math.floor(r() * 900_000);

  const candles: Candle[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    if (i % 24 === 0) drift = (r() - 0.5) * 0.0012;

    const open = price;
    const shock = (r() - 0.5) * 2 * vol + drift;
    const close = Math.max(1, open * (1 + shock));
    const wick = open * vol * (0.4 + r());
    const high = Math.max(open, close) + wick * r();
    const low = Math.max(0.5, Math.min(open, close) - wick * r());

    const momentum = Math.abs(shock) / vol;
    const volume = Math.round(baseVolume * (0.45 + r() * 1.1 + momentum * 0.6));

    candles.push({
      t: timestamps[i],
      o: round2(open),
      h: round2(high),
      l: round2(low),
      c: round2(close),
      v: volume,
    });

    price = close;
  }

  return candles.slice(Math.max(0, candles.length - wantBars));
}

/**
 * A price that wobbles gently around the latest synthetic close, so open
 * signals show moving P&L without instantly jumping through their stops.
 */
export function demoLtp(symbol: string): number {
  const last = demoCandles(symbol, "15minute", 1).at(-1);
  const anchor = last ? last.c : basePrice(symbol);
  const tick = Math.floor(Date.now() / 15_000);
  const r = rng(hashSeed(`${symbol}|${tick}`));
  return round2(anchor * (1 + (r() - 0.5) * 0.003));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
