import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import {
  clearDemoSignals,
  clearSignals,
  getSignals,
  getStatus,
  markSeen,
} from "@/lib/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await bootEngine();
    const [signals, status] = await Promise.all([getSignals(), getStatus()]);
    return NextResponse.json({ signals, status, serverTime: Date.now() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

/** Mark alerts as seen so the dashboard chimes for each one only once. */
export async function POST(request: Request) {
  try {
    // A keepalive/beacon request can arrive with an empty body, and
    // request.json() throws on that — read the text and parse defensively.
    const raw = await request.text();
    let body: { seen?: unknown } = {};
    if (raw.trim().length > 0) {
      try {
        body = JSON.parse(raw) as { seen?: unknown };
      } catch {
        return NextResponse.json(
          { error: "Body must be JSON: { seen: string[] }" },
          { status: 400 },
        );
      }
    }

    const ids = Array.isArray(body.seen)
      ? body.seen.filter((v): v is string => typeof v === "string")
      : [];
    await markSeen(ids);
    return NextResponse.json({ ok: true, marked: ids.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    // ?demo=1 removes only synthetic signals, keeping anything real.
    if (new URL(request.url).searchParams.get("demo") === "1") {
      const removed = await clearDemoSignals();
      return NextResponse.json({ ok: true, removed });
    }
    await clearSignals();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
