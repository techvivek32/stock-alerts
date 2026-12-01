export type Side = "BUY" | "SELL";

/** One OHLCV bar. `t` is epoch milliseconds (UTC instant). */
export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** An NSE/BSE cash-segment equity row from the Groww instrument master. */
export interface Instrument {
  exchange: string;
  trading_symbol: string;
  groww_symbol: string;
  name: string;
  instrument_type: string;
  segment: string;
  isin: string;
}

/** One strategy's opinion on one stock at one moment. */
export interface StrategyVote {
  key: string;
  name: string;
  side: Side | null;
  /**
   * True when this bar produced the event itself (a crossover, a Supertrend
   * flip, a range break) — a *trigger*. False when the strategy merely agrees
   * that conditions currently favour this side — a *confirmation*.
   *
   * A signal needs at least one trigger, so the app reacts to something that
   * just happened rather than to a trend that turned days ago.
   */
  fresh: boolean;
  /** 0..1 — how strongly this strategy likes the call. */
  confidence: number;
  reason: string;
  detail: Record<string, string | number | null>;
}

export type SignalStatus =
  | "OPEN"
  | "TARGET_HIT"
  | "STOP_HIT"
  | "EXPIRED";

export interface Signal {
  id: string;
  symbol: string;
  growwSymbol: string;
  name: string;
  side: Side;

  entry: number;
  target: number;
  stop: number;
  atr: number;

  qty: number;
  estProfit: number;
  estLoss: number;
  riskReward: number;
  targetPct: number;
  stopPct: number;

  votes: StrategyVote[];
  agree: number;
  confidence: number;
  /** Name of the strategy whose fresh event triggered this signal. */
  trigger: string;

  interval: string;
  createdAt: number;

  status: SignalStatus;
  lastPrice: number | null;
  lastPriceAt: number | null;
  pnl: number;
  pnlPct: number;
  peakPnl: number;
  closedAt: number | null;
  closePrice: number | null;
  exitReason: string | null;

  emailSent: boolean;
  /** Set once the browser has shown/played this one, so it only chimes once. */
  seen: boolean;
  /**
   * True when this signal was produced from synthetic demo prices rather than
   * real Groww market data. Recorded so fake positions can never be mistaken
   * for real ones in the P&L totals.
   */
  demo: boolean;
}

export interface Settings {
  candleInterval: string;
  scanIntervalSec: number;
  priceRefreshSec: number;
  minAgree: number;
  capitalPerTrade: number;
  atrTargetMult: number;
  atrStopMult: number;
  volumeMult: number;
  rsiBuyMin: number;
  rsiBuyMax: number;
  rsiSellMin: number;
  rsiSellMax: number;
  openingRangeBars: number;
  cooldownMin: number;
  signalTtlHours: number;
  marketHoursOnly: boolean;
  /** Extra NSE trading holidays as "YYYY-MM-DD" (IST). Weekends are automatic. */
  holidays: string[];
  emailEnabled: boolean;
  soundEnabled: boolean;
  autoScan: boolean;
}

export interface EngineStatus {
  running: boolean;
  demoMode: boolean;
  authOk: boolean;
  authMode: string;
  authError: string | null;
  tokenExpiresAt: number | null;
  marketOpen: boolean;
  marketNote: string;
  watchlistCount: number;
  instrumentsLoadedAt: number | null;
  lastScanStartedAt: number | null;
  lastScanFinishedAt: number | null;
  lastScanDurationMs: number | null;
  lastScanScanned: number;
  lastScanErrors: string[];
  lastPriceRefreshAt: number | null;
  nextScanAt: number | null;
  scanning: boolean;
  emailConfigured: boolean;
  totalSignals: number;
  openSignals: number;
}
