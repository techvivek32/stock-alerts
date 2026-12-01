import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import { getSignals, getStatus, runScan } from "@/lib/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A full ~100-symbol sweep takes well over the default serverless budget. */
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    await bootEngine();
    const url = new URL(request.url);
    // `force=1` scans even when the market is shut — useful for testing.
    const force = url.searchParams.get("force") === "1";

    const result = await runScan(force);
    const [signals, status] = await Promise.all([getSignals(), getStatus()]);

    return NextResponse.json({
      result: {
        scanned: result.scanned,
        newSignals: result.newSignals.length,
        errors: result.errors,
        durationMs: result.durationMs,
        skipped: result.skipped ?? null,
      },
      signals,
      status,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
