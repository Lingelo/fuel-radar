/**
 * Which countries show prices from an old reading — pure decisions, rendered
 * as-is by the banner (StaleDataBanner), the station views and Settings.
 *
 * "Reading" = the country's last published update, meta.countries[c].lastUpdate
 * (the Spanish one is the ministry's own snapshot instant). It is NOT a
 * station's `d`: in France that is when the station itself last entered its
 * price, and about half of the French prices are older than 48 h without any
 * outage (measured 23/12/2026) — that per-station signal stays the 72 h icon
 * (isStale in data.ts, setting showStaleWarning).
 *
 * Never warn without proof: a missing, unreadable or future date, or a
 * country absent from meta.json, means no indicator.
 */

import type { CountryCode, MetaData } from '../types';

/** Same threshold as the data run's report (scripts/lib/meta.mjs). Strict: exactly 48 h is not old. */
export const COUNTRY_STALE_MS = 48 * 3600_000;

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

/** Countries whose reading is older than COUNTRY_STALE_MS, in FR, ES, PT order. */
export function staleCountries(meta: Meta, now: number = Date.now()): CountryReading[] {
  return COUNTRIES.flatMap((country) => (isCountryStale(meta, country, now) ? [{ country, lastUpdate: readingOf(meta, country)! }] : []));
}

/** The old reading to show on a station, or null when its country is up to date (or unknown). */
export function stationReading(meta: Meta, stationId: number, now: number = Date.now()): CountryReading | null {
  const country = stationCountry(stationId);
  return isCountryStale(meta, country, now) ? { country, lastUpdate: readingOf(meta, country)! } : null;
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

/** The banner shows when some country is old and this very list was not dismissed this session. */
export function isBannerVisible(list: readonly CountryReading[], dismissedKey: string | null): boolean {
  return list.length > 0 && bannerDismissKey(list) !== dismissedKey;
}

/** Absolute local date + time of a reading ("21/12/2026 02:30"); '—' when unreadable. */
export function formatReading(iso: string | null | undefined, localeTag: string, timeZone?: string): string {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '—';
  return new Intl.DateTimeFormat(localeTag, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(t);
}
