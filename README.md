# Stock Alert

Buy/sell signal dashboard for **NSE cash-segment equities**, built on the Groww
Trade API. Three independent strategies run on every stock in your watchlist and
a signal is raised only when they agree — each alert tells you the side, the
entry price, a target, a stop loss, and the rupee profit at that target.

**It never places an order.** There is no order-placement code anywhere in this
project. It reads market data and tells you what it sees; every trade is yours
to place yourself.

**Equities only, no F&O.** Futures and options are excluded at the source: the
Groww instrument master is filtered to `segment=CASH` and `instrument_type=EQ`
before anything else happens, so no derivatives contract can reach a strategy,
the watchlist, or the symbol search.

---

## Quick start

```bash
npm install
cp .env.local.example .env.local    # then edit it — see "Credentials" below
npm run seed:admin                   # creates the login, prints a SESSION_SECRET
npm run dev                          # http://localhost:3000
```

The dashboard is behind a login. `npm run seed:admin` creates the admin
account in MongoDB, generates a strong random password and prints it **once**,
and prints a `SESSION_SECRET` line to paste into `.env.local` — sign-in
refuses to work without it. Write the password down before closing the
terminal; it is stored only as a bcrypt hash.

To choose your own credentials instead:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='your-password' npm run seed:admin
```

Forgot it? `npm run seed:admin -- --reset-password` issues a new one.

MongoDB must be running (default `mongodb://127.0.0.1:27017`, database
`stock_alert`). It stores the account and the alert recipient; the trading
data stays in SQLite.

Without credentials the app runs in **demo mode** on synthetic prices, so you
can click through the whole dashboard before paying Groww anything. The banner
at the top makes it obvious when you are looking at fake data.

---

## What I need from you

### 1. Groww API credentials (required for live data)

Get them from the Groww app or website: **Profile → Trading APIs → Generate API
keys**. Pick *one* of these three and put it in `.env.local`:

| Option | Variables | Notes |
|---|---|---|
| **A — paste a token** | `GROWW_ACCESS_TOKEN` | Simplest. Groww expires it **daily at 06:00 IST**, so you re-paste every morning. |
| **B — key + secret** (recommended) | `GROWW_API_KEY`, `GROWW_API_SECRET` | The app mints its own token via SHA-256 checksum. Nothing to re-paste. |
| **C — key + TOTP** | `GROWW_API_KEY`, `GROWW_TOTP_SECRET` | Same as B but using your base32 TOTP seed. |

Two things worth knowing before you subscribe:

- Groww's API is a **paid subscription** (reported around ₹499/month + tax).
- **Live quotes and historical candles are not in the free trial**, and this app
  needs both, so the free trial will not drive it.
- Options B and C still require you to **approve the key for the day** on the
  Groww Trading APIs page. If auth fails, that approval is the first thing to
  check — the dashboard shows the exact error.

### 2. Email alerts (optional)

Add SMTP details to `.env.local`. For Gmail you need an **App Password**
(Google Account → Security → 2-Step Verification → App passwords), not your
normal password:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=your_16_char_app_password
SMTP_FROM=you@gmail.com
ALERT_EMAIL_TO=you@gmail.com
```

Then press **Send test email** in Settings to confirm it works before relying
on it.

### 3. Nothing else

The watchlist, all strategy thresholds, capital per trade, scan frequency and
holidays are editable from the dashboard — no code changes or restarts needed.

---

## How a signal is decided

Each strategy answers two separate questions, and the distinction is what makes
the consensus useful rather than silent:

- **Trigger** — did this strategy's event fire on the latest bar?
- **Confirmation** — does this strategy merely agree that conditions currently
  favour that side?

| Strategy | Triggers on | Confirms when |
|---|---|---|
| **EMA 9/21 + RSI + Volume** | EMA 9 crosses EMA 21, with RSI inside the band and volume above its 20-bar average | EMA 9 is holding on one side with RSI in range |
| **Supertrend + EMA 200** | Supertrend flips, in the direction of the 200 EMA | Supertrend direction and the 200 EMA already agree |
| **Opening range breakout + VWAP** | Price breaks the session's opening range on this bar, on the correct side of VWAP | Price is still holding outside the range and beyond VWAP |

A signal is raised only when **all** of these hold:

1. At least one strategy **triggered** on the latest bar — so you are reacting
   to something that just happened, not a trend that turned last week.
2. At least `minAgree` strategies (default **2**) are on the same side.
3. **No** strategy votes the other way. Genuine disagreement is skipped.
4. That stock has no open call and is outside its cooldown (default 90 min).

Requiring two *simultaneous* fresh events would mute the app almost completely —
that is why confirmations count toward agreement but cannot stand alone.

### Target, stop and profit

Both come from **ATR(14)**, so each stock is sized to its own volatility rather
than a flat percentage:

```
target = entry ± (ATR × atrTargetMult)    default 2.0
stop   = entry ∓ (ATR × atrStopMult)      default 1.0
qty    = floor(capitalPerTrade / entry)   default ₹25,000
profit = |target − entry| × qty
```

Defaults give a 1:2 risk-to-reward on every call. Once a signal is open, it is
re-priced from a batched LTP request and closed automatically as `TARGET_HIT`,
`STOP_HIT`, or `EXPIRED`, and the dashboard tracks live P&L, realised result
and hit rate.

---

## The dashboard

- **Signals** — stat cards (open calls, live P&L, profit if all targets hit,
  closed result, hit rate), then the signal list. Click any signal to see all
  three strategy votes with their numbers, tagged `TRIGGER` or `CONFIRMS`.
- **Why am I not getting alerts?** — at the bottom of the Signals tab. Evaluates
  the whole watchlist right now and shows how each strategy voted and how many
  stocks were skipped for having no fresh trigger, for disagreement, or for
  falling below the agreement bar. **Silence is usually correct**, and this
  tells you so instead of leaving you guessing.
- **Alert log** — the delivery history, straight from the database: which
  alert went out, at what price, down which channel, at what time, and whether
  it was sent, failed, or skipped (with the reason). Includes a scan-history
  view so you can confirm the engine is running even during quiet stretches.
- **Settings → Alert email** — where alerts are sent. Stored in MongoDB and
  applied immediately, so you can change it without editing files or
  restarting. Falls back to `ALERT_EMAIL_TO` when unset.
- **Settings → Account** — change your password. Doing so signs out every
  other device.
- **Watchlist** — search the Groww instrument master and add/remove stocks.
  Defaults to Nifty 50 + Next 50 (100 stocks). Index membership shifts over
  time, so symbols that no longer exist are flagged and skipped rather than
  breaking the scan.
- **Settings** — every threshold, timing, and toggle described above, plus the
  NSE holiday list.

Alerts in the browser need a one-time click per tab to permit sound and
notifications — browsers block both until the user interacts with the page.

---

## Operational notes

**Rate limits.** Groww allows 10 requests/second and 300/minute on live data;
the client throttles itself to 8/s and 240/min. A scan costs one candle request
per stock (~100 for the default watchlist, about 15 seconds), and price refreshes
are batched 50 symbols per call. Default cadence — a full scan every 5 minutes,
prices every 20 seconds — sits comfortably inside the limits. If you grow the
watchlist a lot, raise `scanIntervalSec` to match.

**Market hours.** Scanning is restricted to Mon–Fri 09:15–15:30 IST. Weekends
are automatic; NSE holidays are not published through the API, so add them in
Settings. **Force** scans anyway using the last available candles.

**Background scanning.** The engine starts on the first request to any API
route, which the dashboard makes the moment it loads. After that it keeps
scanning on its own timers with no browser open, so email alerts still arrive
once you close the tab. **After restarting the server, open the dashboard once
to start it again.**

It was not possible to start it earlier than that: Next compiles
`instrumentation.ts` in a webpack layer that cannot load the native SQLite
driver, and importing the engine from the root layout broke the production
build. `src/lib/boot.ts` records the details.

This relies on one long-lived Node process — `npm run dev` or `npm start` on a
machine that stays awake. It will **not** work on a serverless host that
freezes between requests.

**Storage.** MongoDB is the only datastore — database `stock_alert`,
default `mongodb://127.0.0.1:27017`:

| Collection | Holds |
|---|---|
| `signals` | every signal, its votes, outcome and P&L (`_id` is the signal id) |
| `alert_log` | every delivery attempt: which alert, when, which channel, sent/failed/skipped and why. Unique on `(signalId, channel)` |
| `scan_runs` | every scan: when, how long, how many stocks, how many alerts, how many errors |
| `kv` | settings and watchlist |
| `users` | accounts; passwords as bcrypt hashes only |
| `app_config` | admin settings such as the alert recipient |

Indexes are created on first use. Closed signals are pruned past the newest
2000 and scan runs past 500; open signals are never pruned.

Query it directly any time:

```bash
mongosh stock_alert --eval 'db.alert_log.find({},{symbol:1,side:1,channel:1,status:1,sentAt:1}).sort({sentAt:-1}).limit(20).toArray()'
```

To wipe everything: `mongosh stock_alert --eval 'db.dropDatabase()'`, then
`npm run seed:admin` to recreate the login.

**Token lifetime.** Groww tokens die at 06:00 IST daily. Options B and C renew
automatically; option A needs a fresh paste each morning.

---

## Project layout

```
src/
  app/
    page.tsx                 dashboard shell, polling, stat cards
    api/
      status/    signals/    engine state, signal list, mark-seen, clear
      scan/      diagnose/   run a scan; explain the current state
      alerts/                 delivery history and scan history
      watchlist/ settings/    editable config
      search/    test-email/  instrument lookup; SMTP check
  lib/
    groww/
      auth.ts         token generation (paste / checksum / TOTP), caching
      totp.ts         RFC 6238 TOTP on node:crypto (no external dependency)
      client.ts       rate-limited GET, retries, bounded-concurrency map
      instruments.ts  instrument CSV download, CASH+EQ filter, search
      marketdata.ts   historical candles, batched LTP
      demo.ts         synthetic data for credential-free exploration
    indicators.ts     EMA, SMA, RSI, ATR, Supertrend, VWAP (null-padded)
    strategies/       the three strategies and the consensus rule
    engine.ts         scan loop, signal lifecycle, P&L, dedupe
    boot.ts           starts the engine once per server process
    mongo.ts          MongoDB connection, pooled across hot reloads
    db.ts             signals, alert log, scan history, key/value
    appconfig.ts      admin settings (alert recipient)
    auth/             sessions (jose) and users (bcrypt)
    store.ts          settings and watchlist, backed by the database
    notify/email.ts   alert emails
    watchlist.ts      default Nifty 100 universe
```

Useful commands:

```bash
npm run dev          # development server
npm run build        # production build
npm start            # run the production build
npm run typecheck    # tsc --noEmit
npm run check:groww  # test the Groww connection without starting the server
npm run seed:admin   # create the admin account (idempotent)
npm run seed:admin -- --reset-password   # set a new password
```

Upgrading from the SQLite version:

```bash
npm install better-sqlite3          # temporarily, to read the old file
node --env-file-if-exists=.env.local scripts/migrate-sqlite-to-mongo.mjs
npm uninstall better-sqlite3
```

The migration is idempotent and leaves `data/stock-alert.db*` untouched —
delete those files once the dashboard looks right.

`check:groww` mints a token, loads the instrument master, and pulls a live
price and a candle series, reporting exactly which step fails and why. It is
the quickest way to tell a credential problem from a subscription problem.

---

## Authentication

Every page and API route is behind a session cookie; `src/middleware.ts`
redirects anonymous visitors to `/login` and answers API calls with 401.

- Passwords are stored only as **bcrypt hashes** (cost 12). The plain value is
  never written to MongoDB or any file.
- The session is a signed JWT in an **httpOnly** cookie, valid 7 days.
- A wrong password and an unknown email return the **same message** after the
  same amount of work, so the login cannot be used to discover accounts.
- Failed logins are throttled to 8 per 10 minutes per client.
- Changing the password bumps `tokenVersion`, which **invalidates every
  existing session** — the fastest way to kick out a stolen cookie. Changing
  `SESSION_SECRET` does the same thing globally.

Middleware runs on the Edge runtime, where MongoDB and bcrypt cannot load, so
it verifies the JWT signature only. The `tokenVersion` check happens in
`/api/auth/me`, which runs on Node.

**This is single-tenant app security, not a hardened multi-user system.** It
is appropriate for a dashboard you run on your own machine. Do not expose it
to the internet without putting HTTPS and a reverse proxy in front of it.

---

## How alerts work

See **[ALERTS.md](ALERTS.md)** for the full mechanism with worked examples:
what has to be true before an alert fires, how entry/target/stop are
calculated, when each channel delivers, and why silence is usually correct.

The short version: **an alert fires when the strategies agree, which is
*before* the price reaches the target or stop.** Target and stop are
predictions. You are alerted once, at signal creation — not again when the
target is hit.

---

## Honest limits

- **The strategies are standard indicator rules, not an edge.** Indicator
  crossovers are widely known and widely arbitraged. Treat a signal as "look at
  this chart", never as "this trade will work".
- **No backtest is included.** You have not seen these rules' historical hit
  rate on your watchlist, and the in-app hit rate only reflects calls made since
  you started running it. A sample of a few dozen calls says very little.
- **Signals are generated on closed candles**, so entry is the last close, not
  a fill price. Real fills slip.
- **Target/stop detection uses polled prices.** A stop recorded at a price well
  past its level means the move happened between polls — which is also what
  happens in real trading, but it means the recorded exit is a detection price,
  not an achievable one.
- **Nothing here is investment advice**, and none of it has been reviewed by
  anyone qualified to give it.

---

## Troubleshooting

**"Module not found: Can't resolve 'crypto'"** — fixed. It came from the
`otplib` dependency; TOTP is now implemented directly on `node:crypto` in
`src/lib/groww/totp.ts` and checked against the RFC 6238 test vectors.

**The dashboard shows no signals.** Open the "Why am I not getting alerts?"
panel on the Signals tab. It will usually tell you nothing has triggered, which
is the normal state.

**Alerts are not arriving by email.** Check the Alert log tab — a `SKIPPED` or
`FAILED` row carries the exact reason, such as SMTP not being configured.

**Groww auth fails.** Tokens expire at 06:00 IST daily, and keys need to be
approved for the day on the Groww Trading APIs page. The exact error is shown
in the status bar. The SEBI static-IP requirement applies to *placing orders*,
which this app never does.

**HTTP 403 on live prices or candles, while everything else works.** Your
credentials are fine — this is a plan limitation. Groww's free API tier covers
orders and portfolio only; live quotes and historical candles need the paid
plan (around ₹499/month + tax). Verified behaviour on a free-tier key:

```
live-data  LTP        HTTP 403   Access forbidden for this request.
live-data  OHLC       HTTP 403   Access forbidden for this request.
live-data  quote      HTTP 403   Access forbidden for this request.
non-trade  holdings   HTTP 200   SUCCESS
non-trade  positions  HTTP 200   SUCCESS
order      list       HTTP 200   SUCCESS
```

Run `npm run check:groww` to see exactly which calls your account can make.
