// Dates WITHOUT a time (« 2026-12-12 »: Spanish and Portuguese prices) are a
// calendar day, not an instant: « il y a 22 h » computed from midnight UTC was
// invented precision (SPEC R5). No imports, so node --test loads this file.

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a bare `YYYY-MM-DD`. */
export function isDateOnly(s: string): boolean {
  return YMD.test(s.trim());
}

/**
 * Calendar days between the day `ymd` and the local day of `now` (0 = today,
 * 1 = yesterday, negative = future); null when `ymd` is not a valid bare date.
 */
export function calendarDaysAgo(ymd: string, now: Date): number | null {
  const m = YMD.exec(ymd.trim());
  if (!m) return null;
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (day.getFullYear() !== Number(m[1]) || day.getMonth() !== Number(m[2]) - 1 || day.getDate() !== Number(m[3])) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Round: a DST change makes a day 23 or 25 h long.
  return Math.round((today.getTime() - day.getTime()) / 86_400_000);
}

/** Local `Date` at midnight of a bare `YYYY-MM-DD` (for locale formatting). */
export function localDay(ymd: string): Date | null {
  const m = YMD.exec(ymd.trim());
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
