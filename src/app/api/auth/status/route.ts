import { NextResponse } from "next/server";
import { hasSecret } from "@/lib/auth/session";
import { countUsers } from "@/lib/auth/users";
import { describeConnection } from "@/lib/mongo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public pre-login health check, so the login page can say "MongoDB is down"
 * or "no admin seeded yet" instead of just rejecting the password.
 */
export async function GET() {
  const connection = describeConnection();
  try {
    const users = await countUsers();
    return NextResponse.json({
      mongoOk: true,
      secretConfigured: hasSecret(),
      userCount: users,
      connection,
    });
  } catch (err) {
    return NextResponse.json({
      mongoOk: false,
      secretConfigured: hasSecret(),
      userCount: 0,
      connection,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
