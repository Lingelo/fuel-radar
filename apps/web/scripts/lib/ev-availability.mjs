/**
 * Availability-only refresh of the French charging stations (every ~2 h,
 * update-ev.yml). Works from the files already published — tiles,
 * index.json, points.json — and only downloads the IRVE dynamic file
 * (~10 MB), never the 130 MB static base.
 *
 * Outcomes (never throws):
 *   { status: 'ok' }            tiles rewritten with fresh `av`, to be deployed
 *   { status: 'failed' }        dynamic file unavailable: nothing written, the
 *                               published files stay online (no deploy)
 *   { status: 'needs-static' }  no usable published state (first run, missing
 *                               points.json, mapping that no longer matches, or
 *                               a static list older than STATIC_MAX_AGE_MS):
 *                               the caller runs the full static refresh instead
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { collectAvailability, applyAvailability } from './ev-france.mjs';
import { evPaths, writeEvCountry } from './ev-publish.mjs';
import { annotate, readJsonFile, writeStatus } from './publish.mjs';

/** Daily static run missed (dropped cron, failure) → the 2-hourly run does it. */
export const STATIC_MAX_AGE_MS = 26 * 3600_000;
/** Below this share of known stations, the mapping is considered broken. */
const MIN_KNOWN_SHARE = 0.9;

/** Published FR state on disk, or the reason it cannot be used. */
export function readFranceState(cfg, now = Date.now()) {
  const dir = join(evPaths(cfg).evDir, 'FR');
  const manifest = readJsonFile(join(dir, 'index.json'));
  if (!manifest?.tiles || Object.keys(manifest.tiles).length === 0) return { reason: 'no published FR manifest' };
  const age = now - Date.parse(manifest.lastUpdate ?? '');
  if (!Number.isFinite(age)) return { reason: 'FR manifest without a valid lastUpdate' };
  if (age > STATIC_MAX_AGE_MS) return { reason: `static list is ${Math.round(age / 3600_000)} h old (> ${STATIC_MAX_AGE_MS / 3600_000} h)` };
  const points = readJsonFile(join(dir, 'points.json'));
  if (!points || typeof points !== 'object') return { reason: 'no ev/FR/points.json (published by the static run)' };
  const tiles = {};
  for (const key of Object.keys(manifest.tiles)) {
    const file = join(dir, `${key}.json`);
    const list = existsSync(file) ? readJsonFile(file) : null;
    if (!Array.isArray(list)) return { reason: `tile ev/FR/${key}.json missing or unreadable` };
    tiles[key] = list;
  }
  return { manifest, tiles, points };
}

/**
 * @param {{ cfg: object, fetchDynamic: (signal: AbortSignal) => Promise<Iterable<object>>,
 *           now?: Date, log?: Console, deadlineMs?: number }} opts
 *   fetchDynamic resolves the rows of the IRVE dynamic CSV (objects).
 */
export async function runEvAvailability({ cfg, fetchDynamic, now = new Date(), log = console, deadlineMs = 5 * 60_000 }) {
  const state = readFranceState(cfg, now.getTime());
  if (!state.manifest) {
    log.log(`ev FR availability: ${state.reason} — full static refresh needed.`);
    return { status: 'needs-static', reason: state.reason };
  }

  let rows;
  try {
    rows = await fetchDynamic(AbortSignal.timeout(deadlineMs));
  } catch (err) {
    annotate('warning', `ev FR: availability not refreshed (${err.message}) — published files kept`, log);
    writeStatus(cfg, 'ev-FR', { country: 'FR', status: 'stale', source: 'availability-failed', lastUpdate: state.manifest.lastUpdate, error: err.message });
    return { status: 'failed', reason: err.message };
  }

  const { map, stats: dynamic } = collectAvailability(rows, { now: now.getTime() });
  const tiles = {};
  let total = 0, known = 0, withAvailability = 0;
  for (const [key, list] of Object.entries(state.tiles)) {
    const r = applyAvailability(list, state.points, map, now.getTime());
    tiles[key] = r.stations;
    total += list.length;
    known += r.known;
    withAvailability += r.withAvailability;
  }
  if (total === 0 || known / total < MIN_KNOWN_SHARE) {
    const reason = `points.json matches ${known}/${total} published stations`;
    log.log(`ev FR availability: ${reason} — full static refresh needed.`);
    return { status: 'needs-static', reason };
  }

  const manifest = {
    ...state.manifest,
    availabilityAt: now.toISOString(),
    stats: { ...state.manifest.stats, withAvailability, dynamic },
  };
  writeEvCountry(cfg, 'FR', { tiles, manifest, extra: { 'points.json': state.points } });
  writeStatus(cfg, 'ev-FR', { country: 'FR', status: 'ok', source: 'availability', lastUpdate: manifest.lastUpdate, availabilityAt: manifest.availabilityAt, stations: total, withAvailability });
  log.log(`ev FR availability: ${withAvailability}/${total} stations with a reading (${dynamic.points} points read).`);
  return { status: 'ok', withAvailability, stations: total };
}
