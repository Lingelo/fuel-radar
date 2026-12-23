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
import { calendarDaysAgo, isDateOnly, localDay } from './dayLabel.ts';
import { formatReading, isCountryLate, stationCountry, type CountryReading } from './freshness.ts';

/** The per-price 72 h alert (setting showStaleWarning); replaces isStale, formerly in data.ts. */
export const PRICE_OLD_MS = 72 * 3600_000;
/** Up to this age an instant reads in hours (« il y a 32 h »), not in rounded days. */
export const HOURS_LABEL_MAX_MS = 48 * 3600_000;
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
  /** Calendar days since `day` in the user's time zone, for 'day'; null otherwise. */
  daysAgo: number | null;
  /** Older than 72 h. */
  old: boolean;
  /** The station's country is not refreshed (isCountryLate). */
  countryLate: boolean;
}

export type PriceWarn = null | 'old' | 'countryLate';

export interface PriceAgeView {
  label: string;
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

const madridDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });

/** `YYYY-MM-DD` of an instant in Madrid. */
function dayInMadrid(t: number): string {
  const parts = Object.fromEntries(madridDay.formatToParts(t).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The exact Spanish reading for a station of day `d`, or null (A2 guard). */
function spanishInstant(meta: Meta, d: string): number | null {
  const t = Date.parse(meta?.countries?.ES?.lastUpdate ?? '');
  return Number.isFinite(t) && dayInMadrid(t) === d ? t : null;
}

/**
 * Age of one fuel price. `now` is the freshness clock of the view (useMeta's
 * `at`); 0 or less means "no clock yet": no age, no alert.
 */
export function priceAge(stationId: number, fuelPrice: FuelPrice | null | undefined, meta: Meta, now: number): PriceAge {
  const country = stationCountry(stationId);
  const clock = now > 0;
  const d = typeof fuelPrice?.d === 'string' ? fuelPrice.d.trim() : null;
  const base: PriceAge = { country, precision: 'day', at: null, day: d, ageMs: null, daysAgo: null, old: false, countryLate: clock && isCountryLate(meta, country, now) };
  if (d === null || !clock) return base;

  if (isDateOnly(d)) {
    const instant = country === 'ES' ? spanishInstant(meta, d) : null;
    if (instant !== null) return withInstant(base, instant, now);
    const ageMs = now - Date.parse(d); // from midnight UTC, the 72 h rule the app has always applied
    if (!Number.isFinite(ageMs)) return base;
    return { ...base, ageMs, daysAgo: calendarDaysAgo(d, new Date(now)), old: ageMs > PRICE_OLD_MS };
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
  if (ageMs < HOURS_LABEL_MAX_MS) return tr('time.hoursAgo', { n: Math.floor(ageMs / 3600_000) });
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

/** Label and tooltip of a price age (A3). `timeZone` is for tests; the app uses the user's. */
export function formatPriceAge(age: PriceAge, messages: Messages, localeTag: string, timeZone?: string): { label: string; title: string } {
  const tr = translator(messages);
  if (age.precision === 'instant' && age.at !== null) {
    const iso = new Date(age.at).toISOString();
    const label = age.ageMs === null ? formatReading(iso, localeTag, timeZone) : formatInstantAge(age.ageMs, age.at, tr, localeTag, timeZone);
    return { label, title: formatReading(iso, localeTag, timeZone) };
  }
  if (age.day === null) return { label: '—', title: '' };
  const day = localDay(age.day);
  if (!day) return { label: age.day, title: '' };
  return { label: formatDayAge(age.day, age.daysAgo, tr, localeTag), title: day.toLocaleDateString(localeTag, { dateStyle: 'medium' }) };
}

const COUNTRY_KEYS = { FR: 'trends.countryFR', ES: 'trends.countryES', PT: 'trends.countryPT' } as const;

/**
 * « Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h) »,
 * the banner's line and StaleReading's (SPEC R6). `{date}` receives
 * `stale.when` (date + age), so the templates keep their two placeholders.
 */
export function staleCountryText(
  key: 'stale.banner' | 'stale.reading',
  reading: CountryReading,
  messages: Messages,
  localeTag: string,
  now: number,
  timeZone?: string,
): string {
  const tr = translator(messages);
  const abs = formatReading(reading.lastUpdate, localeTag, timeZone);
  const t = Date.parse(reading.lastUpdate);
  const date = now > 0 && Number.isFinite(t) ? tr('stale.when', { date: abs, ago: formatInstantAge(now - t, t, tr, localeTag, timeZone) }) : abs;
  return tr(key, { country: tr(COUNTRY_KEYS[reading.country]), date });
}

/**
 * What a view shows for a price (A4): one alert at most, « not refreshed »
 * first. The country alert does not depend on showStaleWarning (it is about
 * the source, not a preference) but is left to the element that already
 * carries it in the view (countryShownElsewhere).
 */
export function priceAgeView(age: PriceAge, options: PriceAgeOptions, messages: Messages, localeTag: string, timeZone?: string): PriceAgeView {
  const { label, title } = formatPriceAge(age, messages, localeTag, timeZone);
  const warn: PriceWarn =
    age.countryLate && !options.countryShownElsewhere ? 'countryLate' : age.old && options.showStaleWarning ? 'old' : null;
  const reason = warn === 'countryLate' ? messages['stale.country'] : warn === 'old' ? messages['station.staleTitle'] : null;
  return { label, title: reason && title ? `${title} — ${reason}` : reason ?? title, warn, reason };
}
