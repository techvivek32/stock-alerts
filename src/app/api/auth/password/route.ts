import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  verifySessionToken,
} from "@/lib/auth/session";
import { changePassword, findUserById } from "@/lib/auth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }

    const raw = await request.text();
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const current = typeof body.current === "string" ? body.current : "";
    const next = typeof body.next === "string" ? body.next : "";

    if (!current || !next) {
      return NextResponse.json(
        { error: "Both the current and new password are required" },
        { status: 400 },
      );
    }

    const result = await changePassword(session.sub, current, next);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    // changePassword bumped tokenVersion, killing every session including this
    // one — issue a fresh cookie so the admin is not logged out of their own
    // browser while other devices are.
    const user = await findUserById(session.sub);
    const response = NextResponse.json({ ok: true });

    if (user) {
      const fresh = await createSessionToken({
        sub: String(user._id),
        email: user.email,
        role: user.role,
        v: user.tokenVersion ?? 0,
      });
      response.cookies.set(SESSION_COOKIE, fresh, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: SESSION_MAX_AGE_SECONDS,
      });
    }

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
