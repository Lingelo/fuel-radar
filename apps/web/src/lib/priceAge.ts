/**
 * The real age of each displayed price, its label and its alert — pure
 * decisions, rendered as-is by the list, the popover, the station card and the
 * detail screen (SPEC A2-A4). No React, no data.ts (which pulls React and
 * import.meta.env): node --test loads this file.
 *
 * A station's `d` is a bare day (`YYYY-MM-DD`) in the three countries:
 *  - FR / PT: the day the STATION entered its price (the hour is dropped by the
 *    pipeline), so the age is only known to the day;
 *  - ES: the day of the ministry snapshot, whose exact instant is
 *    meta.countries.ES.lastUpdate. We use that instant only when its Madrid day
 *    IS `d` (meta.json and department files can come from different runs, e.g.
 *    a service worker cache): never an invented hour.
 */

import type { CountryCode, FuelPrice, MetaData } from '../types';
import type { MessageKey } from '../i18n/messages.ts';
import { format, type Params } from '../i18n/format.ts';
import { isDateOnly, localDay } from './dayLabel.ts';
import { formatReading, isCountryLate, stationCountry, type CountryReading } from './freshness.ts';
import { HOURS_MAX_MS, absoluteReading, agoInBrackets, countryTimeZone, dayIn, dayLabels, instantLabels, longDay, type ReadingContext } from './readingTime.ts';

/** The per-price 72 h alert (setting showStaleWarning); replaces isStale, formerly in data.ts. */
export const PRICE_OLD_MS = 72 * 3600_000;
const WEEK_MS = 7 * 24 * 3600_000;

type Meta = MetaData | null | undefined;
export type Messages = Record<MessageKey, string>;
export type Translate = (key: MessageKey, params?: Params) => string;

export interface PriceAge {
  country: CountryCode;
  /** 'instant' when the exact time is known (Spain, guarded), else 'day'. */
  precision: 'instant' | 'day';
  /** Epoch ms of the reading, for 'instant'; null otherwise. */
  at: number | null;
  /** The station's raw `d` (null when the fuel has no price). */
  day: string | null;
  /** now − reading (from midnight UTC for a day); null without a usable clock or date. */
  ageMs: number | null;
  /** The clock the age was computed with (0 or less: none). */
  now: number;
  /** The station's zone: its days and hours are read there, never in the user's (SPEC A2). */
  timeZone: string;
  /** Older than 72 h. */
  old: boolean;
  /** The station's country is not refreshed (isCountryLate). */
  countryLate: boolean;
}

export type PriceWarn = null | 'old' | 'countryLate';

export interface PriceAgeView {
  label: string;
  /** The label after a verb: « Mis à jour le 14 déc. · il y a 9 j ». */
  sentence: string;
  /** Absolute date (and time when known), for the tooltip. */
  title: string;
  warn: PriceWarn;
  /** Translated reason of the alert (screen readers, tooltip); null without alert. */
  reason: string | null;
}

export interface PriceAgeOptions {
  /** The user's 72 h setting (showStaleWarning). */
  showStaleWarning: boolean;
  /** The country indicator is already carried by another element of the view (StaleReading, PriceSourceLine). */
  countryShownElsewhere: boolean;
}

/**
 * The exact Spanish reading for a station of day `d`, or null (A2 guard). `d`
 * is the ministry's day, so it is compared in Madrid, Canary Islands included.
 */
function spanishInstant(meta: Meta, d: string): number | null {
  const t = Date.parse(meta?.countries?.ES?.lastUpdate ?? '');
  return Number.isFinite(t) && dayIn(t, countryTimeZone('ES')) === d ? t : null;
}

/**
 * Age of one fuel price. `now` is the freshness clock of the view (useMeta's
 * `at`); 0 or less means "no clock yet": no age, no alert. `timeZone`: the
 * station's (stationTimeZone); by default its country's, never the machine's.
 */
export function priceAge(
  stationId: number,
  fuelPrice: FuelPrice | null | undefined,
  meta: Meta,
  now: number,
  timeZone: string = countryTimeZone(stationCountry(stationId)),
): PriceAge {
  const country = stationCountry(stationId);
  const clock = now > 0;
  const d = typeof fuelPrice?.d === 'string' ? fuelPrice.d.trim() : null;
  const base: PriceAge = { country, precision: 'day', at: null, day: d, ageMs: null, now, timeZone, old: false, countryLate: clock && isCountryLate(meta, country, now) };
  if (d === null || !clock) return base;

  if (isDateOnly(d)) {
    const instant = country === 'ES' ? spanishInstant(meta, d) : null;
    if (instant !== null) return withInstant(base, instant, now);
    const ageMs = now - Date.parse(d); // from midnight UTC, the 72 h rule the app has always applied
    if (!Number.isFinite(ageMs)) return base;
    return { ...base, ageMs, old: ageMs > PRICE_OLD_MS };
  }
  // A full timestamp (none published today, kept for robustness): read as is.
  const t = Date.parse(d);
  return Number.isFinite(t) ? withInstant(base, t, now) : base;
}

function withInstant(base: PriceAge, at: number, now: number): PriceAge {
  const ageMs = now - at;
  return { ...base, precision: 'instant', at, ageMs, old: ageMs > PRICE_OLD_MS };
}

/**
 * « à l'instant », « il y a N min », « il y a N h » up to 48 h (32 h is not
 * « 1 j »), « il y a N j » up to a week, then the date. Minutes and hours are
 * whole units elapsed; days are rounded. A future instant reads « à l'instant ».
 */
export function formatInstantAge(ageMs: number, at: number, tr: Translate, localeTag: string, timeZone?: string): string {
  if (ageMs < 60_000) return tr('time.now');
  if (ageMs < 3600_000) return tr('time.minAgo', { n: Math.floor(ageMs / 60_000) });
  if (ageMs < HOURS_MAX_MS) return tr('time.hoursAgo', { n: Math.floor(ageMs / 3600_000) });
  if (ageMs < WEEK_MS) return tr('time.daysAgo', { n: Math.round(ageMs / 86_400_000) });
  return new Date(at).toLocaleDateString(localeTag, { timeZone });
}

/**
 * A bare day: « aujourd'hui », « hier », then « 14 déc. · il y a 8 j ». A day
 * in the future (user's time zone behind the station's) reads « aujourd'hui ».
 * Without a count (no clock), the short date alone.
 */
export function formatDayAge(ymd: string, daysAgo: number | null, tr: Translate, localeTag: string): string {
  const day = localDay(ymd);
  if (!day) return ymd;
  const short = day.toLocaleDateString(localeTag, { day: 'numeric', month: 'short' });
  if (daysAgo === null) return short;
  if (daysAgo <= 0) return tr('time.dayToday');
  if (daysAgo === 1) return tr('time.dayYesterday');
  return tr('time.dayAgo', { date: short, n: daysAgo });
}

export function translator(messages: Messages): Translate {
  return (key, params) => format(messages[key] ?? key, params);
}

/** Every label of a price age (A1): the exact time when it is known, else the day alone. */
function priceAgeLabels(age: PriceAge, messages: Messages, localeTag: string, timeZone: string = age.timeZone, deviceTimeZone?: string) {
  if (age.day === null) return { label: '—', sentence: '—', title: '' };
  const ctx: ReadingContext = { now: age.now, tr: translator(messages), localeTag, timeZone, deviceTimeZone };
  if (age.at !== null) {
    const { label, sentence } = instantLabels(age.at, ctx);
    return { label, sentence, title: absoluteReading(age.at, ctx) };
  }
  const { label, sentence } = dayLabels(age.day, ctx);
  return { label, sentence, title: longDay(age.day, localeTag) };
}

/**
 * Label and tooltip of a price age. `timeZone` overrides the station's (tests);
 * `deviceTimeZone` adds « (heure locale) » when the device shows another time.
 */
export function formatPriceAge(age: PriceAge, messages: Messages, localeTag: string, timeZone?: string, deviceTimeZone?: string): { label: string; title: string } {
  const { label, title } = priceAgeLabels(age, messages, localeTag, timeZone, deviceTimeZone);
  return { label, title };
}

/** « 21/12/2026 13:00 (il y a 32 h) »; the date alone without a clock. */
function readingWithAge(t: number, ctx: ReadingContext): string {
  const ago = agoInBrackets(t, ctx);
  return ago === null ? absoluteReading(t, ctx) : ctx.tr('stale.when', { date: formatReading(new Date(t).toISOString(), ctx.localeTag, ctx.timeZone), ago });
}

const COUNTRY_KEYS = { FR: 'trends.countryFR', ES: 'trends.countryES', PT: 'trends.countryPT' } as const;

/**
 * « Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h) »,
 * the banner's line and StaleReading's (SPEC R6). `{date}` receives
 * `stale.when` (date + age), so the templates keep their two placeholders.
 * `timeZone`: the station's, by default its country's.
 */
export function staleCountryText(
  key: 'stale.banner' | 'stale.reading',
  reading: CountryReading,
  messages: Messages,
  localeTag: string,
  now: number,
  timeZone: string = countryTimeZone(reading.country),
  deviceTimeZone?: string,
): string {
  const tr = translator(messages);
  return tr(key, { country: tr(COUNTRY_KEYS[reading.country]), date: readingWithAge(Date.parse(reading.lastUpdate), { now, tr, localeTag, timeZone, deviceTimeZone }) });
}

/**
 * What a view shows for a price (A4): one alert at most, « not refreshed »
 * first. The country alert does not depend on showStaleWarning (it is about
 * the source, not a preference) but is left to the element that already
 * carries it in the view (countryShownElsewhere).
 */
export function priceAgeView(
  age: PriceAge,
  options: PriceAgeOptions,
  messages: Messages,
  localeTag: string,
  timeZone?: string,
  deviceTimeZone?: string,
): PriceAgeView {
  const { label, sentence, title } = priceAgeLabels(age, messages, localeTag, timeZone, deviceTimeZone);
  const warn: PriceWarn =
    age.countryLate && !options.countryShownElsewhere ? 'countryLate' : age.old && options.showStaleWarning ? 'old' : null;
  const reason = warn === 'countryLate' ? messages['stale.country'] : warn === 'old' ? messages['station.staleTitle'] : null;
  return { label, sentence, title: reason && title ? `${title} — ${reason}` : reason ?? title, warn, reason };
}
