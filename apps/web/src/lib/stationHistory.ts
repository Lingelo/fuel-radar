// Price history of one station, for its chart and its variation (SPEC D1,
// A1-A5). Only real readings, each at its own day: no point is ever made up
// for a day without a reading — in particular never for « today », which the
// old chart did with the last price (report of 23/12/2026).
// Pure module, no imports, so node --test loads it.

export const DAY = 86_400_000;
/** Days shown by the chart (A2): a 7-day window often held 1 or 2 readings (C4). */
export const WINDOW_DAYS = 30;
/** Minimal gap between the two readings of a variation (A4). */
export const MIN_SPAN_DAYS = 7;

/** One real reading: its day, at noon UTC like the pipeline (scripts/lib/history.mjs). */
export interface Reading {
  /** Epoch ms, noon UTC of `day`. */
  t: number;
  /** `YYYY-MM-DD`. */
  day: string;
  p: number;
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Noon UTC of a bare calendar day; null when the day does not exist (2026-02-30). */
function noonOf(ymd: string): number | null {
  const m = YMD.exec(ymd);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return new Date(t).toISOString().slice(0, 10) === ymd ? t : null;
}

const validPrice = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0;

/**
 * History `[[epoch, price]]` (France only) + the current price `{ p, d }`,
 * merged into one series sorted by day: one reading per day; on the same day
 * the current price wins (it is the newest). Invalid readings are dropped.
 * `now` is never an input: the current price sits at ITS day `d`.
 */
export function readingSeries(
  history: readonly unknown[] | undefined,
  current: { p?: unknown; d?: unknown } | undefined,
): Reading[] {
  const byDay = new Map<string, Reading>();
  for (const row of history ?? []) {
    if (!Array.isArray(row)) continue;
    const [epoch, p] = row as unknown[];
    if (typeof epoch !== 'number' || !validPrice(p)) continue;
    const date = new Date(epoch);
    if (Number.isNaN(date.getTime())) continue; // NaN, or beyond the Date range
    const day = date.toISOString().slice(0, 10);
    // Later rows of the same day win, like the pipeline's « later lines win ».
    byDay.set(day, { t: noonOf(day)!, day, p });
  }
  if (current && validPrice(current.p) && typeof current.d === 'string') {
    // Same cut as the pipeline: the day is what precedes the time, if any.
    const day = current.d.trim().split(/[T ]/)[0];
    const t = noonOf(day);
    if (t !== null) byDay.set(day, { t, day, p: current.p });
  }
  return [...byDay.values()].sort((a, b) => a.t - b.t);
}

/** Noon UTC of the user's local day of `now`: the chart's right edge. */
export function todayNoon(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12);
}

/** Readings of the last 30 days (J−30 included). Never adds a point. */
export function historyWindow(series: readonly Reading[], now: number): Reading[] {
  const start = todayNoon(now) - WINDOW_DAYS * DAY;
  return series.filter((r) => r.t >= start);
}

export interface Variation {
  /** `to.p − from.p`, rounded to the 0.001 € the prices are given in. */
  delta: number;
  from: Reading;
  to: Reading;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000 || 0; // `|| 0`: never −0

/** A4: two real readings of the window, at least 7 days apart; otherwise nothing. */
export function priceVariation(series: readonly Reading[], now: number): Variation | null {
  const shown = historyWindow(series, now);
  const to = shown.at(-1);
  if (!to) return null;
  let from: Reading | undefined;
  for (const r of shown) if (r.t <= to.t - MIN_SPAN_DAYS * DAY) from = r;
  if (!from) return null;
  return { delta: round3(to.p - from.p), from, to };
}
