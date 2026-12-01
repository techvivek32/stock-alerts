import crypto from "node:crypto";
import {
  beginScanRun,
  clearAllSignals,
  countDemoSignals,
  countSignals,
  deleteDemoSignals,
  finishScanRun,
  openSymbols,
  recentSignalKeys,
  listOpenSignals,
  listSignals,
  logAlert,
  markSignalsSeen,
  pruneScanRuns,
  pruneSignals,
  upsertSignal,
  upsertSignals,
} from "./db";
import {
  authError,
  authMode,
  getAccessToken,
  isDemoMode,
  tokenExpiresAt,
} from "./groww/auth";
import { mapLimit } from "./groww/client";
import { resolveWatchlist } from "./groww/instruments";
import { fetchCandles, fetchLtpMap } from "./groww/marketdata";
import { round2 } from "./indicators";
import { emailBlocker, emailReady, sendSignalEmail } from "./notify/email";
import { ensureMigrated, loadSettings, loadWatchlist } from "./store";
import { marketState } from "./time";
import type {
  Candle,
  EngineStatus,
  Instrument,
  Settings,
  Signal,
  StrategyVote,
} from "./types";
import { evaluate } from "./strategies";

/** Bars pulled per symbol — enough to warm up a 200-period EMA. */
const BARS_WANTED = 260;
/**
 * Parallel candle requests. The client's per-group rate limiter is the real
 * throttle; this just stops hundreds of promises queueing at once. Kept low
 * because the historical endpoint returned 429s at higher concurrency.
 */
const SCAN_CONCURRENCY = 3;

interface EngineState {
  running: boolean;
  scanning: boolean;
  authOk: boolean;
  authErrorMessage: string | null;
  watchlistCount: number;
  unknownSymbols: string[];
  instrumentsLoadedAt: number | null;
  lastScanStartedAt: number | null;
  lastScanFinishedAt: number | null;
  lastScanDurationMs: number | null;
  lastScanScanned: number;
  lastScanErrors: string[];
  lastPriceRefreshAt: number | null;
  nextScanAt: number | null;
  scanTimer: NodeJS.Timeout | null;
  priceTimer: NodeJS.Timeout | null;
}

const state: EngineState = {
  running: false,
  scanning: false,
  authOk: false,
  authErrorMessage: null,
  watchlistCount: 0,
  unknownSymbols: [],
  instrumentsLoadedAt: null,
  lastScanStartedAt: null,
  lastScanFinishedAt: null,
  lastScanDurationMs: null,
  lastScanScanned: 0,
  lastScanErrors: [],
  lastPriceRefreshAt: null,
  nextScanAt: null,
  scanTimer: null,
  priceTimer: null,
};

/**
 * Build a signal from a consensus reading. Position size comes from the
 * configured rupee budget, and target/stop are ATR multiples so each stock is
 * sized to its own volatility rather than a flat percentage.
 */
function buildSignal(
  instrument: Instrument,
  side: "BUY" | "SELL",
  price: number,
  atrValue: number,
  agree: number,
  confidence: number,
  votes: StrategyVote[],
  trigger: string,
  settings: Settings,
): Signal {
  const risk = atrValue * settings.atrStopMult;
  const reward = atrValue * settings.atrTargetMult;

  const target = side === "BUY" ? price + reward : price - reward;
  const stop = side === "BUY" ? price - risk : price + risk;

  const qty = Math.max(1, Math.floor(settings.capitalPerTrade / price));
  const estProfit = Math.abs(target - price) * qty;
  const estLoss = Math.abs(price - stop) * qty;

  return {
    id: crypto.randomUUID(),
    symbol: instrument.trading_symbol,
    growwSymbol: instrument.groww_symbol,
    name: instrument.name,
    side,
    entry: round2(price),
    target: round2(target),
    stop: round2(stop),
    atr: round2(atrValue),
    qty,
    estProfit: round2(estProfit),
    estLoss: round2(estLoss),
    riskReward: risk > 0 ? round2(reward / risk) : 0,
    targetPct: round2(((target - price) / price) * 100),
    stopPct: round2(((stop - price) / price) * 100),
    votes,
    agree,
    confidence: round2(confidence),
    trigger,
    interval: settings.candleInterval,
    createdAt: Date.now(),
    status: "OPEN",
    lastPrice: round2(price),
    lastPriceAt: Date.now(),
    pnl: 0,
    pnlPct: 0,
    peakPnl: 0,
    closedAt: null,
    closePrice: null,
    exitReason: null,
    emailSent: false,
    seen: false,
    demo: isDemoMode(),
  };
}

/** Mark an open signal against the latest price. */
function applyPrice(signal: Signal, price: number, settings: Settings): void {
  signal.lastPrice = round2(price);
  signal.lastPriceAt = Date.now();

  const direction = signal.side === "BUY" ? 1 : -1;
  const move = (price - signal.entry) * direction;
  signal.pnl = round2(move * signal.qty);
  signal.pnlPct = round2((move / signal.entry) * 100);
  signal.peakPnl = round2(Math.max(signal.peakPnl, signal.pnl));

  if (signal.status !== "OPEN") return;

  const hitTarget =
    signal.side === "BUY" ? price >= signal.target : price <= signal.target;
  const hitStop =
    signal.side === "BUY" ? price <= signal.stop : price >= signal.stop;

  if (hitTarget) {
    signal.status = "TARGET_HIT";
    signal.closedAt = Date.now();
    signal.closePrice = round2(price);
    signal.exitReason = `Target ₹${signal.target} reached`;
    return;
  }
  if (hitStop) {
    signal.status = "STOP_HIT";
    signal.closedAt = Date.now();
    signal.closePrice = round2(price);
    signal.exitReason = `Stop loss ₹${signal.stop} hit`;
    return;
  }

  if (Date.now() - signal.createdAt > settings.signalTtlHours * 3_600_000) {
    signal.status = "EXPIRED";
    signal.closedAt = Date.now();
    signal.closePrice = round2(price);
    signal.exitReason = `No result within ${settings.signalTtlHours}h`;
  }
}

/** Send the email alert for a new signal and record the outcome either way. */
async function dispatchEmail(
  signal: Signal,
  settings: Settings,
  errors: string[],
): Promise<void> {
  if (!settings.emailEnabled) {
    await logAlert({
      signal,
      channel: "email",
      status: "SKIPPED",
      detail: "Email alerts are turned off in settings",
    });
    return;
  }

  const blocker = await emailBlocker();
  if (blocker) {
    await logAlert({
      signal,
      channel: "email",
      status: "SKIPPED",
      detail: blocker,
    });
    return;
  }

  let recipient: string | null = null;
  try {
    recipient = await sendSignalEmail(signal);
    signal.emailSent = recipient !== null;
    await logAlert({
      signal,
      channel: "email",
      status: recipient ? "SENT" : "SKIPPED",
      recipient,
      detail: recipient ? null : "No recipient configured",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    signal.emailSent = false;
    await logAlert({
      signal,
      channel: "email",
      status: "FAILED",
      recipient,
      detail: message,
    });
    errors.push(`Email for ${signal.symbol} failed: ${message}`);
  }
}

export interface ScanResult {
  scanned: number;
  newSignals: Signal[];
  errors: string[];
  durationMs: number;
  skipped?: string;
}

export async function runScan(force = false): Promise<ScanResult> {
  await ensureMigrated();

  if (state.scanning) {
    return {
      scanned: 0,
      newSignals: [],
      errors: [],
      durationMs: 0,
      skipped: "A scan is already running",
    };
  }

  const settings = await loadSettings();
  const market = marketState(Date.now(), settings.holidays);

  if (!force && settings.marketHoursOnly && !market.open) {
    return {
      scanned: 0,
      newSignals: [],
      errors: [],
      durationMs: 0,
      skipped: market.note,
    };
  }

  state.scanning = true;
  state.lastScanStartedAt = Date.now();
  const started = Date.now();
  const runId = await beginScanRun(force, isDemoMode());
  const errors: string[] = [];
  const newSignals: Signal[] = [];

  try {
    if (!isDemoMode()) {
      try {
        await getAccessToken();
        state.authOk = true;
        state.authErrorMessage = null;
      } catch (err) {
        state.authOk = false;
        state.authErrorMessage =
          err instanceof Error ? err.message : String(err);
        await finishScanRun(runId, {
          scanned: 0,
          newSignals: 0,
          errors: [state.authErrorMessage],
          skipped: "Groww authentication failed",
        });
        return {
          scanned: 0,
          newSignals: [],
          errors: [state.authErrorMessage],
          durationMs: Date.now() - started,
          skipped: "Groww authentication failed",
        };
      }
    } else {
      state.authOk = true;
      state.authErrorMessage = null;
    }

    const watchlist = await loadWatchlist();
    const resolved = await resolveWatchlist(watchlist);
    state.watchlistCount = resolved.instruments.length;
    state.unknownSymbols = resolved.unknown;
    state.instrumentsLoadedAt = resolved.loadedAt;

    if (resolved.unknown.length > 0) {
      errors.push(
        `Not found in the Groww instrument list: ${resolved.unknown.join(", ")}`,
      );
    }

    const candleResults = await mapLimit(
      resolved.instruments,
      SCAN_CONCURRENCY,
      async (instrument) => {
        try {
          const candles = await fetchCandles(
            instrument,
            settings.candleInterval,
            BARS_WANTED,
          );
          return { instrument, candles, error: null as string | null };
        } catch (err) {
          return {
            instrument,
            candles: [] as Candle[],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    );

    const cooldownCutoff = Date.now() - settings.cooldownMin * 60_000;
    // Fetched once per scan rather than per stock — 101 symbols previously
    // meant 202 round trips just to check for duplicates.
    const [openNow, recentKeys] = await Promise.all([
      openSymbols(),
      recentSignalKeys(cooldownCutoff),
    ]);
    let scanned = 0;

    for (const result of candleResults) {
      if (result.error) {
        errors.push(`${result.instrument.trading_symbol}: ${result.error}`);
        continue;
      }
      if (result.candles.length < 30) continue;
      scanned++;

      const consensus = evaluate(result.candles, settings);
      if (!consensus?.side) continue;
      if (consensus.agree < settings.minAgree) continue;
      if (consensus.atr === null || consensus.atr <= 0) continue;

      const symbol = result.instrument.trading_symbol;
      if (openNow.has(symbol)) continue;
      if (recentKeys.has(`${symbol}|${consensus.side}`)) continue;

      const signal = buildSignal(
        result.instrument,
        consensus.side,
        consensus.price,
        consensus.atr,
        consensus.agree,
        consensus.confidence,
        consensus.votes,
        consensus.trigger ?? "unknown",
        settings,
      );

      // Persist before notifying, so a crash mid-send cannot lose the signal.
      await upsertSignal(signal);
      openNow.add(symbol);
      recentKeys.add(`${symbol}|${consensus.side}`);
      newSignals.push(signal);
    }

    for (const signal of newSignals) {
      await dispatchEmail(signal, settings, errors);
      await upsertSignal(signal);
    }

    await refreshPrices(settings);

    await pruneSignals();
    await pruneScanRuns();

    state.lastScanScanned = scanned;
    state.lastScanErrors = errors.slice(0, 25);
    state.lastScanFinishedAt = Date.now();
    state.lastScanDurationMs = Date.now() - started;

    await finishScanRun(runId, {
      scanned,
      newSignals: newSignals.length,
      errors,
      skipped: null,
    });

    return {
      scanned,
      newSignals,
      errors: state.lastScanErrors,
      durationMs: state.lastScanDurationMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await finishScanRun(runId, {
      scanned: 0,
      newSignals: newSignals.length,
      errors: [message],
      skipped: "Scan threw",
    });
    throw err;
  } finally {
    state.scanning = false;
    if (state.running) {
      state.nextScanAt = Date.now() + settings.scanIntervalSec * 1000;
    }
  }
}

/** Re-price open signals from a single batched LTP call. */
export async function refreshPrices(
  providedSettings?: Settings,
): Promise<{ updated: number; closed: Signal[]; error: string | null }> {
  await ensureMigrated();
  const settings = providedSettings ?? (await loadSettings());

  const open = await listOpenSignals();
  if (open.length === 0) {
    state.lastPriceRefreshAt = Date.now();
    return { updated: 0, closed: [], error: null };
  }

  const symbols = Array.from(new Set(open.map((s) => s.symbol)));
  let priceMap = new Map<string, number>();

  try {
    const resolved = await resolveWatchlist(symbols);
    priceMap = await fetchLtpMap(resolved.instruments, "CASH");
  } catch (err) {
    return {
      updated: 0,
      closed: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const closed: Signal[] = [];
  const touched: Signal[] = [];

  for (const signal of open) {
    const price = priceMap.get(signal.symbol);
    if (price === undefined) continue;
    applyPrice(signal, price, settings);
    touched.push(signal);
    if (signal.status !== "OPEN") closed.push(signal);
  }

  if (touched.length > 0) await upsertSignals(touched);
  state.lastPriceRefreshAt = Date.now();

  return { updated: touched.length, closed, error: null };
}

export async function getSignals(limit = 500): Promise<Signal[]> {
  await ensureMigrated();
  return listSignals(limit);
}

/**
 * Called when the browser has shown and chimed an alert. This is the
 * dashboard's delivery receipt, so it is recorded in the alert log too.
 */
export async function markSeen(ids: string[]): Promise<number> {
  await ensureMigrated();
  if (ids.length === 0) return 0;

  const wanted = new Set(ids);
  const stored = await listSignals(500);
  const unseen = stored.filter((s) => wanted.has(s.id) && !s.seen);

  for (const signal of unseen) {
    await logAlert({
      signal,
      channel: "dashboard",
      status: "SENT",
      detail: "Shown in the dashboard",
    });
  }

  return markSignalsSeen(ids);
}

export async function clearSignals(): Promise<void> {
  await ensureMigrated();
  await clearAllSignals();
}

/** Drop synthetic signals, e.g. after switching to real Groww data. */
export async function clearDemoSignals(): Promise<number> {
  await ensureMigrated();
  return deleteDemoSignals();
}

export async function getStatus(): Promise<EngineStatus> {
  await ensureMigrated();
  const settings = await loadSettings();
  const market = marketState(Date.now(), settings.holidays);
  const counts = await countSignals();

  return {
    running: state.running,
    demoMode: isDemoMode(),
    authOk: isDemoMode() ? true : state.authOk,
    authMode: authMode(),
    authError: state.authErrorMessage ?? authError(),
    tokenExpiresAt: tokenExpiresAt(),
    marketOpen: market.open,
    marketNote: market.note,
    watchlistCount: state.watchlistCount,
    instrumentsLoadedAt: state.instrumentsLoadedAt,
    lastScanStartedAt: state.lastScanStartedAt,
    lastScanFinishedAt: state.lastScanFinishedAt,
    lastScanDurationMs: state.lastScanDurationMs,
    lastScanScanned: state.lastScanScanned,
    lastScanErrors: state.lastScanErrors,
    lastPriceRefreshAt: state.lastPriceRefreshAt,
    nextScanAt: state.nextScanAt,
    scanning: state.scanning,
    emailConfigured: await emailReady(),
    totalSignals: counts.total,
    openSignals: counts.open,
  };
}

/**
 * Start the background loops. Next.js runs one Node process, so a
 * module-level singleton with timers is enough; `instrumentation.ts` calls
 * this once at boot and the API routes call it defensively.
 */
export async function startEngine(): Promise<void> {
  if (state.running) return;
  await ensureMigrated();

  const settings = await loadSettings();
  state.running = true;

  if (!settings.autoScan) return;

  state.nextScanAt = Date.now() + 3000;

  const tick = async () => {
    try {
      await runScan(false);
    } catch (err) {
      state.lastScanErrors = [err instanceof Error ? err.message : String(err)];
    }
  };

  setTimeout(tick, 3000);
  state.scanTimer = setInterval(tick, settings.scanIntervalSec * 1000);

  state.priceTimer = setInterval(async () => {
    try {
      const current = await loadSettings();
      const market = marketState(Date.now(), current.holidays);
      if (current.marketHoursOnly && !market.open && !isDemoMode()) return;
      await refreshPrices(current);
    } catch {
      // Transient; the next tick retries.
    }
  }, settings.priceRefreshSec * 1000);
}

export function stopEngine(): void {
  if (state.scanTimer) clearInterval(state.scanTimer);
  if (state.priceTimer) clearInterval(state.priceTimer);
  state.scanTimer = null;
  state.priceTimer = null;
  state.running = false;
  state.nextScanAt = null;
}

/** Pick up changed timings after settings are saved. */
export async function restartEngine(): Promise<void> {
  stopEngine();
  await startEngine();
}

export function getUnknownSymbols(): string[] {
  return state.unknownSymbols;
}
