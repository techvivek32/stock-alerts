/**
 * IST helpers. India has a fixed +05:30 offset and no DST, so plain offset
 * arithmetic is exact — no Intl/timezone database needed.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface IstParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
  /** Minutes since IST midnight. */
  minutesOfDay: number;
  /** "YYYY-MM-DD" in IST. */
  dateKey: string;
}

export function istParts(epochMs: number): IstParts {
  const d = new Date(epochMs + IST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const p2 = (n: number) => String(n).padStart(2, "0");
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: d.getUTCDay(),
    minutesOfDay: hour * 60 + minute,
    dateKey: `${year}-${p2(month)}-${p2(day)}`,
  };
}

/** Build an epoch-ms instant from IST wall-clock components. */
export function istToEpoch(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  return Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;
}

/** Format an instant as "yyyy-MM-dd HH:mm:ss" IST — the shape Groww expects. */
export function formatGrowwTime(epochMs: number): string {
  const p = istParts(epochMs);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${p2(p.month)}-${p2(p.day)} ${p2(p.hour)}:${p2(p.minute)}:${p2(p.second)}`;
}

/**
 * Parse a timestamp as returned inside a Groww candle. The API has shipped
 * both epoch seconds and a naive "yyyy-MM-dd HH:mm:ss" / ISO-ish string with
 * no zone marker; naive strings are read as IST wall-clock.
 */
export function parseGrowwTime(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Seconds vs milliseconds: anything under ~1e12 is seconds.
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value !== "string") return NaN;
  const s = value.trim();
  if (/^\d+$/.test(s)) return parseGrowwTime(Number(s));

  // Already carries a zone (Z or +hh:mm) — trust it.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    return new Date(s).getTime();
  }

  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (m) {
    return istToEpoch(
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6] ?? 0),
    );
  }
  const dateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    return istToEpoch(
      Number(dateOnly[1]),
      Number(dateOnly[2]),
      Number(dateOnly[3]),
    );
  }
  return NaN;
}

export const NSE_OPEN_MIN = 9 * 60 + 15; // 09:15 IST
export const NSE_CLOSE_MIN = 15 * 60 + 30; // 15:30 IST

export interface MarketState {
  open: boolean;
  note: string;
}

export function marketState(
  now: number,
  holidays: string[] = [],
): MarketState {
  const p = istParts(now);
  if (p.weekday === 0 || p.weekday === 6) {
    return { open: false, note: "Weekend — NSE closed" };
  }
  if (holidays.includes(p.dateKey)) {
    return { open: false, note: `Trading holiday (${p.dateKey})` };
  }
  if (p.minutesOfDay < NSE_OPEN_MIN) {
    return { open: false, note: "Pre-open — NSE opens 09:15 IST" };
  }
  if (p.minutesOfDay >= NSE_CLOSE_MIN) {
    return { open: false, note: "Closed — NSE shuts 15:30 IST" };
  }
  return { open: true, note: "Market open" };
}

/** Epoch ms for the most recent IST 06:00, which is when a Groww token dies. */
export function lastSixAmIst(now: number): number {
  const p = istParts(now);
  const sixToday = istToEpoch(p.year, p.month, p.day, 6, 0, 0);
  return now >= sixToday ? sixToday : sixToday - 24 * 60 * 60 * 1000;
}

export function nextSixAmIst(now: number): number {
  return lastSixAmIst(now) + 24 * 60 * 60 * 1000;
}
