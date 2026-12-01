import { type AppConfigDoc, appConfigCollection } from "./mongo";

/**
 * Admin-editable configuration, stored in MongoDB.
 *
 * The alert recipient lives here rather than in .env.local so it can be
 * changed from the dashboard without touching a file or restarting. The env
 * variable remains a fallback for a fresh install.
 */

const CONFIG_ID = "singleton";

/** Cached briefly so the scan loop does not hit Mongo for every email. */
let cache: { value: AppConfigDoc | null; at: number } | null = null;
const CACHE_MS = 10_000;

export function invalidateAppConfigCache(): void {
  cache = null;
}

async function read(): Promise<AppConfigDoc | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const col = await appConfigCollection();
  const value = await col.findOne({ _id: CONFIG_ID });
  cache = { value, at: Date.now() };
  return value;
}

/** Basic shape check — the real test is whether SMTP accepts it. */
export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export interface AlertEmailSetting {
  email: string | null;
  /** Where the value came from, so the UI can explain itself. */
  source: "dashboard" | "env" | "none";
}

export async function getAlertEmail(): Promise<AlertEmailSetting> {
  try {
    const config = await read();
    if (config?.alertEmail) {
      return { email: config.alertEmail, source: "dashboard" };
    }
  } catch {
    // Mongo unreachable — fall through to the env fallback so alerts still
    // go somewhere rather than failing outright.
  }

  const fromEnv = process.env.ALERT_EMAIL_TO?.trim();
  if (fromEnv) return { email: fromEnv, source: "env" };

  return { email: null, source: "none" };
}

export async function setAlertEmail(
  email: string | null,
  updatedBy: string | null,
): Promise<AlertEmailSetting> {
  const col = await appConfigCollection();
  const value = email && email.trim().length > 0 ? email.trim() : null;

  await col.updateOne(
    { _id: CONFIG_ID },
    {
      $set: {
        alertEmail: value,
        updatedAt: new Date(),
        updatedBy,
      },
    },
    { upsert: true },
  );

  invalidateAppConfigCache();
  return getAlertEmail();
}
