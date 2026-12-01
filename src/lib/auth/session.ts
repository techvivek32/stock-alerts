import { SignJWT, jwtVerify } from "jose";

/**
 * Session handling: a signed JWT in an httpOnly cookie.
 *
 * `jose` is used rather than a Node-only JWT library because Next's
 * middleware runs on the Edge runtime, where neither MongoDB nor bcrypt can
 * load. Middleware therefore verifies the signature only; anything needing
 * the database happens in a route handler.
 */

export const SESSION_COOKIE = "stock_alert_session";
const ISSUER = "stock-alert";
const AUDIENCE = "stock-alert-dashboard";

/** Sessions last a week; a password change invalidates them sooner. */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface SessionPayload {
  sub: string;
  email: string;
  role: "admin" | "viewer";
  /** Must match the user's current tokenVersion, or the session is dead. */
  v: number;
}

export class MissingSecretError extends Error {
  constructor() {
    super(
      "SESSION_SECRET is not set. Add a long random value to .env.local — run npm run seed:admin to generate one.",
    );
    this.name = "MissingSecretError";
  }
}

function secretKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  // Short secrets make the signature guessable, so refuse rather than warn.
  if (!secret || secret.trim().length < 32) {
    throw new MissingSecretError();
  }
  return new TextEncoder().encode(secret);
}

export function hasSecret(): boolean {
  const secret = process.env.SESSION_SECRET;
  return Boolean(secret && secret.trim().length >= 32);
}

export async function createSessionToken(
  payload: SessionPayload,
): Promise<string> {
  return new SignJWT({
    email: payload.email,
    role: payload.role,
    v: payload.v,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(secretKey());
}

export async function verifySessionToken(
  token: string,
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      (payload.role !== "admin" && payload.role !== "viewer") ||
      typeof payload.v !== "number"
    ) {
      return null;
    }

    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      v: payload.v,
    };
  } catch {
    // Expired, tampered, or signed with a different secret.
    return null;
  }
}

export function sessionCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Browsers reject `secure` cookies over plain http://localhost.
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
