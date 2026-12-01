import crypto from "node:crypto";
import { nextSixAmIst, parseGrowwTime } from "../time";
import { generateTotp } from "./totp";

export const GROWW_BASE = "https://api.groww.in";
export const TOKEN_PATH = "/v1/token/api/access";

export type AuthMode = "token" | "secret" | "totp" | "demo" | "none";

interface CachedToken {
  token: string;
  expiresAt: number;
}

let cached: CachedToken | null = null;
let inFlight: Promise<string> | null = null;
let lastError: string | null = null;

/**
 * Which credential set to use.
 *
 * `GROWW_AUTH_MODE` forces a choice, which matters when more than one set is
 * present — otherwise the order below decides, and someone who adds a TOTP
 * secret while an old API secret is still in the file would silently keep
 * using the old one.
 */
export function authMode(): AuthMode {
  if (process.env.GROWW_DEMO_MODE === "true") return "demo";

  const key = process.env.GROWW_API_KEY;
  const forced = process.env.GROWW_AUTH_MODE?.trim().toLowerCase();

  if (forced === "totp") {
    return key && process.env.GROWW_TOTP_SECRET ? "totp" : "none";
  }
  if (forced === "secret") {
    return key && process.env.GROWW_API_SECRET ? "secret" : "none";
  }
  if (forced === "token") {
    return process.env.GROWW_ACCESS_TOKEN ? "token" : "none";
  }

  if (process.env.GROWW_ACCESS_TOKEN) return "token";
  if (key && process.env.GROWW_API_SECRET) return "secret";
  if (key && process.env.GROWW_TOTP_SECRET) return "totp";
  return "none";
}

/**
 * Credential sets that are present but not being used, so the UI can point
 * out that a newly added TOTP secret is being ignored.
 */
export function unusedCredentials(): string[] {
  const active = authMode();
  const present: string[] = [];
  if (process.env.GROWW_ACCESS_TOKEN) present.push("token");
  if (process.env.GROWW_API_KEY && process.env.GROWW_API_SECRET) {
    present.push("secret");
  }
  if (process.env.GROWW_API_KEY && process.env.GROWW_TOTP_SECRET) {
    present.push("totp");
  }
  return present.filter((m) => m !== active);
}

/** True when we have no usable credentials, so the app runs on synthetic data. */
export function isDemoMode(): boolean {
  const mode = authMode();
  return mode === "demo" || mode === "none";
}

export function authError(): string | null {
  return lastError;
}

export function tokenExpiresAt(): number | null {
  return cached?.expiresAt ?? null;
}

export function clearToken(): void {
  cached = null;
  inFlight = null;
}

/**
 * Groww's approval flow signs `secret + timestamp` with SHA-256.
 * The timestamp is epoch *seconds* and is accepted for 10 minutes.
 */
function approvalBody(secret: string): Record<string, string> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const checksum = crypto
    .createHash("sha256")
    .update(secret + timestamp)
    .digest("hex");
  return { key_type: "approval", checksum, timestamp };
}

function totpBody(totpSecret: string): Record<string, string> {
  // Groww issues a base32 TOTP seed; the standard 6-digit / 30-second code.
  const code = generateTotp(totpSecret);
  return { key_type: "totp", totp: code };
}

async function requestToken(): Promise<string> {
  const mode = authMode();

  if (mode === "token") {
    const token = process.env.GROWW_ACCESS_TOKEN!;
    cached = { token, expiresAt: nextSixAmIst(Date.now()) };
    lastError = null;
    return token;
  }

  if (mode !== "secret" && mode !== "totp") {
    throw new Error(
      "No Groww credentials configured. Set GROWW_ACCESS_TOKEN, or GROWW_API_KEY with GROWW_API_SECRET / GROWW_TOTP_SECRET in .env.local",
    );
  }

  const apiKey = process.env.GROWW_API_KEY!;
  const body =
    mode === "secret"
      ? approvalBody(process.env.GROWW_API_SECRET!)
      : totpBody(process.env.GROWW_TOTP_SECRET!);

  // Without an explicit timeout a stalled connection hangs the whole scan
  // loop, because every request waits on this one token.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  let res: Response;
  let text: string;
  try {
    res = await fetch(`${GROWW_BASE}${TOKEN_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-VERSION": "1.0",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: controller.signal,
    });
    text = await res.text();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        "Groww did not respond to the token request within 20 seconds. Check your internet connection.",
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    // Groww keys are issued per login type. An "approval" key sent with
    // key_type=totp (or the reverse) comes back as "Invalid type provided",
    // which gives no hint that the key itself is the wrong kind.
    if (/invalid type/i.test(text)) {
      throw new Error(
        mode === "totp"
          ? 'Groww says "Invalid type provided". GROWW_API_KEY is not a TOTP key — the key issued with "Generate TOTP token" is a different key from the one issued for the approval/secret flow. Paste the API key shown alongside your TOTP secret, not the older one.'
          : 'Groww says "Invalid type provided". GROWW_API_KEY does not match this login type — it looks like a TOTP key being used with the approval/secret flow. Either set GROWW_AUTH_MODE=totp with GROWW_TOTP_SECRET, or paste the API key that was issued with the secret.',
      );
    }

    // Groww answers a bad checksum with a generic "Invalid credentials", which
    // sends people hunting for a wrong key when the usual cause is that the
    // server is still holding the values it read at startup.
    if (
      mode === "secret" &&
      (res.status === 400 || /invalid credentials/i.test(text))
    ) {
      throw new Error(
        `Groww rejected the credentials (HTTP ${res.status}). The most common cause is editing .env.local without restarting — environment variables are read once at startup, so stop the server and run npm run dev again. Also check the secret has no surrounding quotes or stray spaces, and that today's key is approved on the Groww Trading APIs page. Response: ${text.slice(0, 200)}`,
      );
    }

    throw new Error(
      `Token request failed (HTTP ${res.status}): ${text.slice(0, 400)}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Token response was not JSON: ${text.slice(0, 200)}`);
  }

  const payload = parsed as {
    token?: string;
    expiry?: string | number;
    // The docs show `isActive`, but the live API returns `active`.
    isActive?: boolean;
    active?: boolean;
    status?: string;
    error?: { message?: string; code?: string };
  };

  if (!payload.token) {
    const msg =
      payload.error?.message ??
      `No token in response: ${text.slice(0, 200)}`;
    throw new Error(msg);
  }
  if (payload.isActive === false || payload.active === false) {
    throw new Error(
      "Groww returned an inactive token — approve today's API key on the Groww Trading APIs page.",
    );
  }

  const parsedExpiry = payload.expiry ? parseGrowwTime(payload.expiry) : NaN;
  const expiresAt = Number.isFinite(parsedExpiry)
    ? parsedExpiry
    : nextSixAmIst(Date.now());

  cached = { token: payload.token, expiresAt };
  lastError = null;
  return payload.token;
}

/**
 * Returns a valid access token, generating one if needed. Concurrent callers
 * share a single in-flight request — the token endpoint allows only 150 calls
 * per 24 hours, so we must not stampede it.
 */
export async function getAccessToken(): Promise<string> {
  // Refresh a minute early to avoid racing the 06:00 IST cutoff.
  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return cached.token;
  }
  if (inFlight) return inFlight;

  inFlight = requestToken()
    .catch((err: unknown) => {
      lastError = err instanceof Error ? err.message : String(err);
      cached = null;
      throw err;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}
