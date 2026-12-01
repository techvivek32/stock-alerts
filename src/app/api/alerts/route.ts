import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import {
  type AlertChannel,
  type AlertStatus,
  alertStats,
  listAlerts,
  listScanRuns,
} from "@/lib/db";
import { ensureMigrated } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS: AlertChannel[] = ["email", "dashboard"];
const STATUSES: AlertStatus[] = ["SENT", "FAILED", "SKIPPED"];

/**
 * The delivery history: which alert went out, when, down which channel, and
 * whether it actually arrived. Also returns recent scan runs so you can see
 * the engine's activity even when it produced no alerts.
 */
export async function GET(request: Request) {
  try {
    await bootEngine();
    await ensureMigrated();
    const params = new URL(request.url).searchParams;

    const rawLimit = Number(params.get("limit") ?? 200);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(1000, rawLimit))
      : 200;

    const channelParam = params.get("channel");
    const statusParam = params.get("status");

    const channel = CHANNELS.includes(channelParam as AlertChannel)
      ? (channelParam as AlertChannel)
      : undefined;
    const status = STATUSES.includes(statusParam as AlertStatus)
      ? (statusParam as AlertStatus)
      : undefined;

    // These are async now that storage is MongoDB. Returning the promises
    // directly would serialise each one as {} without any type error.
    const [alerts, stats, scanRuns] = await Promise.all([
      listAlerts({ limit, channel, status }),
      alertStats(),
      listScanRuns(30),
    ]);

    return NextResponse.json({ alerts, stats, scanRuns });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
