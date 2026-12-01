import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import { resolveWatchlist } from "@/lib/groww/instruments";
import { loadWatchlist, saveWatchlist } from "@/lib/store";
import { DEFAULT_WATCHLIST } from "@/lib/watchlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await bootEngine();
    const symbols = await loadWatchlist();
    let unknown: string[] = [];
    try {
      unknown = (await resolveWatchlist(symbols)).unknown;
    } catch {
      // Instrument list unavailable — show the watchlist unvalidated.
    }
    return NextResponse.json({ symbols, unknown });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      symbols?: unknown;
      reset?: unknown;
    };

    const incoming =
      body.reset === true
        ? [...DEFAULT_WATCHLIST]
        : Array.isArray(body.symbols)
          ? body.symbols.filter((v): v is string => typeof v === "string")
          : null;

    if (!incoming) {
      return NextResponse.json(
        { error: "Body must be { symbols: string[] } or { reset: true }" },
        { status: 400 },
      );
    }
    if (incoming.length > 400) {
      return NextResponse.json(
        {
          error:
            "Watchlist is capped at 400 symbols to stay inside the Groww rate limit",
        },
        { status: 400 },
      );
    }

    const symbols = await saveWatchlist(incoming);
    let unknown: string[] = [];
    try {
      unknown = (await resolveWatchlist(symbols)).unknown;
    } catch {
      // Non-fatal.
    }

    return NextResponse.json({ symbols, unknown });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
