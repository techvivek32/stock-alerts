import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import { restartEngine } from "@/lib/engine";
import { SUPPORTED_INTERVALS } from "@/lib/groww/marketdata";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NUMERIC_BOUNDS: Record<string, [number, number]> = {
  scanIntervalSec: [30, 3600],
  priceRefreshSec: [5, 600],
  minAgree: [1, 3],
  capitalPerTrade: [500, 100_000_000],
  atrTargetMult: [0.2, 20],
  atrStopMult: [0.2, 20],
  volumeMult: [0, 20],
  rsiBuyMin: [0, 100],
  rsiBuyMax: [0, 100],
  rsiSellMin: [0, 100],
  rsiSellMax: [0, 100],
  openingRangeBars: [1, 40],
  cooldownMin: [0, 10_080],
  signalTtlHours: [1, 720],
};

const BOOLEAN_KEYS = [
  "marketHoursOnly",
  "emailEnabled",
  "soundEnabled",
  "autoScan",
] as const;

export async function GET() {
  await bootEngine();
  return NextResponse.json({
    settings: await loadSettings(),
    defaults: DEFAULT_SETTINGS,
    intervals: SUPPORTED_INTERVALS,
  });
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;

    if (body.reset === true) {
      const settings = await saveSettings(DEFAULT_SETTINGS);
      await restartEngine();
      return NextResponse.json({ settings });
    }

    const patch: Partial<Settings> = {};
    const errors: string[] = [];

    for (const [key, [min, max]] of Object.entries(NUMERIC_BOUNDS)) {
      if (!(key in body)) continue;
      const value = Number(body[key]);
      if (!Number.isFinite(value)) {
        errors.push(`${key} must be a number`);
        continue;
      }
      if (value < min || value > max) {
        errors.push(`${key} must be between ${min} and ${max}`);
        continue;
      }
      (patch as Record<string, number>)[key] = value;
    }

    for (const key of BOOLEAN_KEYS) {
      if (key in body) patch[key] = Boolean(body[key]);
    }

    if ("candleInterval" in body) {
      const interval = String(body.candleInterval);
      if (!SUPPORTED_INTERVALS.includes(interval)) {
        errors.push(
          `candleInterval must be one of: ${SUPPORTED_INTERVALS.join(", ")}`,
        );
      } else {
        patch.candleInterval = interval;
      }
    }

    if ("holidays" in body) {
      const raw = Array.isArray(body.holidays) ? body.holidays : [];
      const holidays = raw
        .map((v) => String(v).trim())
        .filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));
      if (holidays.length !== raw.length) {
        errors.push("holidays entries must look like YYYY-MM-DD");
      } else {
        patch.holidays = holidays;
      }
    }

    if (errors.length > 0) {
      return NextResponse.json({ error: errors.join("; ") }, { status: 400 });
    }

    const settings = await saveSettings(patch);

    // Timer intervals are read at start-up, so reload them.
    if (
      "scanIntervalSec" in patch ||
      "priceRefreshSec" in patch ||
      "autoScan" in patch
    ) {
      await restartEngine();
    }

    return NextResponse.json({ settings });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
