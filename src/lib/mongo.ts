import { MongoClient, type Db } from "mongodb";

/**
 * MongoDB connection, cached across hot reloads.
 *
 * Next's dev server re-evaluates modules on every change, which would open a
 * new pool each time and eventually exhaust connections. Stashing the promise
 * on globalThis keeps exactly one pool per process.
 *
 * This is the only datastore. Accounts, admin configuration, signals, the
 * alert log, scan history, settings and the watchlist all live here.
 */

const DEFAULT_URI = "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.MONGODB_DB ?? "stock_alert";

declare global {
  // eslint-disable-next-line no-var
  var __stockAlertMongo: Promise<MongoClient> | undefined;
}

function uri(): string {
  return process.env.MONGODB_URI?.trim() || DEFAULT_URI;
}

export function getClient(): Promise<MongoClient> {
  if (!globalThis.__stockAlertMongo) {
    const client = new MongoClient(uri(), {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });
    globalThis.__stockAlertMongo = client.connect().catch((err: unknown) => {
      // Clear the cache so the next request retries instead of reusing a
      // permanently rejected promise.
      globalThis.__stockAlertMongo = undefined;
      throw err;
    });
  }
  return globalThis.__stockAlertMongo;
}

export async function getDb(): Promise<Db> {
  return (await getClient()).db(DB_NAME);
}

export interface UserDoc {
  _id?: unknown;
  email: string;
  passwordHash: string;
  role: "admin" | "viewer";
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
  /** Bumped on password change so old sessions stop validating. */
  tokenVersion: number;
}

export interface AppConfigDoc {
  _id: string;
  /** Where alert emails are sent. Overrides ALERT_EMAIL_TO when set. */
  alertEmail: string | null;
  updatedAt: Date;
  updatedBy: string | null;
}

export async function usersCollection() {
  const db = await getDb();
  const col = db.collection<UserDoc>("users");
  // Idempotent; Mongo ignores a createIndex that already exists.
  await col.createIndex({ email: 1 }, { unique: true });
  return col;
}

export async function appConfigCollection() {
  const db = await getDb();
  return db.collection<AppConfigDoc>("app_config");
}

/** Describe the connection without leaking credentials from the URI. */
export function describeConnection(): { host: string; db: string } {
  const raw = uri();
  let host = raw;
  try {
    const parsed = new URL(raw);
    host = `${parsed.protocol}//${parsed.host}`;
  } catch {
    host = "(unparseable URI)";
  }
  return { host, db: DB_NAME };
}
