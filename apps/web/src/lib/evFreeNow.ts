// « Libre maintenant » rules. No runtime imports, so node --test can load this
// file directly (Node strips the types, `import type` included).
import type { EvStation } from '../types';

/**
 * « Libre maintenant » : at least one free point in a reading younger than
 * this when the map is shown. Same bound as the robot's own cut-off (3 h):
 * with a refresh every ~2 h, a stricter bound would empty the filter between
 * two runs.
 */
export const EV_FREE_NOW_MAX_AGE_MS = 3 * 3600_000;

/** Readings stamped slightly in the future (clock skew) are still accepted. */
const FUTURE_SKEW_MS = 5 * 60_000;

/** Availability published and read less than 3 h before `now` (pins, filter). */
export function isAvailabilityRecent(s: Pick<EvStation, 'av'>, now: number): boolean {
  if (!s.av) return false;
  const t = Date.parse(s.av.t);
  return Number.isFinite(t) && now - t <= EV_FREE_NOW_MAX_AGE_MS && t <= now + FUTURE_SKEW_MS;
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
 * - `ok`: at least one recent reading.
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
