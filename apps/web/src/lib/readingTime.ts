/**
 * How a reading's time is written, everywhere in the app: the exact time first
 * (with the day unless it is today), then the elapsed time — in the STATION's
 * time zone (SPEC A1, A2). A source that only publishes a day gets that day
 * alone: no function here can turn a day into an hour.
 *
 * Pure: the clock, the translations and the device's zone are parameters, so
 * the result does not depend on the machine (node --test loads this file).
 */

import type { CountryCode } from '../types';
import type { MessageKey } from '../i18n/messages.ts';
import type { Params } from '../i18n/format.ts';
import { formatReading } from './freshness.ts';

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;
/** Up to this age the elapsed time reads in hours (« il y a 32 h »), not in rounded days. */
export const HOURS_MAX_MS = 48 * HOUR_MS;
/** Clocks a few minutes apart: such a « future » reading is « à l'instant ». */
const FUTURE_SKEW_MS = 5 * 60_000;

export interface ReadingContext {
  /** Epoch ms of the view's clock; 0 or less: no clock, so no « aujourd'hui » and no elapsed time. */
  now: number;
  tr: (key: MessageKey, params?: Params) => string;
  localeTag: string;
  /** The station's zone (stationTimeZone), or its country's (countryTimeZone). */
  timeZone: string;
  /** The device's zone: when its clock shows another time, « (heure locale) » is added. Omitted: never. */
  deviceTimeZone?: string;
}

/** What an absolute time needs: everything but the clock. */
export type ReadingZone = Omit<ReadingContext, 'now'>;

export interface ReadingLabels {
  /** « à 13:40 », « hier à 13:00 », « 14 déc. à 08:05 », « 14 déc. » */
  when: string;
  /** Same, after a verb: « le 14 déc. à 08:05 ». */
  whenInSentence: string;
  /** « il y a 25 min »; null when it would add nothing (« hier ») or be invented. */
  ago: string | null;
  /** when · ago */
  label: string;
  /** whenInSentence · ago */
  sentence: string;
}

// ─── Time zones ─────────────────────────────────────────

const COUNTRY_ZONES: Record<CountryCode, string> = { FR: 'Europe/Paris', ES: 'Europe/Madrid', PT: 'Europe/Lisbon' };

/** The country's main zone, for what is about the country and not one station. */
export function countryTimeZone(country: CountryCode): string {
  return COUNTRY_ZONES[country];
}

/** The zone a station lives in. Its islands are told by position (France here is the mainland and Corsica). */
export function stationTimeZone(country: CountryCode, lat: number, lng: number): string {
  if (country === 'PT') return lng < -24 ? 'Atlantic/Azores' : lng < -15 ? 'Atlantic/Madeira' : COUNTRY_ZONES.PT;
  if (country === 'ES') return lat < 30 && lng < -13 ? 'Atlantic/Canary' : COUNTRY_ZONES.ES;
  return COUNTRY_ZONES.FR;
}

/**
 * The device's zone, or undefined when the browser reports none usable (some
 * report « Etc/Unknown », which Intl then refuses). For components only: read
 * at render, passed to the pure functions as `deviceTimeZone`.
 */
export function deviceTimeZone(): string | undefined {
  try {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

// ─── Clock and calendar in a zone ───────────────────────

// One formatter per zone: a list formats hundreds of rows.
const clocks = new Map<string, Intl.DateTimeFormat>();

/** `YYYY-MM-DD` and `HH:MM` shown by a clock of `timeZone` at instant `t`. */
function clockAt(t: number, timeZone: string): { day: string; time: string } {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    clocks.set(timeZone, clock);
  }
  const p = Object.fromEntries(clock.formatToParts(t).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** `YYYY-MM-DD` of an instant in a zone. */
export function dayIn(t: number, timeZone: string): string {
  return clockAt(t, timeZone).day;
}

/** Midnight UTC of a valid bare day, else null (« 2026-02-30 » is not one). */
function utcOfDay(ymd: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const t = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().startsWith(ymd) ? t : null;
}

/**
 * Calendar days from the day `ymd` to « today » in `timeZone` (1 = yesterday,
 * negative = future), null when unreadable. Counted on the calendar, never by
 * subtracting 24 h: a clock change makes a day last 23 or 25 h.
 */
export function daysBetween(ymd: string, now: number, timeZone: string): number | null {
  const from = utcOfDay(ymd);
  const today = utcOfDay(dayIn(now, timeZone));
  return from === null || today === null ? null : Math.round((today - from) / DAY_MS);
}

/** « 14 déc. », with the year when it is not the station's current one. */
function shortDate(ymd: string, { now, localeTag, timeZone }: ReadingContext): string {
  const otherYear = now > 0 && dayIn(now, timeZone).slice(0, 4) !== ymd.slice(0, 4);
  const options: Intl.DateTimeFormatOptions = { timeZone: 'UTC', day: 'numeric', month: 'short', year: otherYear ? 'numeric' : undefined };
  return new Intl.DateTimeFormat(localeTag, options).format(utcOfDay(ymd)!);
}

/** The device's clock shows something else than the station's at `t`. */
function clocksDiffer(t: number, { timeZone, deviceTimeZone: device }: ReadingZone): boolean {
  if (!device) return false;
  const here = clockAt(t, device);
  const there = clockAt(t, timeZone);
  return here.time !== there.time || here.day !== there.day;
}

/** Adds « (heure locale) » when it is not the device's time. */
function markLocalTime(text: string, t: number, ctx: ReadingZone): string {
  return clocksDiffer(t, ctx) ? ctx.tr('time.localTime', { time: text }) : text;
}

// ─── Labels ─────────────────────────────────────────────

function labels(when: string, whenInSentence: string, ago: string | null, { tr }: ReadingContext): ReadingLabels {
  const join = (w: string) => (ago === null ? w : tr('time.withAge', { when: w, ago }));
  return { when, whenInSentence, ago, label: join(when), sentence: join(whenInSentence) };
}

/** Elapsed time of an instant: whole units up to 48 h, then the calendar days its date shows. */
function elapsed(t: number, daysAgo: number, { now, tr }: ReadingContext): string | null {
  const ms = now - t;
  if (ms < -FUTURE_SKEW_MS) return null;
  if (ms < 60_000) return tr('time.now');
  if (ms < HOUR_MS) return tr('time.minAgo', { n: Math.floor(ms / 60_000) });
  if (ms < HOURS_MAX_MS) return tr('time.hoursAgo', { n: Math.floor(ms / HOUR_MS) });
  return tr('time.daysAgo', { n: daysAgo });
}

/** A reading whose exact time is published. */
export function instantLabels(t: number, ctx: ReadingContext): ReadingLabels {
  if (!Number.isFinite(t)) return labels('—', '—', null, ctx);
  const { now, tr, timeZone } = ctx;
  const { day, time: clock } = clockAt(t, timeZone);
  // Spanish and Portuguese articles agree with the hour: singular at 1 only
  // (« a la 01:05 »), so not at 0 h, which format() alone would make singular.
  const n = clock.startsWith('01') ? 1 : 2;
  const daysAgo = now > 0 ? daysBetween(day, now, timeZone) : null;
  const ago = daysAgo === null ? null : elapsed(t, daysAgo, ctx);
  const mark = (text: string) => markLocalTime(text, t, ctx);

  // A reading a few minutes ahead can fall on tomorrow's date: still « now ».
  if (daysAgo === 0 || (daysAgo !== null && daysAgo < 0 && ago !== null)) {
    const when = mark(tr('time.atToday', { time: clock, n }));
    return labels(when, when, ago, ctx);
  }
  if (daysAgo === 1) {
    const when = mark(tr('time.atYesterday', { time: clock, n }));
    return labels(when, when, ago, ctx);
  }
  const date = shortDate(day, ctx);
  return labels(
    mark(tr('time.atDate', { date, time: clock, n })),
    mark(tr('time.atDate', { date: tr('time.onDate', { date }), time: clock, n })),
    ago,
    ctx,
  );
}

/**
 * What goes in brackets after a time written without its mark: « il y a 5 h »,
 * or « heure locale, il y a 5 h » (never two brackets in a row). Null without
 * a readable date or an elapsed time.
 */
export function agoInBrackets(t: number, ctx: ReadingContext): string | null {
  const { ago } = instantLabels(t, ctx);
  if (ago === null) return null;
  return clocksDiffer(t, ctx) ? ctx.tr('time.localTimeAgo', { ago }) : ago;
}

/** A reading of which only the day is published: that day, never an hour. */
export function dayLabels(ymd: string, ctx: ReadingContext): ReadingLabels {
  const { now, tr, timeZone } = ctx;
  if (utcOfDay(ymd) === null) return labels(ymd, ymd, null, ctx);
  const daysAgo = now > 0 ? daysBetween(ymd, now, timeZone) : null;
  // A future day comes from a clock behind the source's: never « il y a -1 j ».
  if (daysAgo !== null && daysAgo <= 1) {
    const day = tr(daysAgo === 1 ? 'time.dayYesterday' : 'time.dayToday');
    return labels(day, day, null, ctx);
  }
  const date = shortDate(ymd, ctx);
  return labels(date, tr('time.onDate', { date }), daysAgo === null ? null : tr('time.daysAgo', { n: daysAgo }), ctx);
}

/** « 14 déc. 2026 », for the tooltip of a bare day; empty when unreadable. */
export function longDay(ymd: string, localeTag: string): string {
  const t = utcOfDay(ymd);
  return t === null ? '' : new Intl.DateTimeFormat(localeTag, { dateStyle: 'medium', timeZone: 'UTC' }).format(t);
}

/** « 21/12/2026 13:00 »: the full date, for tooltips and country readings; « — » when unreadable. */
export function absoluteReading(t: number, ctx: ReadingZone): string {
  if (!Number.isFinite(t)) return '—';
  return markLocalTime(formatReading(new Date(t).toISOString(), ctx.localeTag, ctx.timeZone), t, ctx);
}
