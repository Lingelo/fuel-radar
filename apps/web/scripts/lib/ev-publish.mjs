/**
 * Per-country publication of the charging layer, same contract as the fuel
 * prices (lib/publish.mjs) but OPTIONAL: a failure never throws and never
 * makes the run red — the fuel prices must always be published.
 *
 *   data/ev/{CC}/index.json      manifest { country, status, lastUpdate, availabilityAt, source, stats, tiles }
 *   data/ev/{CC}/{lat}_{lng}.json stations of a 1° tile
 *   data/ev/meta.json             all manifests (written by writeEvMeta)
 *
 * Failure → the last published files of that country are fetched from the
 * live site; if there are none (first deployment), the country is `missing`.
 */

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchJson } from './http.mjs';
import { EV_COUNTRIES, MAX_TILE_BYTES, groupTiles, validateEvCountry } from './ev-model.mjs';
import { annotate, mapLimit, readJsonFile, writeJsonAtomic, writeStatus } from './publish.mjs';

export const EV_SOURCES = Object.freeze({
  FR: {
    name: 'Base nationale des IRVE — transport.data.gouv.fr',
    url: 'https://transport.data.gouv.fr/datasets/base-nationale-des-points-de-recharge-pour-vehicules-electriques-en-france-irve',
    licence: 'Licence Ouverte 2.0',
    licenceUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/',
  },
  ES: {
    name: 'DGT / MITERD — Punto de Acceso Nacional',
    url: 'https://nap.dgt.es/en/dataset/puntos-de-recarga-electrica-para-vehiculos',
    licence: 'CC BY 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  },
  PT: {
    name: '© OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    licence: 'ODbL 1.0',
    licenceUrl: 'https://opendatacommons.org/licenses/odbl/',
  },
});

export function evPaths(cfg) {
  const evDir = join(cfg.dataDir, 'ev');
  return { evDir, staging: join(cfg.pipelineDir, 'ev-staging') };
}

/** Write a country's tiles + manifest to a staging dir, then swap the directory in one rename. */
export function writeEvCountry(cfg, country, { tiles, manifest, extra = {} }) {
  const { evDir, staging } = evPaths(cfg);
  const stage = join(staging, country);
  const target = join(evDir, country);
  const old = join(evDir, `.old-${country}`);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  mkdirSync(evDir, { recursive: true });
  try {
    for (const [key, list] of Object.entries(tiles)) writeFileSync(join(stage, `${key}.json`), JSON.stringify(list));
    // Pipeline state published next to the tiles (e.g. points.json), never read by the app.
    for (const [name, data] of Object.entries(extra)) if (data) writeFileSync(join(stage, name), JSON.stringify(data));
    writeFileSync(join(stage, 'index.json'), JSON.stringify(manifest));
    rmSync(old, { recursive: true, force: true });
    if (existsSync(target)) renameSync(target, old);
    renameSync(stage, target);
    rmSync(old, { recursive: true, force: true });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Live manifest of a country, or null (first deployment, site down). */
async function fetchLiveManifest(cfg, country, http) {
  if (!cfg.liveBaseUrl) return null;
  try {
    const m = await fetchJson(`${cfg.liveBaseUrl}ev/${country}/index.json`, { ...http, attempts: 2 });
    return m && typeof m === 'object' && m.tiles ? m : null;
  } catch {
    return null;
  }
}

/** All tiles of the live publication of a country, all or nothing. */
export async function fetchLiveEvCountry(cfg, country, manifest, http) {
  const keys = Object.keys(manifest?.tiles ?? {});
  if (keys.length === 0) throw new Error(`live ev/${country}/index.json lists no tile`);
  const lists = await mapLimit(keys, 8, async (k) => {
    const list = await fetchJson(`${cfg.liveBaseUrl}ev/${country}/${encodeURIComponent(k)}.json`, http);
    if (!Array.isArray(list)) throw new Error(`live ev/${country}/${k}.json is not an array`);
    return list;
  });
  const tiles = {};
  keys.forEach((k, i) => { tiles[k] = lists[i]; });
  return tiles;
}

/** Live pipeline-state files of a country (best effort: a missing one only forces a static run later). */
async function fetchLiveExtra(cfg, country, http) {
  const extra = {};
  for (const name of EXTRA_FILES[country] ?? []) {
    try {
      const data = await fetchJson(`${cfg.liveBaseUrl}ev/${country}/${name}`, { ...http, attempts: 1 });
      if (data && typeof data === 'object') extra[name] = data;
    } catch {
      // absent before the first v2 static run
    }
  }
  return extra;
}

const EXTRA_FILES = { FR: ['points.json'] };

function tileWarnings(country, tiles) {
  const out = [];
  for (const [k, list] of Object.entries(tiles)) {
    const bytes = Buffer.byteLength(JSON.stringify(list));
    if (bytes > MAX_TILE_BYTES) out.push(`ev/${country}/${k}.json is ${Math.round(bytes / 1024)} KB (limit ${MAX_TILE_BYTES / 1024} KB)`);
  }
  return out;
}

/**
 * Produce → validate → publish one country's charging stations. Never throws.
 *
 * @param {'FR'|'ES'|'PT'} country
 * @param {(ctx: { signal: AbortSignal }) => Promise<{ stations: object[], stats?: object, availabilityAt?: string|null }>} produce
 * @param {{ cfg: object, reuseIfYoungerThanMs?: number }} opts  reuse the live
 *   publication instead of querying the source when it is recent enough
 *   (Overpass asks automated clients to stay rare).
 */
export async function runEvCountry(country, produce, { cfg, fetchImpl = fetch, log = console, now = new Date(), sleep, deadlineMs = 10 * 60_000, reuseIfYoungerThanMs = 0 } = {}) {
  const http = { fetchImpl, log, sleep, attempts: 3, baseDelayMs: 3000, timeoutMs: 60_000 };
  const live = await fetchLiveManifest(cfg, country, http);
  const source = EV_SOURCES[country];
  let status;

  const liveAge = live?.lastUpdate ? now.getTime() - Date.parse(live.lastUpdate) : Infinity;
  if (reuseIfYoungerThanMs > 0 && live?.status === 'ok' && liveAge >= 0 && liveAge < reuseIfYoungerThanMs) {
    try {
      const tiles = await fetchLiveEvCountry(cfg, country, live, http);
      writeEvCountry(cfg, country, { tiles, manifest: live, extra: await fetchLiveExtra(cfg, country, http) });
      status = { country, status: 'ok', source: 'live-reuse', lastUpdate: live.lastUpdate, stations: live.stats?.stations ?? null };
      log.log(`ev ${country}: live publication from ${live.lastUpdate} reused (younger than ${Math.round(reuseIfYoungerThanMs / 3600_000)} h).`);
      writeStatus(cfg, `ev-${country}`, status);
      return status;
    } catch (err) {
      log.warn(`ev ${country}: could not reuse the live publication (${err.message}) — querying the source`);
    }
  }

  const deadline = AbortSignal.timeout(deadlineMs);
  try {
    const { stations, stats = {}, availabilityAt = null, extra = {} } = await produce({ signal: deadline });
    const verdict = validateEvCountry(country, stations, { previousStations: live?.stats?.stations ?? null });
    if (!verdict.ok) throw new Error(`rejected by publication guards: ${verdict.reasons.join('; ')}`);
    const { tiles, bbox } = groupTiles(stations);
    const warnings = tileWarnings(country, tiles);
    for (const w of warnings) annotate('warning', w, log);
    const manifest = {
      country,
      status: 'ok',
      lastUpdate: now.toISOString(),
      availabilityAt,
      source,
      stats: { ...stats, stations: stations.length },
      tiles: bbox,
    };
    writeEvCountry(cfg, country, { tiles, manifest, extra });
    status = { country, status: 'ok', source: 'fresh', lastUpdate: manifest.lastUpdate, stations: stations.length, warnings };
    log.log(`ev ${country}: published ${stations.length} stations in ${Object.keys(tiles).length} tiles.`);
  } catch (cause) {
    const err = deadline.aborted ? new Error(`source deadline of ${Math.round(deadlineMs / 1000)} s exceeded (${cause.message})`) : cause;
    annotate('warning', `ev ${country}: charging stations not updated — ${err.message}`, log);
    status = { country, status: 'missing', source: null, lastUpdate: null, stations: 0, error: err.message };
    if (live) {
      try {
        const tiles = await fetchLiveEvCountry(cfg, country, live, http);
        writeEvCountry(cfg, country, { tiles, manifest: { ...live, status: 'stale', error: err.message }, extra: await fetchLiveExtra(cfg, country, http) });
        status = { ...status, status: 'stale', source: 'live', lastUpdate: live.lastUpdate, stations: live.stats?.stations ?? null };
        log.warn(`ev ${country}: kept the last published files (${live.lastUpdate}).`);
      } catch (restoreErr) {
        annotate('warning', `ev ${country}: last publication could not be restored (${restoreErr.message}) — country left out of the charging layer`, log);
      }
    }
    if (status.status === 'missing') {
      // No live publication (first deployment, or a local run without
      // FUEL_LIVE_BASE_URL): keep files already on disk, flagged stale.
      const localDir = join(evPaths(cfg).evDir, country);
      const local = readJsonFile(join(localDir, 'index.json'));
      if (local?.tiles) {
        writeJsonAtomic(join(localDir, 'index.json'), { ...local, status: 'stale', error: err.message });
        status = { ...status, status: 'stale', source: 'local', lastUpdate: local.lastUpdate ?? null, stations: local.stats?.stations ?? null };
      } else {
        rmSync(localDir, { recursive: true, force: true });
      }
    }
  }
  writeStatus(cfg, `ev-${country}`, status);
  return status;
}

/**
 * Copy of the live charging layer (fuel workflows' fallback when the last
 * Pages artifact cannot be read): without data/ev a fuel deploy would erase
 * the layer. Per country, all or nothing; cache-busted (the Pages CDN keeps
 * files ~10 min). Never throws.
 * @returns {{ copied: string[], failed: string[] }}
 */
export async function mirrorLiveEv(cfg, { fetchImpl = fetch, log = console, sleep, now = Date.now() } = {}) {
  const out = { copied: [], failed: [] };
  if (!cfg.liveBaseUrl) return out;
  const bust = `?t=${now}`;
  const http = { fetchImpl, log, sleep, attempts: 3, baseDelayMs: 3000, timeoutMs: 60_000 };
  let meta;
  try {
    meta = await fetchJson(`${cfg.liveBaseUrl}ev/meta.json${bust}`, http);
  } catch (err) {
    annotate('warning', `ev mirror: live ev/meta.json unreadable (${err.message})`, log);
    return out;
  }
  for (const c of EV_COUNTRIES) {
    const manifest = meta?.countries?.[c];
    if (!manifest?.tiles || Object.keys(manifest.tiles).length === 0) continue;
    try {
      const keys = Object.keys(manifest.tiles);
      const lists = await mapLimit(keys, 8, async (k) => {
        const list = await fetchJson(`${cfg.liveBaseUrl}ev/${c}/${encodeURIComponent(k)}.json${bust}`, http);
        if (!Array.isArray(list)) throw new Error(`ev/${c}/${k}.json is not an array`);
        return list;
      });
      const tiles = Object.fromEntries(keys.map((k, i) => [k, lists[i]]));
      writeEvCountry(cfg, c, { tiles, manifest, extra: await fetchLiveExtra(cfg, c, http) });
      out.copied.push(c);
    } catch (err) {
      out.failed.push(c);
      annotate('warning', `ev mirror: ${c} not copied (${err.message})`, log);
    }
  }
  if (out.copied.length > 0) writeEvMeta(cfg);
  return out;
}

/**
 * data/ev/meta.json from the manifests on disk: the single file the app
 * reads before choosing tiles. Countries without files are listed as missing.
 */
export function writeEvMeta(cfg, { now = new Date() } = {}) {
  const { evDir } = evPaths(cfg);
  mkdirSync(evDir, { recursive: true });
  const countries = {};
  for (const c of EV_COUNTRIES) {
    const m = readJsonFile(join(evDir, c, 'index.json'));
    countries[c] = m && m.tiles
      ? m
      : { country: c, status: 'missing', lastUpdate: null, availabilityAt: null, source: EV_SOURCES[c], stats: { stations: 0 }, tiles: {} };
  }
  // Leftovers of an interrupted swap are never served.
  for (const f of existsSync(evDir) ? readdirSync(evDir) : []) if (f.startsWith('.old-')) rmSync(join(evDir, f), { recursive: true, force: true });
  const meta = { version: 1, generatedAt: now.toISOString(), countries };
  writeJsonAtomic(join(evDir, 'meta.json'), meta);
  return meta;
}
