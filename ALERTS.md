# How alerts work

Everything below is what the code actually does. Nothing here is a plan or an
intention — if the code and this file ever disagree, the code is right and this
file is a bug.

---

## 1. The one-line answer

> An alert fires **when a signal is created**, and a signal is created **at the
> moment the strategies agree** — which is **before** the price moves to the
> target or the stop. The target and stop are predictions, not events that have
> already happened.

This is the single most important thing to understand. An alert saying
*"BUY SAIL, target ₹159.40"* does **not** mean SAIL reached ₹159.40. It means
SAIL is at ₹160.55 **now**, and the rules think it may reach ₹159.40 later.

---

## 2. The timeline of one alert

Take the real signal from your dashboard:

```
SELL  SAIL  (Steel Authority)
Entry  ₹160.55     Target ₹159.40 (-0.71%)     Stop ₹161.12 (+0.36%)
Qty 155            Profit at target ₹178        Agree 2/3
```

Here is every step, in order:

| When | What happens | What you see |
|---|---|---|
| **T+0s** | Scan runs. Pulls 101 stocks' candles from Groww. | status bar: "Scanning…" |
| **T+40s** | SAIL's bars are scored. 2 of 3 strategies say SELL, none says BUY, one of them triggered on the newest bar. | — |
| **T+40s** | **Signal created.** Entry = ₹160.55 (last candle close). Target and stop computed from ATR. | — |
| **T+40s** | Written to the database with status `OPEN`. | appears in the list |
| **T+40s** | **Email sent** to your alert address. | inbox |
| **T+45s** | Dashboard polls, sees it, plays the chime, shows a desktop notification. | sound + popup |
| **every 20s after** | Price refreshed. P&L recalculated. | "LIVE P&L" column moves |
| **later** | Price touches ₹159.40 → status becomes `TARGET_HIT`, P&L frozen at +₹178. | row turns green |
| **or** | Price touches ₹161.12 → status becomes `STOP_HIT`, P&L frozen at −₹89. | row turns red |
| **or** | 48h pass with neither → status becomes `EXPIRED`. | row greys out |

**You are alerted once, at T+40s.** You are *not* alerted again when the target
or stop is hit — the dashboard updates the row silently.

---

## 3. What has to be true before an alert fires

All five conditions, every time. Miss one and nothing is sent.

```
1. Market is open             Mon-Fri, 09:15-15:30 IST (unless you press Force)
2. At least one strategy TRIGGERED on the newest bar
3. At least 2 of 3 strategies agree on the same side      (your minAgree)
4. No strategy votes the other way
5. That stock has no open call and is outside its 90-min cooldown
```

### Why "trigger" and "confirm" are different

Each strategy answers two questions:

- **Trigger** — did my event fire *on this bar*? (a crossover, a Supertrend
  flip, a range break)
- **Confirm** — do conditions *currently* favour this side?

A signal needs **at least one trigger**. Without that rule the app would alert
on trends that turned days ago. With only triggers counting, you would get
almost nothing — two simultaneous fresh events is rare.

Expand any signal card and each vote is tagged `TRIGGER` or `CONFIRMS`.

### Worked example — why SAIL fired

```
[CONFIRMS] EMA 9/21 + RSI + Volume  : EMA 9 holding below EMA 21, RSI 41.6
[  --    ] Supertrend + EMA 200     : Supertrend DOWN conflicts with EMA 200
[TRIGGER ] Opening range breakout   : Broke below the opening range low,
                                      and under VWAP
```

2 agree on SELL, 1 is neutral, **0 disagree**, and one of the two triggered.
→ **alert fires.**

### Worked example — why most stocks do NOT fire

From a real diagnostic run on your 101 stocks:

```
 3  would signal
82  no fresh trigger      <- trend already in place, nothing new happened
14  strategies disagree   <- votes on both sides, deliberately skipped
```

**82 out of 101 produced nothing because nothing happened.** That is the normal
state. Silence is the app working, not failing.

---

## 4. How entry, target and stop are calculated

```
ATR         = Average True Range over the last 14 bars  (volatility)

target      = entry ± (ATR × atrTargetMult)     default ×2.0
stop        = entry ∓ (ATR × atrStopMult)       default ×1.0
quantity    = floor(capitalPerTrade ÷ entry)    default ₹25,000
profit      = |target − entry| × quantity
```

ATR is used instead of a flat percentage so each stock is sized to its own
volatility — a 1% move in a sleepy stock is not the same event as a 1% move in
a volatile one.

### Worked example — SAIL, step by step

```
entry   = 160.55          (close of the newest 15-minute candle)
ATR(14) = 0.575
side    = SELL            (so target is BELOW entry, stop ABOVE)

target  = 160.55 − (0.575 × 2.0) = 159.40     -0.71%
stop    = 160.55 + (0.575 × 1.0) = 161.12     +0.36%
qty     = floor(25000 ÷ 160.55) = 155 shares

profit if target hits = (160.55 − 159.40) × 155 = ₹178
loss   if stop   hits = (161.12 − 160.55) × 155 = ₹89

risk : reward = 1 : 2
```

The defaults always give **1:2** — you risk ₹1 to make ₹2. You can change
`atrTargetMult` and `atrStopMult` in Settings; the ratio is simply
`atrTargetMult ÷ atrStopMult`.

---

## 5. Where alerts go

Two channels, both recorded.

### Dashboard
Fires when the browser polls and sees an unseen signal — within 5 seconds.
Plays a chime (rising for BUY, falling for SELL) and shows a desktop
notification. Browsers block both until you click **Enable alert sound** and
**Allow desktop notifications** once per tab.

Only works while the page is open.

### Email
Sent the instant the signal is created, whether or not a browser is open. This
is the channel that matters when you are away from the screen.

The recipient is set in **Settings → Alert email**, stored in MongoDB, and
takes effect immediately — no restart. Set it to `manoj@gmail.com` and the next
alert goes there.

SMTP credentials still come from `.env.local`, because they are secrets:

```ini
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=your_16_char_app_password    # Gmail App Password, not your login
SMTP_FROM=you@gmail.com
```

### Every attempt is logged

The **Alert log** tab records every dispatch — sent, failed, or skipped, with
the reason:

```
17:04  SELL SAIL    email      SENT     manoj@gmail.com
17:04  SELL SAIL    dashboard  SENT     Shown in the dashboard
16:58  BUY  MARICO  email      SKIPPED  SMTP is not configured in .env.local
```

If an alert never reached you, that table says why.

---

## 6. What the email looks like

```
Subject: SELL SAIL @ ₹160.55 — target ₹159.40 (2/3)

SELL SAIL (Steel Authority)
2 of 3 strategies agree · 15minute candles

Entry      ₹160.55
Target     ₹159.40 (-0.71%)
Stop loss  ₹161.12 (+0.36%)
Quantity   155
Profit if target hits  ₹178
Loss if stop hits      ₹89
Risk : reward          1 : 2.00

Why:
  - EMA 9/21 + RSI + Volume: EMA 9 holding below EMA 21, RSI 41.58
  - Opening range breakout + VWAP: Broke below the opening range low
    1619.66 while under VWAP 1632.18

Equity cash segment only. Not investment advice. No order was placed.
```

---

## 7. Timing — how quickly you hear about things

| Thing | How often | Why that number |
|---|---|---|
| Full scan | every **5 min** | one candle request per stock; 101 stocks ≈ 45s |
| Price refresh | every **20 s** | one batched request for all open calls — cheap |
| Dashboard poll | every **5 s** | local only, costs nothing |

**The 5-minute scan is your real alert latency.** A crossover that completes at
10:02 is found at the 10:05 scan, not at 10:02. Shortening it in Settings means
more API calls and a higher chance of rate limits — 5 minutes on 15-minute
candles is a sensible balance, because a 15-minute bar only closes every 15
minutes anyway.

Outside market hours nothing scans unless you press **Force**.

---

## 8. Things that surprise people

**"Live P&L shows ₹0.00 on everything."**
Normal after 15:30. The last traded price equals the candle close the signal
was built from, so P&L is genuinely zero. It moves again at 09:15.

**"I got 12 SELL and only 2 BUY."**
That is the market, not a bug. Worth watching though — if the skew persists for
days, your RSI bands may need adjusting.

**"The stop was ₹161.12 but it closed at ₹163."**
The price is polled every 20 seconds. A move between polls is caught at the
next one, so the recorded exit is a *detection* price, not a fill price. Real
trading has the same gap.

**"No alerts all day."**
Expected. Press **Explain current state** on the Signals tab — it will almost
always say most stocks had no fresh trigger.

**"The same stock alerted twice."**
It cannot, within 90 minutes on the same side — that is the cooldown. A BUY and
a later SELL on the same stock is allowed, because it is new information.

---

## 9. Honest limits

- These are **standard indicator rules, not an edge.** Crossovers are widely
  known and widely arbitraged.
- **No backtest exists.** You have no evidence of how these rules performed
  historically on your watchlist. The in-app hit rate only covers calls made
  since you started running it, and a few dozen calls prove very little.
- Entry is a **candle close**, not a fill. Real fills slip.
- Nothing here is investment advice, and none of it has been reviewed by anyone
  qualified to give it. **Check the chart before acting on any alert.**
