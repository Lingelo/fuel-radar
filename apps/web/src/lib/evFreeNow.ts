// Availability freshness: ONE rule for the « libre maintenant » filter, its
// state in the filter sheet and the station card (SPEC R3). No runtime
// imports, so node --test can load this file directly (Node strips the types,
// `import type` included).
import type { EvStation } from '../types';

/**
 * A reading (`av.t`, the OLDEST point reading of the station) is « current »
 * while younger than this, measured at the same instant for every use.
 *
 * Invariant: robot cut-off at generation (3 h, scripts/lib/ev-france.mjs
 * AVAILABILITY_MAX_AGE_MS) + nominal interval between two availability runs
 * (1 h, .github/workflows/update-ev.yml). Measured on 12/12/2026: at
 * publication the reading age is p50 90 min, p95 172 min, max 180 min, so a
 * 3 h bound emptied the filter minutes after each run.
 */
export const EV_AVAILABILITY_FRESH_MS = 4 * 3600_000;

/** Same bound under its historical name (filter « libre maintenant »). */
export const EV_FREE_NOW_MAX_AGE_MS = EV_AVAILABILITY_FRESH_MS;

/** Readings stamped slightly in the future (clock skew) are still accepted. */
const FUTURE_SKEW_MS = 5 * 60_000;

/**
 * Freshness of a station's availability at `now`:
 * - `none`: nothing published, unreadable date, or dated in the future;
 * - `fresh`: counts may be shown as current;
 * - `old`: published but older than the bound — « may have changed ».
 */
export type EvAvailabilityFreshness = 'none' | 'fresh' | 'old';

export function evAvailabilityFreshness(s: Pick<EvStation, 'av'>, now: number): EvAvailabilityFreshness {
  if (!s.av) return 'none';
  const t = Date.parse(s.av.t);
  if (!Number.isFinite(t) || t > now + FUTURE_SKEW_MS) return 'none';
  return now - t <= EV_AVAILABILITY_FRESH_MS ? 'fresh' : 'old';
}

/** Whole hours since the reading (≥ 1), for « disponibilité d'il y a N h ». */
export function evAvailabilityAgeHours(s: Pick<EvStation, 'av'>, now: number): number | null {
  if (!s.av) return null;
  const t = Date.parse(s.av.t);
  if (!Number.isFinite(t)) return null;
  return Math.max(1, Math.floor((now - t) / 3600_000));
}

/** Availability published and current at `now` (pins, filter). */
export function isAvailabilityRecent(s: Pick<EvStation, 'av'>, now: number): boolean {
  return evAvailabilityFreshness(s, now) === 'fresh';
}
const isRecent = isAvailabilityRecent;

export function isFreeNow(s: EvStation, now: number): boolean {
  return !!s.av && s.av.f > 0 && isRecent(s, now);
}

/**
 * Whether the « libre maintenant » filter can work on these stations:
 * - `none`: no station publishes availability (Spain, Portugal, or no data);
 * - `stale`: availability exists but every reading is older than the bound
 *   (robot late or failing); filtering would empty the map;
 * - `ok`: at least one current reading.
 * The filter is only applied, and the checkbox only enabled, when `ok`.
 */
export type EvFreeNowState = 'ok' | 'none' | 'stale';

export function evFreeNowState(stations: readonly EvStation[], now: number): EvFreeNowState {
  let any = false;
  for (const s of stations) {
    if (!s.av) continue;
    if (isRecent(s, now)) return 'ok';
    any = true;
  }
  return any ? 'stale' : 'none';
}
