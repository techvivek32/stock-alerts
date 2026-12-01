import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getAlertEmail, isValidEmail, setAlertEmail } from "@/lib/appconfig";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { emailBlocker, smtpConfigured } from "@/lib/notify/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function currentUser() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? verifySessionToken(token) : null;
}

export async function GET() {
  try {
    const setting = await getAlertEmail();
    return NextResponse.json({
      ...setting,
      smtpConfigured: smtpConfigured(),
      blocker: await emailBlocker(),
      envFallback: process.env.ALERT_EMAIL_TO?.trim() || null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const session = await currentUser();
    if (!session) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }
    // Changing where alerts go is an admin action.
    if (session.role !== "admin") {
      return NextResponse.json(
        { error: "Only an admin can change the alert recipient" },
        { status: 403 },
      );
    }

    const raw = await request.text();
    const body = raw ? (JSON.parse(raw) as { email?: unknown }) : {};
    const value = typeof body.email === "string" ? body.email.trim() : "";

    // An empty value clears the override and falls back to ALERT_EMAIL_TO.
    if (value.length > 0 && !isValidEmail(value)) {
      return NextResponse.json(
        { error: `"${value}" is not a valid email address` },
        { status: 400 },
      );
    }

    const setting = await setAlertEmail(value || null, session.email);
    return NextResponse.json({
      ...setting,
      smtpConfigured: smtpConfigured(),
      blocker: await emailBlocker(),
      envFallback: process.env.ALERT_EMAIL_TO?.trim() || null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
