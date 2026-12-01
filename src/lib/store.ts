import { promises as fs } from "node:fs";
import path from "node:path";
import { kvGet, kvSet } from "./db";
import type { Settings } from "./types";
import { DEFAULT_WATCHLIST } from "./watchlist";

/**
 * Settings and watchlist live in MongoDB's `kv` collection; only the
 * downloaded instrument CSV stays on disk, because it is a bulk cache rather
 * than application state.
 */

const DATA_DIR = path.join(process.cwd(), "data");

export const DEFAULT_SETTINGS: Settings = {
  candleInterval: "15minute",
  scanIntervalSec: 300,
  priceRefreshSec: 20,
  minAgree: 2,
  capitalPerTrade: 25000,
  atrTargetMult: 2,
  atrStopMult: 1,
  volumeMult: 1.3,
  rsiBuyMin: 40,
  rsiBuyMax: 70,
  rsiSellMin: 30,
  rsiSellMax: 60,
  openingRangeBars: 4,
  cooldownMin: 90,
  signalTtlHours: 48,
  marketHoursOnly: true,
  holidays: [],
  emailEnabled: true,
  soundEnabled: true,
  autoScan: true,
};

/**
 * Kept as a no-op so call sites read the same. There is nothing to migrate
 * now that MongoDB is the only store.
 */
export async function ensureMigrated(): Promise<void> {}

export async function loadSettings(): Promise<Settings> {
  const stored = (await kvGet<Partial<Settings>>("settings")) ?? {};
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await kvSet("settings", next);
  return next;
}

export async function loadWatchlist(): Promise<string[]> {
  const stored = await kvGet<string[]>("watchlist");
  if (!stored || !Array.isArray(stored) || stored.length === 0) {
    // A deliberately emptied watchlist is stored as [] and respected.
    return stored && Array.isArray(stored) ? [] : [...DEFAULT_WATCHLIST];
  }
  return stored;
}

export async function saveWatchlist(symbols: string[]): Promise<string[]> {
  const clean = Array.from(
    new Set(
      symbols
        .map((s) => String(s).trim().toUpperCase())
        .filter((s) => s.length > 0 && s.length <= 32),
    ),
  );
  await kvSet("watchlist", clean);
  return clean;
}

// ---------------------------------------------------------------------------
// Instrument CSV cache (bulk file, not application state)
// ---------------------------------------------------------------------------

export async function cacheWrite(file: string, body: string): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(path.join(DATA_DIR, file), body, "utf8");
}

export async function cacheRead(
  file: string,
  maxAgeMs: number,
): Promise<string | null> {
  try {
    const target = path.join(DATA_DIR, file);
    const stat = await fs.stat(target);
    if (Date.now() - stat.mtimeMs > maxAgeMs) return null;
    return await fs.readFile(target, "utf8");
  } catch {
    return null;
  }
}
