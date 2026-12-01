/**
 * One-time import of the old SQLite database into MongoDB.
 *
 *   node --env-file-if-exists=.env.local scripts/migrate-sqlite-to-mongo.mjs
 *
 * Safe to re-run: every write is an upsert keyed on the original id, so
 * nothing is duplicated. The SQLite file is left untouched — delete it
 * yourself once you are satisfied the data arrived.
 */
import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";

const GREEN = "\u001b[32m";
const YELLOW = "\u001b[33m";
const RED = "\u001b[31m";
const DIM = "\u001b[2m";
const RESET = "\u001b[0m";

const SQLITE_PATH = path.join(process.cwd(), "data", "stock-alert.db");
const URI = process.env.MONGODB_URI?.trim() || "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.MONGODB_DB || "stock_alert";

async function main() {
  console.log("\nSQLite -> MongoDB migration\n");

  if (!fs.existsSync(SQLITE_PATH)) {
    console.log(`  ${YELLOW}No SQLite database found${RESET} at ${SQLITE_PATH}`);
    console.log(`  ${DIM}Nothing to migrate.${RESET}\n`);
    return;
  }

  let Database;
  try {
    ({ default: Database } = await import("better-sqlite3"));
  } catch {
    console.log(`  ${RED}better-sqlite3 is not installed${RESET}`);
    console.log(
      `  ${DIM}Run: npm install better-sqlite3  (then uninstall it afterwards)${RESET}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const sqlite = new Database(SQLITE_PATH, { readonly: true });
  const client = new MongoClient(URI, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(DB_NAME);

  try {
    // ---- signals ----------------------------------------------------------
    const signals = sqlite.prepare("SELECT * FROM signals").all();
    if (signals.length > 0) {
      const ops = signals.map((r) => ({
        updateOne: {
          filter: { _id: r.id },
          update: {
            $set: {
              symbol: r.symbol,
              growwSymbol: r.groww_symbol,
              name: r.name,
              side: r.side,
              entry: r.entry,
              target: r.target,
              stop: r.stop,
              atr: r.atr,
              qty: r.qty,
              estProfit: r.est_profit,
              estLoss: r.est_loss,
              riskReward: r.risk_reward,
              targetPct: r.target_pct,
              stopPct: r.stop_pct,
              votes: safeJson(r.votes, []),
              agree: r.agree,
              confidence: r.confidence,
              trigger: r.trigger_name || "unknown",
              interval: r.interval,
              createdAt: r.created_at,
              status: r.status,
              lastPrice: r.last_price,
              lastPriceAt: r.last_price_at,
              pnl: r.pnl,
              pnlPct: r.pnl_pct,
              peakPnl: r.peak_pnl,
              closedAt: r.closed_at,
              closePrice: r.close_price,
              exitReason: r.exit_reason,
              emailSent: r.email_sent === 1,
              seen: r.seen === 1,
              demo: r.demo === 1,
            },
          },
          upsert: true,
        },
      }));
      await db.collection("signals").bulkWrite(ops, { ordered: false });
    }
    const realCount = signals.filter((r) => r.demo !== 1).length;
    console.log(
      `  ${GREEN}signals${RESET}     ${signals.length} imported ${DIM}(${realCount} real, ${signals.length - realCount} demo)${RESET}`,
    );

    // ---- alert_log --------------------------------------------------------
    const alerts = sqlite.prepare("SELECT * FROM alert_log").all();
    if (alerts.length > 0) {
      await db
        .collection("alert_log")
        .createIndex({ signalId: 1, channel: 1 }, { unique: true });
      await db.collection("alert_log").bulkWrite(
        alerts.map((r) => ({
          updateOne: {
            filter: { signalId: r.signal_id, channel: r.channel },
            update: {
              $set: {
                signalId: r.signal_id,
                symbol: r.symbol,
                side: r.side,
                channel: r.channel,
                recipient: r.recipient,
                status: r.status,
                detail: r.detail,
                entry: r.entry,
                target: r.target,
                stop: r.stop,
                estProfit: r.est_profit,
                agree: r.agree,
                sentAt: r.sent_at,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    console.log(`  ${GREEN}alert_log${RESET}   ${alerts.length} imported`);

    // ---- scan_runs --------------------------------------------------------
    const runs = sqlite.prepare("SELECT * FROM scan_runs").all();
    if (runs.length > 0) {
      // Keyed on startedAt so a re-run does not duplicate history.
      await db.collection("scan_runs").bulkWrite(
        runs.map((r) => ({
          updateOne: {
            filter: { startedAt: r.started_at },
            update: {
              $set: {
                startedAt: r.started_at,
                finishedAt: r.finished_at,
                durationMs: r.duration_ms,
                scanned: r.scanned,
                newSignals: r.new_signals,
                errorCount: r.error_count,
                errors: safeJson(r.errors, null),
                skipped: r.skipped,
                forced: r.forced === 1,
                demo: r.demo === 1,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    console.log(`  ${GREEN}scan_runs${RESET}   ${runs.length} imported`);

    // ---- kv (settings, watchlist) ----------------------------------------
    const kv = sqlite.prepare("SELECT * FROM kv").all();
    for (const row of kv) {
      await db
        .collection("kv")
        .updateOne(
          { _id: row.key },
          { $set: { value: safeJson(row.value, null), updatedAt: new Date() } },
          { upsert: true },
        );
    }
    console.log(`  ${GREEN}kv${RESET}          ${kv.length} imported`);

    // ---- verify -----------------------------------------------------------
    console.log("");
    const inMongo = await db.collection("signals").countDocuments();
    const alertsInMongo = await db.collection("alert_log").countDocuments();
    console.log(
      `  verification: MongoDB now holds ${inMongo} signals, ${alertsInMongo} alert-log rows`,
    );

    if (inMongo >= signals.length) {
      console.log(`\n  ${GREEN}Migration complete.${RESET}`);
      console.log(
        `  ${DIM}The SQLite file is untouched at data/stock-alert.db — delete it${RESET}`,
      );
      console.log(`  ${DIM}once you have confirmed the dashboard looks right.${RESET}\n`);
    } else {
      console.log(`\n  ${RED}Count mismatch — check the data before deleting anything.${RESET}\n`);
      process.exitCode = 1;
    }
  } finally {
    sqlite.close();
    await client.close();
  }
}

function safeJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

main().catch((err) => {
  console.log(`\n  ${RED}Failed${RESET}: ${err.message}\n`);
  process.exitCode = 1;
});
