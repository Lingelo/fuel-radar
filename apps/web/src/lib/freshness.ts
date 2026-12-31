/**
 * Which countries show prices from an old reading — pure decisions, rendered
 * as-is by the banner (StaleDataBanner), the station views and Settings.
 *
 * "Reading" = the country's last published update, meta.countries[c].lastUpdate
 * (the Spanish one is the ministry's own snapshot instant). It is NOT a
 * station's `d`: in France that is when the station itself last entered its
 * price, and about half of the French prices are older than 48 h without any
 * outage (measured 23/12/2026) — that per-station signal stays the 72 h icon
 * (priceAge's `old` in lib/priceAge.ts, setting showStaleWarning).
 *
 * Never warn without proof: a missing, unreadable or future date, or a
 * country absent from meta.json, means no indicator.
 */

import type { CountryCode, MetaData } from '../types';

/** Same threshold as the data run's report (scripts/lib/meta.mjs). Strict: exactly 48 h is not old. */
export const COUNTRY_STALE_MS = 48 * 3600_000;

/**
 * A country marked `stale` by the data run (its source failed: proof, not a
 * guess) is shown as "not refreshed" once its reading is older than this:
 * 3× the robot's ~2 h cadence, so one missed run never raises an alert.
 * Strict: exactly 6 h is not late.
 */
export const COUNTRY_LATE_STALE_MS = 6 * 3600_000;

/** Station id offsets of scripts/lib/iberia.mjs (equality checked by a test). */
export const ES_ID_OFFSET = 100_000_000;
export const PT_ID_OFFSET = 200_000_000;

export const COUNTRIES: readonly CountryCode[] = ['FR', 'ES', 'PT'];

export interface CountryReading {
  country: CountryCode;
  lastUpdate: string;
}

export interface CountryRow {
  country: CountryCode;
  /** null when meta.json has no readable date for this country. */
  lastUpdate: string | null;
  stale: boolean;
}

type Meta = MetaData | null | undefined;

/** FR ids < 100 000 000 ≤ ES < 200 000 000 ≤ PT. */
export function stationCountry(id: number): CountryCode {
  if (id >= PT_ID_OFFSET) return 'PT';
  if (id >= ES_ID_OFFSET) return 'ES';
  return 'FR';
}

/** The country's reading, only when it is a readable date. */
function readingOf(meta: Meta, country: CountryCode): string | null {
  const iso = meta?.countries?.[country]?.lastUpdate;
  return typeof iso === 'string' && Number.isFinite(Date.parse(iso)) ? iso : null;
}

export function isCountryStale(meta: Meta, country: CountryCode, now: number = Date.now()): boolean {
  const iso = readingOf(meta, country);
  if (iso === null) return false;
  const age = now - Date.parse(iso);
  return age > COUNTRY_STALE_MS; // a future date has a negative age: never old
}

/**
 * "Prices not refreshed" for the user: `stale` for more than 6 h, or a reading
 * older than 48 h whatever the status (safety net when the data run stops
 * altogether). Never without a readable date. isCountryStale (48 h, age only)
 * stays the workflow report's rule and the Settings red icon.
 */
export function isCountryLate(meta: Meta, country: CountryCode, now: number = Date.now()): boolean {
  const iso = readingOf(meta, country);
  if (iso === null) return false;
  const age = now - Date.parse(iso);
  const failed = meta?.countries?.[country]?.status === 'stale';
  return age > COUNTRY_STALE_MS || (failed && age > COUNTRY_LATE_STALE_MS);
}

/** Countries whose prices are not refreshed (isCountryLate), in FR, ES, PT order. */
export function staleCountries(meta: Meta, now: number = Date.now()): CountryReading[] {
  return COUNTRIES.flatMap((country) => (isCountryLate(meta, country, now) ? [{ country, lastUpdate: readingOf(meta, country)! }] : []));
}

/** The reading to show on a station whose country is not refreshed (isCountryLate), else null. */
export function stationReading(meta: Meta, stationId: number, now: number = Date.now()): CountryReading | null {
  const country = stationCountry(stationId);
  return isCountryLate(meta, country, now) ? { country, lastUpdate: readingOf(meta, country)! } : null;
}

/** Settings › Data: always the three countries. */
export function countryRows(meta: Meta, now: number = Date.now()): CountryRow[] {
  return COUNTRIES.map((country) => ({ country, lastUpdate: readingOf(meta, country), stale: isCountryStale(meta, country, now) }));
}

/**
 * Session key of a dismissed banner: the list of old countries AND their
 * readings, so the banner comes back when another country lags or when a
 * country recovers and lags again. Empty list → ''.
 */
export function bannerDismissKey(list: readonly CountryReading[]): string {
  return list.map((r) => `${r.country}@${r.lastUpdate}`).join(',');
}

/**
 * The banner shows when some old country of the list was not dismissed this
 * session. Country by country: the list follows the visible area, so a
 * dismissed country must stay so when its neighbour enters or leaves the view.
 */
export function isBannerVisible(list: readonly CountryReading[], dismissedKey: string | null): boolean {
  const dismissed = dismissedKey?.split(',') ?? [];
  return list.some((r) => !dismissed.includes(bannerDismissKey([r])));
}

/** Session key once `list` is dismissed too: what was dismissed before stays. */
export function dismissReadings(dismissedKey: string | null, list: readonly CountryReading[]): string {
  const before = dismissedKey ? dismissedKey.split(',') : [];
  return [...new Set([...before, ...list.map((r) => bannerDismissKey([r]))])].join(',');
}

/** Absolute local date + time of a reading ("21/12/2026 02:30"); '—' when unreadable. */
export function formatReading(iso: string | null | undefined, localeTag: string, timeZone?: string): string {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '—';
  return new Intl.DateTimeFormat(localeTag, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(t);
}
