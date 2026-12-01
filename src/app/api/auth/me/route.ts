import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { findUserById } from "@/lib/auth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Who is signed in. This is where the tokenVersion check happens — middleware
 * runs on Edge and cannot reach MongoDB, so a session invalidated by a
 * password change is caught here.
 */
export async function GET() {
  try {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    const user = await findUserById(session.sub);
    if (!user || (user.tokenVersion ?? 0) !== session.v) {
      return NextResponse.json(
        { user: null, error: "Session expired — sign in again" },
        { status: 401 },
      );
    }

    return NextResponse.json({
      user: {
        email: user.email,
        role: user.role,
        lastLoginAt: user.lastLoginAt,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { user: null, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
