// Which load message a screen shows (SPEC D4): `error` when something is
// missing, `stale` when everything is shown but partly from a copy. Type-only
// imports: node --test loads this file.
import type { CountriesHistory, NationalHistory, TrendScope } from './data';
import type { DataRead } from './dataFile';

export type Notice = 'error' | 'stale' | null;

/**
 * The favorites among the stations read, one per id: a station whose
 * department was corrected can be in two files at once, its old one being a
 * copy. Counted twice, it would hide that another favorite is missing.
 */
export function findFavorites<S extends { id: number }>(stations: readonly S[], favorites: ReadonlySet<number>): S[] {
  return [...new Map(stations.filter((s) => favorites.has(s.id)).map((s) => [s.id, s])).values()];
}

/** Favorites: null keeps the screen's own texts (loading, list). */
export function favoritesNotice(s: {
  /** Favorites saved, and found so far. */
  total: number;
  resolved: number;
  failed: boolean;
  stale: boolean;
}): Notice {
  if (s.total === 0) return null;
  // Nothing found in an old copy proves nothing: same as a failure.
  if (s.resolved < s.total && (s.failed || (s.stale && s.resolved === 0))) return 'error';
  return s.stale ? 'stale' : null;
}

const noticeOf = (r: DataRead<unknown>): Notice => (r.status !== 'error' ? null : r.cached === null ? 'error' : 'stale');

/**
 * Trends of a scope. France has its own yearly archive; the short series of
 * the countries file only replaces it when it does not exist — after a
 * failure, that short series is shown too, but the archive is missing.
 */
export function trendsNotice(
  scope: TrendScope,
  national: DataRead<NationalHistory> | null,
  countries: DataRead<CountriesHistory> | null,
): Notice {
  if (!national || !countries) return null; // still loading
  return noticeOf(scope === 'FR' && national.status !== 'absent' ? national : countries);
}
