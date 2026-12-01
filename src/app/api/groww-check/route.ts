import { NextResponse } from "next/server";
import {
  authMode,
  clearToken,
  getAccessToken,
  isDemoMode,
  tokenExpiresAt,
} from "@/lib/groww/auth";
import { getInstrumentIndex, resolveWatchlist } from "@/lib/groww/instruments";
import { fetchCandles, fetchLtpMap } from "@/lib/groww/marketdata";
import { loadSettings } from "@/lib/store";
import { istParts } from "@/lib/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface Step {
  name: string;
  ok: boolean;
  skipped?: boolean;
  ms: number;
  detail: string;
  /** What to do when this step fails. */
  hint?: string;
}

/** Describe a credential without ever revealing it. */
function describeSecret(value: string | undefined): {
  present: boolean;
  problem: string | null;
} {
  if (!value || value.trim().length === 0) {
    return { present: false, problem: "not set" };
  }
  if (value !== value.trim()) {
    return { present: true, problem: "has leading or trailing whitespace" };
  }
  if (/^["'].*["']$/.test(value)) {
    return {
      present: true,
      problem: "is wrapped in quotes — remove them, .env needs the bare value",
    };
  }
  if (/^(your_|paste_|xxx|<)/i.test(value)) {
    return {
      present: true,
      problem: "is still the placeholder text from the template",
    };
  }
  if (value.length < 6) {
    return { present: true, problem: `looks too short (${value.length} chars)` };
  }
  return { present: true, problem: null };
}

/**
 * End-to-end check of the real Groww connection: credentials, token, the
 * instrument master, a live price and a candle series. Every failure comes
 * back with the reason and the fix. No secret value is ever returned.
 */
export async function GET() {
  const steps: Step[] = [];
  const started = Date.now();

  const timed = async (
    name: string,
    hint: string,
    fn: () => Promise<string>,
  ): Promise<boolean> => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ name, ok: true, ms: Date.now() - t0, detail });
      return true;
    } catch (err) {
      steps.push({
        name,
        ok: false,
        ms: Date.now() - t0,
        detail: err instanceof Error ? err.message : String(err),
        hint,
      });
      return false;
    }
  };

  // --- 1. Credentials present and well formed -----------------------------
  const mode = authMode();
  const key = describeSecret(process.env.GROWW_API_KEY);
  const secret = describeSecret(process.env.GROWW_API_SECRET);
  const totp = describeSecret(process.env.GROWW_TOTP_SECRET);
  const token = describeSecret(process.env.GROWW_ACCESS_TOKEN);

  const credProblems = [
    key.present && key.problem ? `GROWW_API_KEY ${key.problem}` : null,
    secret.present && secret.problem
      ? `GROWW_API_SECRET ${secret.problem}`
      : null,
    totp.present && totp.problem ? `GROWW_TOTP_SECRET ${totp.problem}` : null,
    token.present && token.problem
      ? `GROWW_ACCESS_TOKEN ${token.problem}`
      : null,
  ].filter(Boolean) as string[];

  const haveCreds = mode === "token" || mode === "secret" || mode === "totp";

  steps.push({
    name: "Credentials in .env.local",
    ok: haveCreds && credProblems.length === 0,
    ms: 0,
    detail: !haveCreds
      ? "No Groww credentials found — the app is running on synthetic demo data"
      : credProblems.length > 0
        ? credProblems.join("; ")
        : `Found ${
            mode === "secret"
              ? "GROWW_API_KEY + GROWW_API_SECRET"
              : mode === "totp"
                ? "GROWW_API_KEY + GROWW_TOTP_SECRET"
                : "GROWW_ACCESS_TOKEN"
          }`,
    hint: !haveCreds
      ? "Put GROWW_API_KEY and GROWW_API_SECRET in .env.local (not .env.local.example), uncommented, then restart the server with npm run dev"
      : credProblems.length > 0
        ? "Fix the value in .env.local and restart the server"
        : undefined,
  });

  if (!haveCreds || isDemoMode()) {
    return NextResponse.json({
      live: false,
      demoMode: true,
      authMode: mode,
      steps,
      summary:
        mode === "demo"
          ? "GROWW_DEMO_MODE=true is forcing synthetic data. Comment it out in .env.local for real prices."
          : "Running on synthetic demo data. Add your Groww credentials to .env.local and restart to go live.",
      totalMs: Date.now() - started,
    });
  }

  // --- 2. Access token ----------------------------------------------------
  clearToken(); // always prove a fresh mint rather than trusting the cache
  const tokenOk = await timed(
    "Groww access token",
    "Check the key is approved for today on the Groww Trading APIs page (keys reset daily at 06:00 IST), and that the API subscription is active.",
    async () => {
      await getAccessToken();
      const exp = tokenExpiresAt();
      return exp
        ? `Token issued, valid until ${istParts(exp).dateKey} ${String(istParts(exp).hour).padStart(2, "0")}:${String(istParts(exp).minute).padStart(2, "0")} IST`
        : "Token issued";
    },
  );

  // --- 3. Instrument master ----------------------------------------------
  const instrumentsOk = await timed(
    "Instrument master (NSE cash equities)",
    "This is a plain CSV download and needs no auth — check your internet connection or proxy.",
    async () => {
      const index = await getInstrumentIndex();
      return `${index.bySymbol.size.toLocaleString("en-IN")} NSE cash equities loaded (F&O excluded)`;
    },
  );

  // --- 4. Live price ------------------------------------------------------
  if (tokenOk && instrumentsOk) {
    await timed(
      "Live price (LTP)",
      "Your credentials work, but this endpoint is refused. Live quotes need the paid Groww API plan (around Rs499/month) — the free tier covers only orders and portfolio.",
      async () => {
        const { instruments } = await resolveWatchlist(["RELIANCE", "INFY"]);
        if (instruments.length === 0) {
          throw new Error("RELIANCE and INFY were not found in the instrument list");
        }
        const prices = await fetchLtpMap(instruments, "CASH");
        if (prices.size === 0) {
          throw new Error("The LTP call returned no prices");
        }
        return [...prices.entries()]
          .map(([sym, p]) => `${sym} ₹${p}`)
          .join(" · ");
      },
    );

    // --- 5. Historical candles -------------------------------------------
    const settings = await loadSettings();
    await timed(
      "Historical candles",
      "Historical candles need the same paid plan as live quotes. Subscribe on the Groww Trading APIs page, then run this check again.",
      async () => {
        const { instruments } = await resolveWatchlist(["RELIANCE"]);
        if (instruments.length === 0) throw new Error("RELIANCE not found");
        const candles = await fetchCandles(
          instruments[0],
          settings.candleInterval,
          260,
        );
        if (candles.length === 0) {
          throw new Error("No candles returned");
        }
        const last = candles[candles.length - 1];
        const p = istParts(last.t);
        return `${candles.length} × ${settings.candleInterval} bars, latest ${p.dateKey} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")} IST at ₹${last.c}`;
      },
    );
  } else {
    steps.push({
      name: "Live price and candles",
      ok: false,
      skipped: true,
      ms: 0,
      detail: "Skipped because an earlier step failed",
    });
  }

  const failed = steps.filter((s) => !s.ok && !s.skipped);
  const live = failed.length === 0;

  return NextResponse.json({
    live,
    demoMode: false,
    authMode: mode,
    steps,
    summary: live
      ? "Connected to Groww. Real market data is flowing — scans will use live prices."
      : `${failed.length} check${failed.length === 1 ? "" : "s"} failed. See the detail on each row below.`,
    totalMs: Date.now() - started,
  });
}
