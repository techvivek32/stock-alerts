/**
 * Standalone Groww connectivity check.
 *
 *   npm run check:groww
 *
 * Runs without the Next.js server so it can be used to diagnose credentials
 * and subscription problems in isolation. It performs the same four calls the
 * app relies on: mint a token, load the instrument master, read a live price,
 * and pull a candle series.
 *
 * It never prints a credential or a token.
 */
import crypto from "node:crypto";

const BASE = "https://api.groww.in";
const INSTRUMENT_CSV =
  "https://growwapi-assets.groww.in/instruments/instrument.csv";

const GREEN = "\u001b[32m";
const RED = "\u001b[31m";
const YELLOW = "\u001b[33m";
const DIM = "\u001b[2m";
const RESET = "\u001b[0m";

const ok = (m) => console.log(`  ${GREEN}OK${RESET}  ${m}`);
const bad = (m) => console.log(`  ${RED}FAIL${RESET}  ${m}`);
const warn = (m) => console.log(`  ${YELLOW}!${RESET}  ${m}`);
const dim = (m) => console.log(`      ${DIM}${m}${RESET}`);

async function withTimeout(promiseFactory, ms, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await promiseFactory(controller.signal);
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`${label} timed out after ${ms / 1000}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "X-API-VERSION": "1.0",
  };
}

/** Mirrors authMode() in src/lib/groww/auth.ts, including the override. */
function resolveMode() {
  const forced = process.env.GROWW_AUTH_MODE?.trim().toLowerCase();
  const key = process.env.GROWW_API_KEY;
  if (forced === "totp") return key && process.env.GROWW_TOTP_SECRET ? "totp" : null;
  if (forced === "secret") return key && process.env.GROWW_API_SECRET ? "secret" : null;
  if (forced === "token") return process.env.GROWW_ACCESS_TOKEN ? "token" : null;
  if (process.env.GROWW_ACCESS_TOKEN) return "token";
  if (key && process.env.GROWW_API_SECRET) return "secret";
  if (key && process.env.GROWW_TOTP_SECRET) return "totp";
  return null;
}

async function getToken() {
  const mode = resolveMode();

  if (mode === "token") {
    warn("Using GROWW_ACCESS_TOKEN directly (expires daily at 06:00 IST)");
    return process.env.GROWW_ACCESS_TOKEN;
  }

  const apiKey = process.env.GROWW_API_KEY;
  const secret = process.env.GROWW_API_SECRET;
  const totpSecret = process.env.GROWW_TOTP_SECRET;

  if (!apiKey) {
    throw new Error(
      "GROWW_API_KEY is not set. Put it in .env.local (not .env.local.example).",
    );
  }

  let body;
  if (mode === "totp") {
    const code = totp(totpSecret);
    dim(`TOTP code generated: ${code.slice(0, 2)}**** (valid ~30s)`);
    body = { key_type: "totp", totp: code };
  } else if (secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const checksum = crypto
      .createHash("sha256")
      .update(secret + timestamp)
      .digest("hex");
    body = { key_type: "approval", checksum, timestamp };
  } else {
    throw new Error("Set GROWW_API_SECRET or GROWW_TOTP_SECRET in .env.local");
  }

  const res = await withTimeout(
    (signal) =>
      fetch(`${BASE}/v1/token/api/access`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-API-VERSION": "1.0",
        },
        body: JSON.stringify(body),
        signal,
      }),
    20_000,
    "Token request",
  );

  const text = await res.text();
  if (!res.ok) {
    if (/invalid type/i.test(text)) {
      throw new Error(
        mode === "totp"
          ? 'Groww says "Invalid type provided" — GROWW_API_KEY is not a TOTP key. The key shown with "Generate TOTP token" is a DIFFERENT key from the approval/secret one. Paste the key that appeared next to your TOTP secret.'
          : 'Groww says "Invalid type provided" — GROWW_API_KEY does not match this login type. If this key came from "Generate TOTP token", set GROWW_AUTH_MODE=totp and GROWW_TOTP_SECRET.',
      );
    }
    throw new Error(`Token request returned HTTP ${res.status}: ${text.slice(0, 300)}`);
  }

  const json = JSON.parse(text);
  if (!json.token) {
    throw new Error(`No token in response: ${text.slice(0, 300)}`);
  }
  if (json.active === false || json.isActive === false) {
    throw new Error("Groww returned an inactive token — approve the key for today.");
  }

  ok(`Token issued${json.expiry ? `, expires ${json.expiry} IST` : ""}`);
  if (json.sessionName) dim(`session: ${json.sessionName}`);
  return json.token;
}

/** RFC 6238 TOTP, matching src/lib/groww/totp.ts. */
function totp(secret) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.toUpperCase().replace(/\s+/g, "").replace(/=+$/, "");
  const bytes = [];
  let buf = 0;
  let bits = 0;
  for (const c of clean) {
    const i = A.indexOf(c);
    if (i === -1) throw new Error(`Invalid base32 character "${c}" in TOTP secret`);
    buf = (buf << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buf >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const d = crypto.createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const o = d[d.length - 1] & 0x0f;
  const bin =
    ((d[o] & 0x7f) << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
  return String(bin % 1e6).padStart(6, "0");
}

async function main() {
  console.log("\nGroww connection check\n");

  // 1. Credentials
  const resolved = resolveMode();
  const mode =
    resolved === "token"
      ? "access token"
      : resolved === "secret"
        ? "api key + secret"
        : resolved === "totp"
          ? "api key + TOTP"
          : null;

  if (!mode) {
    bad("No usable credentials found in .env.local");
    const forced = process.env.GROWW_AUTH_MODE?.trim().toLowerCase();
    if (forced) {
      dim(`GROWW_AUTH_MODE=${forced} is set, but the values it needs are missing:`);
      dim(
        forced === "totp"
          ? "  it needs GROWW_API_KEY and GROWW_TOTP_SECRET, both uncommented"
          : forced === "secret"
            ? "  it needs GROWW_API_KEY and GROWW_API_SECRET, both uncommented"
            : "  it needs GROWW_ACCESS_TOKEN, uncommented",
      );
    } else {
      dim("Add GROWW_API_KEY and GROWW_API_SECRET, then run this again.");
    }
    process.exitCode = 1;
    return;
  }
  if (process.env.GROWW_DEMO_MODE === "true") {
    warn("GROWW_DEMO_MODE=true — the app will ignore these and use fake data");
  }
  ok(`Credentials found (${mode})`);

  // 2. Token
  let token;
  try {
    token = await getToken();
  } catch (err) {
    bad(`Token: ${err.message}`);
    dim("Keys reset daily at 06:00 IST and must be approved for the day on");
    dim("the Groww Trading APIs page. Check the API subscription is active.");
    process.exitCode = 1;
    return;
  }

  // 3. Instrument master
  let growwSymbol = "NSE-RELIANCE";
  try {
    const t0 = Date.now();
    const res = await withTimeout(
      (signal) => fetch(INSTRUMENT_CSV, { signal }),
      90_000,
      "Instrument CSV",
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const csv = await res.text();
    const lines = csv.split("\n");
    const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
    const iSeg = header.indexOf("segment");
    const iType = header.indexOf("instrument_type");
    const iExch = header.indexOf("exchange");
    const iTs = header.indexOf("trading_symbol");
    const iGs = header.indexOf("groww_symbol");

    let equities = 0;
    let fno = 0;
    for (let i = 1; i < lines.length; i++) {
      const row = lines[i].split(",");
      if (row.length < 5) continue;
      const seg = (row[iSeg] || "").trim().toUpperCase();
      if (seg === "FNO") fno++;
      if (
        seg === "CASH" &&
        (row[iType] || "").trim().toUpperCase() === "EQ" &&
        (row[iExch] || "").trim().toUpperCase() === "NSE"
      ) {
        equities++;
        if ((row[iTs] || "").trim().toUpperCase() === "RELIANCE") {
          growwSymbol = (row[iGs] || growwSymbol).trim();
        }
      }
    }
    ok(
      `Instrument master: ${equities.toLocaleString("en-IN")} NSE cash equities (${Date.now() - t0}ms)`,
    );
    dim(`${fno.toLocaleString("en-IN")} F&O rows present and excluded by the app`);
    dim(`RELIANCE groww_symbol = ${growwSymbol}`);
  } catch (err) {
    bad(`Instrument master: ${err.message}`);
    process.exitCode = 1;
  }

  // 4. Live price
  try {
    const t0 = Date.now();
    const res = await withTimeout(
      (signal) =>
        fetch(
          `${BASE}/v1/live-data/ltp?segment=CASH&exchange_symbols=NSE_RELIANCE,NSE_INFY`,
          { headers: headers(token), signal },
        ),
      20_000,
      "LTP request",
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 250)}`);
    const json = JSON.parse(text);
    const payload = json.payload ?? {};
    const entries = Object.entries(payload);
    if (entries.length === 0) throw new Error("no prices returned");
    ok(
      `Live price (${Date.now() - t0}ms): ` +
        entries.map(([k, v]) => `${k} Rs${v}`).join("  "),
    );
  } catch (err) {
    bad(`Live price: ${err.message}`);
    dim("Live quotes are NOT in the Groww free trial — check your subscription.");
    process.exitCode = 1;
  }

  // 5. Historical candles
  try {
    const t0 = Date.now();
    const pad = (n) => String(n).padStart(2, "0");
    const fmt = (ms) => {
      const d = new Date(ms + 5.5 * 3600 * 1000);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    };
    const now = Date.now();
    const qs = new URLSearchParams({
      exchange: "NSE",
      segment: "CASH",
      groww_symbol: growwSymbol,
      candle_interval: "15minute",
      start_time: fmt(now - 30 * 86400_000),
      end_time: fmt(now),
    });
    const res = await withTimeout(
      (signal) =>
        fetch(`${BASE}/v1/historical/candles?${qs}`, {
          headers: headers(token),
          signal,
        }),
      30_000,
      "Candles request",
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 250)}`);
    const json = JSON.parse(text);
    const candles = json.payload?.candles ?? [];
    if (candles.length === 0) throw new Error("no candles returned");
    const last = candles[candles.length - 1];
    ok(
      `Historical candles (${Date.now() - t0}ms): ${candles.length} x 15minute bars`,
    );
    dim(`latest bar: ${last[0]}  O ${last[1]}  H ${last[2]}  L ${last[3]}  C ${last[4]}  V ${last[5]}`);
  } catch (err) {
    bad(`Historical candles: ${err.message}`);
    dim("Historical data is also outside the free trial.");
    process.exitCode = 1;
  }

  console.log(
    process.exitCode
      ? `\n${RED}Some checks failed.${RESET} The app will not produce real signals until they pass.\n`
      : `\n${GREEN}All checks passed — real market data is available.${RESET}\n`,
  );
}

main().catch((err) => {
  bad(err.message);
  process.exitCode = 1;
});
