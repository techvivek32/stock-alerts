import { cacheRead, cacheWrite } from "../store";
import type { Instrument } from "../types";
import { isDemoMode } from "./auth";

const INSTRUMENT_CSV_URL =
  "https://growwapi-assets.groww.in/instruments/instrument.csv";
const CACHE_FILE = "instruments.csv";
const CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Minimal RFC-4180 parser — company names contain commas and quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface InstrumentIndex {
  loadedAt: number;
  /** Keyed by trading_symbol, NSE cash equities only. */
  bySymbol: Map<string, Instrument>;
}

let index: InstrumentIndex | null = null;
let loading: Promise<InstrumentIndex> | null = null;

function demoIndex(symbols: string[]): InstrumentIndex {
  const bySymbol = new Map<string, Instrument>();
  for (const s of symbols) {
    bySymbol.set(s, {
      exchange: "NSE",
      trading_symbol: s,
      groww_symbol: `NSE-${s}`,
      name: `${s} (demo)`,
      instrument_type: "EQ",
      segment: "CASH",
      isin: "",
    });
  }
  return { loadedAt: Date.now(), bySymbol };
}

function buildIndex(csv: string): InstrumentIndex {
  const rows = parseCsv(csv);
  if (rows.length === 0) throw new Error("Instrument CSV was empty");

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);

  const iExchange = col("exchange");
  const iTradingSymbol = col("trading_symbol");
  const iGrowwSymbol = col("groww_symbol");
  const iName = col("name");
  const iType = col("instrument_type");
  const iSegment = col("segment");
  const iIsin = col("isin");

  if (iTradingSymbol < 0 || iGrowwSymbol < 0 || iSegment < 0) {
    throw new Error(
      `Instrument CSV is missing expected columns. Saw: ${header.join(", ")}`,
    );
  }

  const bySymbol = new Map<string, Instrument>();
  const get = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length < 3) continue;

    const segment = get(row, iSegment).toUpperCase();
    const type = get(row, iType).toUpperCase();
    const exchange = get(row, iExchange).toUpperCase();

    // Equity cash only. This is where F&O is excluded: FNO-segment rows and
    // FUT/CE/PE instrument types never enter the index, so nothing downstream
    // can emit a derivatives signal.
    if (segment !== "CASH") continue;
    if (type !== "EQ") continue;
    if (exchange !== "NSE") continue;

    const tradingSymbol = get(row, iTradingSymbol).toUpperCase();
    if (!tradingSymbol) continue;

    bySymbol.set(tradingSymbol, {
      exchange,
      trading_symbol: tradingSymbol,
      groww_symbol: get(row, iGrowwSymbol) || `NSE-${tradingSymbol}`,
      name: get(row, iName) || tradingSymbol,
      instrument_type: type,
      segment,
      isin: get(row, iIsin),
    });
  }

  if (bySymbol.size === 0) {
    throw new Error("No NSE cash equities found in the instrument CSV");
  }

  return { loadedAt: Date.now(), bySymbol };
}

async function fetchCsv(): Promise<string> {
  const cached = await cacheRead(CACHE_FILE, CACHE_MAX_AGE_MS);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(INSTRUMENT_CSV_URL, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Instrument CSV download failed: HTTP ${res.status}`);
    }
    const text = await res.text();
    await cacheWrite(CACHE_FILE, text);
    return text;
  } catch (err) {
    // Fall back to a stale cache rather than failing the whole scan.
    const stale = await cacheRead(CACHE_FILE, Number.MAX_SAFE_INTEGER);
    if (stale) return stale;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function getInstrumentIndex(
  demoSymbols: string[] = [],
): Promise<InstrumentIndex> {
  if (isDemoMode()) {
    if (!index || index.bySymbol.size !== demoSymbols.length) {
      index = demoIndex(demoSymbols);
    }
    return index;
  }

  if (index && Date.now() - index.loadedAt < CACHE_MAX_AGE_MS) return index;
  if (loading) return loading;

  loading = fetchCsv()
    .then((csv) => {
      index = buildIndex(csv);
      return index;
    })
    .finally(() => {
      loading = null;
    });

  return loading;
}

export interface ResolvedWatchlist {
  instruments: Instrument[];
  unknown: string[];
  loadedAt: number;
}

/** Map watchlist symbols onto real instruments, reporting any that don't exist. */
export async function resolveWatchlist(
  symbols: string[],
): Promise<ResolvedWatchlist> {
  const idx = await getInstrumentIndex(symbols);
  const instruments: Instrument[] = [];
  const unknown: string[] = [];

  for (const raw of symbols) {
    const symbol = raw.trim().toUpperCase();
    if (!symbol) continue;
    const found = idx.bySymbol.get(symbol);
    if (found) instruments.push(found);
    else unknown.push(symbol);
  }

  return { instruments, unknown, loadedAt: idx.loadedAt };
}

export async function searchInstruments(
  query: string,
  limit = 25,
): Promise<Instrument[]> {
  const q = query.trim().toUpperCase();
  if (!q) return [];

  const idx = await getInstrumentIndex();
  const starts: Instrument[] = [];
  const contains: Instrument[] = [];

  for (const inst of idx.bySymbol.values()) {
    if (inst.trading_symbol.startsWith(q)) {
      starts.push(inst);
    } else if (
      inst.trading_symbol.includes(q) ||
      inst.name.toUpperCase().includes(q)
    ) {
      contains.push(inst);
    }
    if (starts.length >= limit) break;
  }

  return [...starts, ...contains].slice(0, limit);
}
