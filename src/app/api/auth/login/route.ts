import { NextResponse } from "next/server";
import {
  SESSION_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  createSessionToken,
  hasSecret,
} from "@/lib/auth/session";
import { authenticate } from "@/lib/auth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Crude in-process throttle on failed logins. It is per-server-process and
 * resets on restart, which is enough to blunt password guessing on a
 * single-user dashboard without pulling in a rate-limit service.
 */
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 10 * 60 * 1000;
const attempts = new Map<string, { count: number; first: number }>();

function throttleKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "local";
}

function tooManyAttempts(key: string): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key: string): void {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: Date.now() });
    return;
  }
  entry.count++;
}

export async function POST(request: Request) {
  try {
    if (!hasSecret()) {
      return NextResponse.json(
        {
          error:
            "SESSION_SECRET is not configured. Run npm run seed:admin and add the value it prints to .env.local, then restart the server.",
        },
        { status: 503 },
      );
    }

    const key = throttleKey(request);
    if (tooManyAttempts(key)) {
      return NextResponse.json(
        { error: "Too many failed attempts. Wait 10 minutes and try again." },
        { status: 429 },
      );
    }

    const raw = await request.text();
    let body: { email?: unknown; password?: unknown } = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required" },
        { status: 400 },
      );
    }

    const user = await authenticate(email, password);
    if (!user) {
      recordFailure(key);
      // One message for both cases, so this cannot be used to discover which
      // email addresses have accounts.
      return NextResponse.json(
        { error: "Incorrect email or password" },
        { status: 401 },
      );
    }

    attempts.delete(key);

    const token = await createSessionToken({
      sub: String(user._id),
      email: user.email,
      role: user.role,
      v: user.tokenVersion ?? 0,
    });

    const response = NextResponse.json({
      ok: true,
      user: { email: user.email, role: user.role },
    });

    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const mongoDown = /ECONNREFUSED|serverSelection|topology/i.test(message);
    return NextResponse.json(
      {
        error: mongoDown
          ? "Cannot reach MongoDB. Check the MongoDB service is running and MONGODB_URI is correct."
          : message,
      },
      { status: 500 },
    );
  }
}
