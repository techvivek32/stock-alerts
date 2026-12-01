import { NextResponse } from "next/server";
import { bootEngine } from "@/lib/boot";
import { mapLimit } from "@/lib/groww/client";
import { resolveWatchlist } from "@/lib/groww/instruments";
import { fetchCandles } from "@/lib/groww/marketdata";
import { loadSettings, loadWatchlist } from "@/lib/store";
import { STRATEGIES, evaluate } from "@/lib/strategies";
import type { Candle } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface StrategyTally {
  key: string;
  name: string;
  buy: number;
  sell: number;
  neutral: number;
  /** Votes where this strategy's own event fired on the latest bar. */
  triggers: number;
  /** The most common reasons a stock was passed over, with counts. */
  topReasons: { reason: string; count: number }[];
}

/**
 * Explains the current scan rather than acting on it: how each strategy voted
 * across the watchlist, and how many stocks cleared the consensus bar. This is
 * the tool for answering "why am I not getting any alerts?" — usually the
 * answer is that nothing crossed over, which is normal.
 */
export async function GET() {
  try {
    await bootEngine();
    const settings = await loadSettings();
    const watchlist = await loadWatchlist();
    const resolved = await resolveWatchlist(watchlist);

    const tallies = new Map<string, StrategyTally>();
    const reasonCounts = new Map<string, Map<string, number>>();

    for (const s of STRATEGIES) {
      tallies.set(s.key, {
        key: s.key,
        name: s.name,
        buy: 0,
        sell: 0,
        neutral: 0,
        triggers: 0,
        topReasons: [],
      });
      reasonCounts.set(s.key, new Map());
    }

    let evaluated = 0;
    let tooShort = 0;
    let conflicted = 0;
    let belowThreshold = 0;
    let noTrigger = 0;
    const ready: {
      symbol: string;
      side: string;
      agree: number;
      confidence: number;
      trigger: string | null;
    }[] = [];
    const errors: string[] = [];

    const results = await mapLimit(
      resolved.instruments,
      6,
      async (instrument) => {
        try {
          const candles = await fetchCandles(
            instrument,
            settings.candleInterval,
            260,
          );
          return { instrument, candles, error: null as string | null };
        } catch (err) {
          return {
            instrument,
            candles: [] as Candle[],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
    );

    for (const r of results) {
      if (r.error) {
        errors.push(`${r.instrument.trading_symbol}: ${r.error}`);
        continue;
      }
      if (r.candles.length < 30) {
        tooShort++;
        continue;
      }

      const consensus = evaluate(r.candles, settings);
      if (!consensus) {
        tooShort++;
        continue;
      }
      evaluated++;

      for (const vote of consensus.votes) {
        const tally = tallies.get(vote.key);
        if (!tally) continue;
        if (vote.fresh && vote.side) tally.triggers++;
        if (vote.side === "BUY") tally.buy++;
        else if (vote.side === "SELL") tally.sell++;
        else {
          tally.neutral++;
          // Collapse numbers out of the reason so similar ones group together.
          const generic = vote.reason
            .replace(/-?\d+(\.\d+)?/g, "N")
            .slice(0, 90);
          const bucket = reasonCounts.get(vote.key)!;
          bucket.set(generic, (bucket.get(generic) ?? 0) + 1);
        }
      }

      if (consensus.rejected === "conflict") {
        conflicted++;
      } else if (consensus.rejected === "no_trigger") {
        noTrigger++;
      } else if (consensus.side && consensus.agree >= settings.minAgree) {
        ready.push({
          symbol: r.instrument.trading_symbol,
          side: consensus.side,
          agree: consensus.agree,
          confidence: Number(consensus.confidence.toFixed(2)),
          trigger: consensus.trigger,
        });
      } else if (consensus.side) {
        belowThreshold++;
      }
    }

    for (const [key, bucket] of reasonCounts) {
      const tally = tallies.get(key)!;
      tally.topReasons = [...bucket.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 4);
    }

    return NextResponse.json({
      interval: settings.candleInterval,
      minAgree: settings.minAgree,
      watchlistCount: resolved.instruments.length,
      evaluated,
      tooShort,
      strategies: [...tallies.values()],
      consensus: {
        wouldSignal: ready.length,
        belowMinAgree: belowThreshold,
        noFreshTrigger: noTrigger,
        conflicting: conflicted,
        candidates: ready.slice(0, 20),
      },
      errors: errors.slice(0, 20),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
