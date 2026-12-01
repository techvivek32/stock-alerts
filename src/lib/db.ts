import type { Collection } from "mongodb";
import { getDb } from "./mongo";
import type { Signal, StrategyVote } from "./types";

/**
 * MongoDB storage for everything the app persists: accounts and config live
 * alongside signals, the alert log and scan history in one database.
 *
 * Every function here is async. The previous SQLite implementation was
 * synchronous, so each call site now awaits — and the scan loop batches its
 * lookups instead of querying once per stock.
 */

export type AlertChannel = "email" | "dashboard";
export type AlertStatus = "SENT" | "FAILED" | "SKIPPED";

export interface AlertLogEntry {
  id: string;
  signalId: string;
  symbol: string;
  side: string;
  channel: AlertChannel;
  recipient: string | null;
  status: AlertStatus;
  detail: string | null;
  entry: number;
  target: number;
  stop: number;
  estProfit: number;
  agree: number;
  sentAt: number;
}

export interface ScanRunRow {
  id: string;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  scanned: number;
  newSignals: number;
  errorCount: number;
  skipped: string | null;
  forced: number;
  demo: number;
}

interface SignalDoc extends Omit<Signal, "id"> {
  _id: string;
}

interface AlertDoc {
  _id?: unknown;
  signalId: string;
  symbol: string;
  side: string;
  channel: AlertChannel;
  recipient: string | null;
  status: AlertStatus;
  detail: string | null;
  entry: number;
  target: number;
  stop: number;
  estProfit: number;
  agree: number;
  sentAt: number;
}

interface ScanRunDoc {
  _id?: unknown;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  scanned: number;
  newSignals: number;
  errorCount: number;
  errors: string[] | null;
  skipped: string | null;
  forced: boolean;
  demo: boolean;
}

interface KvDoc {
  _id: string;
  value: unknown;
  updatedAt: Date;
}

let indexesReady: Promise<void> | null = null;

/** Create indexes once per process; Mongo ignores ones that already exist. */
async function ensureIndexes(): Promise<void> {
  indexesReady ??= (async () => {
    const db = await getDb();
    await Promise.all([
      db.collection("signals").createIndex({ createdAt: -1 }),
      db.collection("signals").createIndex({ status: 1 }),
      db
        .collection("signals")
        .createIndex({ symbol: 1, side: 1, createdAt: -1 }),
      db.collection("signals").createIndex({ demo: 1 }),
      db.collection("alert_log").createIndex({ sentAt: -1 }),
      db
        .collection("alert_log")
        .createIndex({ signalId: 1, channel: 1 }, { unique: true }),
      db.collection("scan_runs").createIndex({ startedAt: -1 }),
    ]);
  })().catch((err: unknown) => {
    indexesReady = null;
    throw err;
  });
  return indexesReady;
}

async function signals(): Promise<Collection<SignalDoc>> {
  await ensureIndexes();
  return (await getDb()).collection<SignalDoc>("signals");
}

async function alerts(): Promise<Collection<AlertDoc>> {
  await ensureIndexes();
  return (await getDb()).collection<AlertDoc>("alert_log");
}

async function scans(): Promise<Collection<ScanRunDoc>> {
  await ensureIndexes();
  return (await getDb()).collection<ScanRunDoc>("scan_runs");
}

async function kv(): Promise<Collection<KvDoc>> {
  return (await getDb()).collection<KvDoc>("kv");
}

// ---------------------------------------------------------------------------
// Key/value (settings, watchlist)
// ---------------------------------------------------------------------------

export async function kvGet<T>(key: string): Promise<T | null> {
  const doc = await (await kv()).findOne({ _id: key });
  return doc ? (doc.value as T) : null;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (
    await kv()
  ).updateOne(
    { _id: key },
    { $set: { value, updatedAt: new Date() } },
    { upsert: true },
  );
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

function toSignal(doc: SignalDoc): Signal {
  const { _id, ...rest } = doc;
  return { ...rest, id: _id, votes: (rest.votes ?? []) as StrategyVote[] };
}

function toDoc(signal: Signal): SignalDoc {
  const { id, ...rest } = signal;
  return { _id: id, ...rest };
}

export async function upsertSignal(signal: Signal): Promise<void> {
  const doc = toDoc(signal);
  const { _id, ...fields } = doc;
  await (await signals()).updateOne(
    { _id },
    { $set: fields },
    { upsert: true },
  );
}

export async function upsertSignals(list: Signal[]): Promise<void> {
  if (list.length === 0) return;
  const col = await signals();
  await col.bulkWrite(
    list.map((signal) => {
      const { _id, ...fields } = toDoc(signal);
      return {
        updateOne: {
          filter: { _id },
          update: { $set: fields },
          upsert: true,
        },
      };
    }),
    { ordered: false },
  );
}

export async function listSignals(limit = 500): Promise<Signal[]> {
  const docs = await (await signals())
    .find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
  return docs.map(toSignal);
}

export async function listOpenSignals(): Promise<Signal[]> {
  const docs = await (await signals())
    .find({ status: "OPEN" })
    .sort({ createdAt: -1 })
    .toArray();
  return docs.map(toSignal);
}

/**
 * Symbols with an open call. Fetched once per scan rather than queried per
 * stock, which previously meant one round trip for every symbol.
 */
export async function openSymbols(): Promise<Set<string>> {
  const docs = await (await signals())
    .find({ status: "OPEN" }, { projection: { symbol: 1 } })
    .toArray();
  return new Set(docs.map((d) => d.symbol));
}

/** "SYMBOL|SIDE" keys signalled since `since`, for the cooldown check. */
export async function recentSignalKeys(since: number): Promise<Set<string>> {
  const docs = await (await signals())
    .find(
      { createdAt: { $gt: since } },
      { projection: { symbol: 1, side: 1 } },
    )
    .toArray();
  return new Set(docs.map((d) => `${d.symbol}|${d.side}`));
}

export async function markSignalsSeen(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await (await signals()).updateMany(
    { _id: { $in: ids }, seen: false },
    { $set: { seen: true } },
  );
  return result.modifiedCount;
}

export async function countSignals(): Promise<{
  total: number;
  open: number;
}> {
  const col = await signals();
  const [total, open] = await Promise.all([
    col.countDocuments(),
    col.countDocuments({ status: "OPEN" }),
  ]);
  return { total, open };
}

export async function clearAllSignals(): Promise<void> {
  const [sigCol, alertCol] = await Promise.all([signals(), alerts()]);
  await Promise.all([sigCol.deleteMany({}), alertCol.deleteMany({})]);
}

export async function deleteDemoSignals(): Promise<number> {
  const sigCol = await signals();
  const demoDocs = await sigCol
    .find({ demo: true }, { projection: { _id: 1 } })
    .toArray();
  if (demoDocs.length === 0) return 0;

  const ids = demoDocs.map((d) => d._id);
  const alertCol = await alerts();
  await alertCol.deleteMany({ signalId: { $in: ids } });
  const result = await sigCol.deleteMany({ _id: { $in: ids } });
  return result.deletedCount;
}

export async function countDemoSignals(): Promise<number> {
  return (await signals()).countDocuments({ demo: true });
}

/** Keep the collection bounded without losing anything still open. */
export async function pruneSignals(keep = 2000): Promise<number> {
  const col = await signals();
  const total = await col.countDocuments();
  if (total <= keep) return 0;

  // Find the cutoff, then delete closed signals older than it.
  const cutoffDoc = await col
    .find({}, { projection: { createdAt: 1 } })
    .sort({ createdAt: -1 })
    .skip(keep)
    .limit(1)
    .next();
  if (!cutoffDoc) return 0;

  const result = await col.deleteMany({
    status: { $ne: "OPEN" },
    createdAt: { $lte: cutoffDoc.createdAt },
  });
  return result.deletedCount;
}

// ---------------------------------------------------------------------------
// Alert log
// ---------------------------------------------------------------------------

export async function logAlert(params: {
  signal: Signal;
  channel: AlertChannel;
  status: AlertStatus;
  recipient?: string | null;
  detail?: string | null;
  sentAt?: number;
}): Promise<void> {
  const { signal, channel, status } = params;
  await (
    await alerts()
  ).updateOne(
    { signalId: signal.id, channel },
    {
      $set: {
        symbol: signal.symbol,
        side: signal.side,
        recipient: params.recipient ?? null,
        status,
        detail: params.detail ?? null,
        entry: signal.entry,
        target: signal.target,
        stop: signal.stop,
        estProfit: signal.estProfit,
        agree: signal.agree,
        sentAt: params.sentAt ?? Date.now(),
      },
      $setOnInsert: { signalId: signal.id, channel },
    },
    { upsert: true },
  );
}

export async function listAlerts(
  options: {
    limit?: number;
    channel?: AlertChannel;
    status?: AlertStatus;
  } = {},
): Promise<AlertLogEntry[]> {
  const filter: Record<string, unknown> = {};
  if (options.channel) filter.channel = options.channel;
  if (options.status) filter.status = options.status;

  const docs = await (await alerts())
    .find(filter)
    .sort({ sentAt: -1 })
    .limit(options.limit ?? 200)
    .toArray();

  return docs.map((d) => ({
    id: String(d._id),
    signalId: d.signalId,
    symbol: d.symbol,
    side: d.side,
    channel: d.channel,
    recipient: d.recipient,
    status: d.status,
    detail: d.detail,
    entry: d.entry,
    target: d.target,
    stop: d.stop,
    estProfit: d.estProfit,
    agree: d.agree,
    sentAt: d.sentAt,
  }));
}

export async function alertStats(): Promise<{
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  byChannel: { channel: string; count: number }[];
  lastSentAt: number | null;
}> {
  const col = await alerts();

  const [totals] = await col
    .aggregate<{
      total: number;
      sent: number;
      failed: number;
      skipped: number;
      lastSentAt: number | null;
    }>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          sent: { $sum: { $cond: [{ $eq: ["$status", "SENT"] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ["$status", "FAILED"] }, 1, 0] } },
          skipped: {
            $sum: { $cond: [{ $eq: ["$status", "SKIPPED"] }, 1, 0] },
          },
          lastSentAt: {
            $max: { $cond: [{ $eq: ["$status", "SENT"] }, "$sentAt", null] },
          },
        },
      },
    ])
    .toArray();

  const byChannel = await col
    .aggregate<{ channel: string; count: number }>([
      { $group: { _id: "$channel", count: { $sum: 1 } } },
      { $project: { _id: 0, channel: "$_id", count: 1 } },
      { $sort: { count: -1 } },
    ])
    .toArray();

  return {
    total: totals?.total ?? 0,
    sent: totals?.sent ?? 0,
    failed: totals?.failed ?? 0,
    skipped: totals?.skipped ?? 0,
    byChannel,
    lastSentAt: totals?.lastSentAt ?? null,
  };
}

// ---------------------------------------------------------------------------
// Scan history
// ---------------------------------------------------------------------------

export async function beginScanRun(
  forced: boolean,
  demo: boolean,
): Promise<string> {
  const result = await (
    await scans()
  ).insertOne({
    startedAt: Date.now(),
    finishedAt: null,
    durationMs: null,
    scanned: 0,
    newSignals: 0,
    errorCount: 0,
    errors: null,
    skipped: null,
    forced,
    demo,
  });
  return String(result.insertedId);
}

export async function finishScanRun(
  id: string,
  result: {
    scanned: number;
    newSignals: number;
    errors: string[];
    skipped?: string | null;
  },
): Promise<void> {
  const col = await scans();
  const { ObjectId } = await import("mongodb");
  if (!ObjectId.isValid(id)) return;

  const _id = new ObjectId(id);
  const doc = await col.findOne({ _id });
  const now = Date.now();

  await col.updateOne(
    { _id },
    {
      $set: {
        finishedAt: now,
        durationMs: doc ? now - doc.startedAt : null,
        scanned: result.scanned,
        newSignals: result.newSignals,
        errorCount: result.errors.length,
        errors: result.errors.length > 0 ? result.errors.slice(0, 50) : null,
        skipped: result.skipped ?? null,
      },
    },
  );
}

export async function listScanRuns(limit = 50): Promise<ScanRunRow[]> {
  const docs = await (await scans())
    .find({})
    .sort({ startedAt: -1 })
    .limit(limit)
    .toArray();

  return docs.map((d) => ({
    id: String(d._id),
    startedAt: d.startedAt,
    finishedAt: d.finishedAt,
    durationMs: d.durationMs,
    scanned: d.scanned,
    newSignals: d.newSignals,
    errorCount: d.errorCount,
    skipped: d.skipped,
    forced: d.forced ? 1 : 0,
    demo: d.demo ? 1 : 0,
  }));
}

export async function pruneScanRuns(keep = 500): Promise<number> {
  const col = await scans();
  const total = await col.countDocuments();
  if (total <= keep) return 0;

  const cutoff = await col
    .find({}, { projection: { startedAt: 1 } })
    .sort({ startedAt: -1 })
    .skip(keep)
    .limit(1)
    .next();
  if (!cutoff) return 0;

  const result = await col.deleteMany({
    startedAt: { $lte: cutoff.startedAt },
  });
  return result.deletedCount;
}
