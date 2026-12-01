import {
  atr,
  clamp01,
  closes,
  crossedAbove,
  crossedBelow,
  ema,
  lastSessionRange,
  round2,
  rsi,
  sma,
  supertrend,
  volumes,
  vwapDaily,
} from "../indicators";
import type { Candle, Settings, Side, StrategyVote } from "../types";

export interface StrategyContext {
  candles: Candle[];
  settings: Settings;
}

export interface Strategy {
  key: string;
  name: string;
  /** Bars needed before this strategy can produce anything. */
  minBars: number;
  run(ctx: StrategyContext): StrategyVote;
}

/**
 * Each strategy answers two different questions:
 *
 *   trigger      — did the event fire on this bar? (fresh: true)
 *   confirmation — do conditions currently favour this side? (fresh: false)
 *
 * Requiring several *simultaneous* fresh events is so unlikely that it would
 * mute the app almost permanently, so a signal is raised when one strategy
 * triggers and enough others confirm the same direction.
 */
function vote(
  key: string,
  name: string,
  side: Side | null,
  fresh: boolean,
  confidence: number,
  reason: string,
  detail: Record<string, string | number | null> = {},
): StrategyVote {
  return { key, name, side, fresh, confidence: clamp01(confidence), reason, detail };
}

function neutral(
  key: string,
  name: string,
  reason: string,
  detail: Record<string, string | number | null> = {},
): StrategyVote {
  return vote(key, name, null, false, 0, reason, detail);
}

/** 1. EMA 9/21 crossover, gated by RSI, with volume confirming the event. */
export const emaRsiVolume: Strategy = {
  key: "ema_rsi_volume",
  name: "EMA 9/21 + RSI + Volume",
  minBars: 40,
  run({ candles, settings }) {
    const { key, name } = emaRsiVolume;
    const c = closes(candles);
    const i = candles.length - 1;

    const fast = ema(c, 9);
    const slow = ema(c, 21);
    const rsiSeries = rsi(c, 14);
    const volSma = sma(volumes(candles), 20);

    const f = fast[i];
    const s = slow[i];
    const r = rsiSeries[i];
    const vAvg = volSma[i];

    if (f === null || s === null || r === null) {
      return neutral(key, name, "Not enough history");
    }

    const volumeRatio = vAvg && vAvg > 0 ? candles[i].v / vAvg : null;
    const volumeOk =
      volumeRatio === null ? true : volumeRatio >= settings.volumeMult;
    const spread = Math.abs(f - s) / s;

    const detail = {
      ema9: round2(f),
      ema21: round2(s),
      rsi: round2(r),
      volumeRatio: volumeRatio === null ? null : round2(volumeRatio),
    };

    const freshUp =
      crossedAbove(fast, slow, i) || crossedAbove(fast, slow, i - 1);
    const freshDown =
      crossedBelow(fast, slow, i) || crossedBelow(fast, slow, i - 1);

    const rsiBuyOk = r >= settings.rsiBuyMin && r <= settings.rsiBuyMax;
    const rsiSellOk = r >= settings.rsiSellMin && r <= settings.rsiSellMax;

    // Trigger: the crossover just happened, on volume, with RSI in range.
    if (freshUp && rsiBuyOk && volumeOk) {
      return vote(
        key,
        name,
        "BUY",
        true,
        0.55 + spread * 12 + ((volumeRatio ?? 1) - 1) * 0.12,
        `EMA 9 crossed above EMA 21 · RSI ${round2(r)} · volume ${volumeRatio ? `${round2(volumeRatio)}x` : "n/a"} average`,
        detail,
      );
    }
    if (freshDown && rsiSellOk && volumeOk) {
      return vote(
        key,
        name,
        "SELL",
        true,
        0.55 + spread * 12 + ((volumeRatio ?? 1) - 1) * 0.12,
        `EMA 9 crossed below EMA 21 · RSI ${round2(r)} · volume ${volumeRatio ? `${round2(volumeRatio)}x` : "n/a"} average`,
        detail,
      );
    }

    // A crossover happened but a gate blocked it — say which one, and stay out.
    if (freshUp || freshDown) {
      const which = freshUp ? "Bullish" : "Bearish";
      const gate = !volumeOk
        ? `volume only ${volumeRatio ? round2(volumeRatio) : "?"}x average`
        : `RSI ${round2(r)} outside the ${freshUp ? "buy" : "sell"} band`;
      return neutral(key, name, `${which} cross rejected — ${gate}`, detail);
    }

    // Confirmation: no fresh cross, but the faster average is clearly on one
    // side and RSI is not stretched. Volume is not required to agree here,
    // because volume confirms events, not states.
    if (f > s && rsiBuyOk) {
      return vote(
        key,
        name,
        "BUY",
        false,
        0.3 + spread * 8,
        `EMA 9 holding above EMA 21 · RSI ${round2(r)}`,
        detail,
      );
    }
    if (f < s && rsiSellOk) {
      return vote(
        key,
        name,
        "SELL",
        false,
        0.3 + spread * 8,
        `EMA 9 holding below EMA 21 · RSI ${round2(r)}`,
        detail,
      );
    }

    return neutral(
      key,
      name,
      `No crossover and RSI ${round2(r)} is outside both bands`,
      detail,
    );
  },
};

/** 2. Supertrend direction, filtered by the long-term EMA. */
export const supertrendTrend: Strategy = {
  key: "supertrend_ema200",
  name: "Supertrend + EMA 200",
  minBars: 60,
  run({ candles }) {
    const { key, name } = supertrendTrend;
    const c = closes(candles);
    const i = candles.length - 1;

    const st = supertrend(candles, 10, 3);
    const longPeriod =
      candles.length >= 210 ? 200 : Math.max(20, Math.min(100, candles.length - 10));
    const trendEma = ema(c, longPeriod);

    const now = st[i];
    const prev = st[i - 1];
    const baseline = trendEma[i];

    if (!now?.trend || !prev?.trend || baseline === null) {
      return neutral(key, name, "Not enough history");
    }

    const price = c[i];
    const distance = Math.abs(price - baseline) / baseline;
    const detail = {
      supertrend: now.value === null ? null : round2(now.value),
      trend: now.trend,
      [`ema${longPeriod}`]: round2(baseline),
    };

    const flipped = now.trend !== prev.trend;
    const aboveBaseline = price > baseline;

    if (flipped && now.trend === "UP" && aboveBaseline) {
      return vote(
        key,
        name,
        "BUY",
        true,
        0.6 + distance * 6,
        `Supertrend flipped UP with price above EMA ${longPeriod}`,
        detail,
      );
    }
    if (flipped && now.trend === "DOWN" && !aboveBaseline) {
      return vote(
        key,
        name,
        "SELL",
        true,
        0.6 + distance * 6,
        `Supertrend flipped DOWN with price below EMA ${longPeriod}`,
        detail,
      );
    }
    if (flipped) {
      return neutral(
        key,
        name,
        `Supertrend flipped ${now.trend} but price is on the wrong side of EMA ${longPeriod}`,
        detail,
      );
    }

    // Confirmation: trend and baseline point the same way.
    if (now.trend === "UP" && aboveBaseline) {
      return vote(
        key,
        name,
        "BUY",
        false,
        0.32 + distance * 4,
        `Supertrend UP and price above EMA ${longPeriod}`,
        detail,
      );
    }
    if (now.trend === "DOWN" && !aboveBaseline) {
      return vote(
        key,
        name,
        "SELL",
        false,
        0.32 + distance * 4,
        `Supertrend DOWN and price below EMA ${longPeriod}`,
        detail,
      );
    }

    return neutral(
      key,
      name,
      `Supertrend ${now.trend} conflicts with the EMA ${longPeriod} trend`,
      detail,
    );
  },
};

/** 3. Opening-range breakout, confirmed by VWAP. */
export const breakoutVwap: Strategy = {
  key: "breakout_vwap",
  name: "Opening range breakout + VWAP",
  minBars: 30,
  run({ candles, settings }) {
    const { key, name } = breakoutVwap;
    const i = candles.length - 1;

    const session = lastSessionRange(candles);
    if (!session) return neutral(key, name, "No session data");

    const bars = settings.openingRangeBars;
    const rangeEnd = session.start + bars - 1;

    if (rangeEnd >= session.end) {
      return neutral(
        key,
        name,
        `Opening range (${bars} bars) is not complete yet today`,
      );
    }

    let orHigh = -Infinity;
    let orLow = Infinity;
    for (let k = session.start; k <= rangeEnd; k++) {
      orHigh = Math.max(orHigh, candles[k].h);
      orLow = Math.min(orLow, candles[k].l);
    }
    if (!Number.isFinite(orHigh) || !Number.isFinite(orLow)) {
      return neutral(key, name, "Could not measure the opening range");
    }

    const vwap = vwapDaily(candles)[i];
    const price = candles[i].c;
    const volSma = sma(volumes(candles), 20);
    const vAvg = volSma[i];
    const volumeRatio = vAvg && vAvg > 0 ? candles[i].v / vAvg : null;

    const detail = {
      openingHigh: round2(orHigh),
      openingLow: round2(orLow),
      vwap: vwap === null ? null : round2(vwap),
      volumeRatio: volumeRatio === null ? null : round2(volumeRatio),
      session: session.dateKey,
    };

    if (vwap === null) return neutral(key, name, "VWAP unavailable", detail);

    const range = orHigh - orLow;
    const prevClose = candles[i - 1]?.c ?? price;
    const strength =
      range > 0
        ? Math.abs(price - (price > orHigh ? orHigh : orLow)) / range
        : 0;

    const aboveRange = price > orHigh && price > vwap;
    const belowRange = price < orLow && price < vwap;

    // Trigger: the break happened on this bar — the previous close was still
    // inside the range, so we are not chasing a move that already ran.
    if (aboveRange && prevClose <= orHigh) {
      return vote(
        key,
        name,
        "BUY",
        true,
        0.55 + strength * 1.2 + ((volumeRatio ?? 1) - 1) * 0.1,
        `Broke above the opening range high ${round2(orHigh)} while over VWAP ${round2(vwap)}`,
        detail,
      );
    }
    if (belowRange && prevClose >= orLow) {
      return vote(
        key,
        name,
        "SELL",
        true,
        0.55 + strength * 1.2 + ((volumeRatio ?? 1) - 1) * 0.1,
        `Broke below the opening range low ${round2(orLow)} while under VWAP ${round2(vwap)}`,
        detail,
      );
    }

    // Confirmation: the break is older but price is still holding outside.
    if (aboveRange) {
      return vote(
        key,
        name,
        "BUY",
        false,
        0.3 + strength * 0.8,
        `Holding above the opening range high ${round2(orHigh)} and over VWAP`,
        detail,
      );
    }
    if (belowRange) {
      return vote(
        key,
        name,
        "SELL",
        false,
        0.3 + strength * 0.8,
        `Holding below the opening range low ${round2(orLow)} and under VWAP`,
        detail,
      );
    }

    if (price > orHigh || price < orLow) {
      return neutral(
        key,
        name,
        `Outside the opening range but on the wrong side of VWAP ${round2(vwap)}`,
        detail,
      );
    }

    return neutral(
      key,
      name,
      `Inside the opening range ${round2(orLow)}-${round2(orHigh)}`,
      detail,
    );
  },
};

export const STRATEGIES: Strategy[] = [
  emaRsiVolume,
  supertrendTrend,
  breakoutVwap,
];

export interface Consensus {
  votes: StrategyVote[];
  side: Side | null;
  agree: number;
  confidence: number;
  /** The strategy that supplied the fresh event, if any. */
  trigger: string | null;
  /** Set when the consensus was rejected, explaining why. */
  rejected: "conflict" | "no_trigger" | "no_side" | null;
  atr: number | null;
  price: number;
}

export function evaluate(
  candles: Candle[],
  settings: Settings,
): Consensus | null {
  if (candles.length < 30) return null;

  const ctx: StrategyContext = { candles, settings };
  const votes = STRATEGIES.map((s) =>
    candles.length < s.minBars
      ? neutral(s.key, s.name, `Needs ${s.minBars} bars, have ${candles.length}`)
      : s.run(ctx),
  );

  const buys = votes.filter((v) => v.side === "BUY");
  const sells = votes.filter((v) => v.side === "SELL");

  const atrSeries = atr(candles, 14);
  const i = candles.length - 1;

  const base = {
    votes,
    atr: atrSeries[i],
    price: candles[i].c,
  };

  // Votes on both sides mean the strategies genuinely disagree — stay out.
  if (buys.length > 0 && sells.length > 0) {
    return {
      ...base,
      side: null,
      agree: 0,
      confidence: 0,
      trigger: null,
      rejected: "conflict",
    };
  }

  const agreeing = buys.length > 0 ? buys : sells;
  if (agreeing.length === 0) {
    return {
      ...base,
      side: null,
      agree: 0,
      confidence: 0,
      trigger: null,
      rejected: "no_side",
    };
  }

  const side: Side = buys.length > 0 ? "BUY" : "SELL";
  const triggers = agreeing.filter((v) => v.fresh);

  // No fresh event means this is a standing trend, not a new opportunity.
  if (triggers.length === 0) {
    return {
      ...base,
      side: null,
      agree: agreeing.length,
      confidence: 0,
      trigger: null,
      rejected: "no_trigger",
    };
  }

  // Fresh triggers carry more weight than passive confirmations.
  const weighted =
    agreeing.reduce(
      (sum, v) => sum + v.confidence * (v.fresh ? 1 : 0.6),
      0,
    ) / agreeing.reduce((sum, v) => sum + (v.fresh ? 1 : 0.6), 0);

  return {
    ...base,
    side,
    agree: agreeing.length,
    confidence: weighted,
    trigger: triggers[0].name,
    rejected: null,
  };
}
