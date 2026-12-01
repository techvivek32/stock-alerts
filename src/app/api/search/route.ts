import { NextResponse } from "next/server";
import { searchInstruments } from "@/lib/groww/instruments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Symbol lookup over the Groww instrument master. Only NSE cash equities are
 * in the index, so F&O contracts can never be returned here.
 */
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams.get("q") ?? "";
    if (q.trim().length < 1) return NextResponse.json({ results: [] });

    const results = await searchInstruments(q, 25);
    return NextResponse.json({
      results: results.map((i) => ({
        symbol: i.trading_symbol,
        name: i.name,
        growwSymbol: i.groww_symbol,
        exchange: i.exchange,
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
