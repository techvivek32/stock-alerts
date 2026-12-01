import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import { getStatus, getUnknownSymbols } from "@/lib/engine";
import { loadSettings } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await bootEngine();
    const [status, settings] = await Promise.all([
      getStatus(),
      loadSettings(),
    ]);
    return NextResponse.json({
      status,
      settings,
      unknownSymbols: getUnknownSymbols(),
      serverTime: Date.now(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
