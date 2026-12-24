/**
 * Per-country publication: validate, then swap files atomically; on any
 * failure keep the LAST PUBLISHED files of that country.
 *
 * "Last published" means the live site, not the checkout: the data files
 * tracked by git are a months-old snapshot (only brands-cache.json and
 * history-countries.json are committed back by CI). Publishing them as a
 * fallback would show stale prices as fresh. The checkout is used only when
 * the live site itself cannot be reached, and the status says so.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { countryOfKey, isOfficialKey } from './config.mjs';
import { fetchJson } from './http.mjs';
import { acceptCountChangeHint, acceptedCountChanges, validateCountry } from './validate.mjs';

export function readJsonFile(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Write via a temp file + rename so a reader never sees a half-written file. */
export function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, path);
}

function moveFile(from, to) {
  try {
    renameSync(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    copyFileSync(from, to); // FUEL_PIPELINE_DIR on another filesystem
    rmSync(from);
  }
}

export function computeBbox(deptStations) {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const s of deptStations) {
    if (s.lat < minLat) minLat = s.lat;
    if (s.lat > maxLat) maxLat = s.lat;
    if (s.lng < minLng) minLng = s.lng;
    if (s.lng > maxLng) maxLng = s.lng;
  }
  if (!Number.isFinite(minLat)) return null;
  const r = (n) => Math.round(n * 1000) / 1000;
  return [r(minLat), r(maxLat), r(minLng), r(maxLng)];
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Previous publication's meta.json: live site first, checkout second.
 * @returns {Promise<{ meta: object|null, source: 'live'|'local'|null }>}
 */
export async function fetchPreviousMeta(cfg, { fetchImpl = fetch, log = console, sleep } = {}) {
  if (cfg.liveBaseUrl) {
    try {
      const meta = await fetchJson(`${cfg.liveBaseUrl}meta.json`, { fetchImpl, log, sleep, attempts: 2, baseDelayMs: 3000, timeoutMs: 30_000 });
      if (meta && typeof meta === 'object') return { meta, source: 'live' };
    } catch (err) {
      log.warn(`  previous meta.json unavailable from the live site (${err.message}) — using the checkout copy`);
    }
  }
  const local = readJsonFile(join(cfg.dataDir, 'meta.json'));
  return local ? { meta: local, source: 'local' } : { meta: null, source: null };
}

/** { stations, lastUpdate, feed } of a country in a previous meta.json (older metas only have lastUpdate). */
export function previousCountryInfo(meta, country) {
  const c = meta?.countries?.[country];
  return {
    stations: Number.isFinite(c?.stations) ? c.stations : null,
    lastUpdate: c?.lastUpdate ?? meta?.lastUpdate ?? null,
    feed: c?.feed && typeof c.feed.id === 'string' ? { id: c.feed.id, official: c.feed.official === true } : null,
  };
}

function countLocalStations(cfg, country) {
  if (!existsSync(cfg.deptDir)) return 0;
  let n = 0;
  for (const f of readdirSync(cfg.deptDir)) {
    if (!f.endsWith('.json') || countryOfKey(f) !== country) continue;
    const list = readJsonFile(join(cfg.deptDir, f), []);
    if (Array.isArray(list)) n += list.length;
  }
  return n;
}

/**
 * Atomically replace a country's department files and its dept-bbox entries.
 * Files are staged first; the live directory is only touched once every file
 * is written, and other countries' files and bbox keys are never modified.
 * @param {Record<string, object[]>} groups
 * @param {Record<string, number[]>} [bboxOverride] bbox entries to use instead of recomputing
 */
export function swapCountryFiles(cfg, country, groups, bboxOverride) {
  const staging = join(cfg.stagingDir, country);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  mkdirSync(cfg.deptDir, { recursive: true });
  try {
    const bboxes = {};
    for (const [dept, list] of Object.entries(groups)) {
      if (countryOfKey(dept) !== country) throw new Error(`key ${dept} does not belong to ${country}`);
      writeFileSync(join(staging, `${dept}.json`), JSON.stringify(list));
      const bb = bboxOverride ? bboxOverride[dept] : computeBbox(list);
      if (bb) bboxes[dept] = bb;
    }

    const fresh = new Set(Object.keys(groups).map((d) => `${d}.json`));
    for (const file of readdirSync(cfg.deptDir)) {
      if (file.endsWith('.json') && countryOfKey(file) === country && !fresh.has(file)) rmSync(join(cfg.deptDir, file));
    }
    for (const file of fresh) moveFile(join(staging, file), join(cfg.deptDir, file));

    const bboxPath = join(cfg.dataDir, 'dept-bbox.json');
    const existing = readJsonFile(bboxPath, {}) ?? {};
    for (const key of Object.keys(existing)) if (countryOfKey(key) === country) delete existing[key];
    writeJsonAtomic(bboxPath, { ...existing, ...bboxes });
  } finally {
    rmSync(staging, { recursive: true, force: true });
    try { rmdirSync(cfg.stagingDir); } catch { /* other countries still staging, or already gone */ }
  }
}

async function fetchLiveBbox(cfg, http) {
  if (!cfg.liveBaseUrl) throw new Error('live site disabled (FUEL_LIVE_BASE_URL empty)');
  const bbox = await fetchJson(`${cfg.liveBaseUrl}dept-bbox.json`, http);
  if (!bbox || typeof bbox !== 'object' || Array.isArray(bbox)) throw new Error('live dept-bbox.json is not an object');
  return bbox;
}

/**
 * Department/province keys of `country` in the last publication (the live
 * dept-bbox.json: one small request). Empty when the country was never
 * published. Throws when the live site is disabled or unreachable — the
 * caller then cannot tell which keys a new feed lost.
 * @returns {Promise<string[]>}
 */
export async function fetchLiveKeys(cfg, country, { fetchImpl = fetch, log = console, sleep } = {}) {
  const bbox = await fetchLiveBbox(cfg, { fetchImpl, log, sleep, attempts: 2, baseDelayMs: 3000, timeoutMs: 30_000 });
  return Object.keys(bbox).filter((k) => countryOfKey(k) === country);
}

/**
 * Fetch every department file of `country` from the live site, all or nothing.
 * `signal` (optional) bounds the whole fetch (a caller's deadline).
 * @returns {Promise<{ groups: Record<string, object[]>, bbox: Record<string, number[]> }>}
 */
export async function fetchLiveCountry(cfg, country, { fetchImpl = fetch, log = console, sleep, signal } = {}) {
  const http = { fetchImpl, log, sleep, signal, attempts: 3, baseDelayMs: 3000, timeoutMs: 60_000 };
  const liveBbox = await fetchLiveBbox(cfg, http);
  const keys = Object.keys(liveBbox).filter((k) => countryOfKey(k) === country);
  if (keys.length === 0) throw new Error(`live dept-bbox.json lists no ${country} department`);
  const lists = await mapLimit(keys, 8, async (key) => {
    const list = await fetchJson(`${cfg.liveBaseUrl}departments/${encodeURIComponent(key)}.json`, http);
    if (!Array.isArray(list)) throw new Error(`live departments/${key}.json is not an array`);
    return list;
  });
  const groups = {};
  const bbox = {};
  keys.forEach((k, i) => { groups[k] = lists[i]; bbox[k] = liveBbox[k]; });
  return { groups, bbox };
}

/**
 * What became of the stations filed under an unofficial key (a mistyped
 * source field, validateCountry): the keys published now, and those gone
 * since the last publication, whose live file is read to follow each station.
 * Information only: it never throws, a file that cannot be read gives
 * `unknown`.
 * @param {string[]|null} previousKeys keys of the last publication
 * @returns {Promise<{ present: { key: string, stations: number }[], gone: ({ key: string, unknown: true } | { key: string, stations: number, moved: Record<string, number>, missing: number[] })[] } | null>}
 *   null when every key is official.
 */
export async function followUnofficialKeys(cfg, groups, previousKeys, { fetchImpl = fetch, log = console, sleep, deadlineMs = 60_000 } = {}) {
  const present = Object.keys(groups).filter((k) => !isOfficialKey(k) && groups[k].length > 0).sort().map((key) => ({ key, stations: groups[key].length }));
  const goneKeys = (previousKeys ?? []).filter((k) => !isOfficialKey(k) && !groups[k]?.length).sort();
  if (present.length === 0 && goneKeys.length === 0) return null;
  const keyOf = new Map(goneKeys.length > 0 ? Object.entries(groups).flatMap(([key, list]) => list.map((s) => [s.id, key])) : []);
  // One deadline for all of them: a report must not delay the publication.
  const http = { fetchImpl, log, sleep, attempts: 2, baseDelayMs: 1000, timeoutMs: 15_000, signal: AbortSignal.timeout(deadlineMs) };
  const gone = await mapLimit(goneKeys, 4, async (key) => {
    try {
      const list = await fetchJson(`${cfg.liveBaseUrl}departments/${encodeURIComponent(key)}.json`, http);
      const moved = {};
      const missing = [];
      for (const { id } of list) {
        const now = keyOf.get(id);
        if (now) moved[now] = (moved[now] ?? 0) + 1;
        else missing.push(id);
      }
      return { key, stations: list.length, moved, missing };
    } catch (err) {
      log.warn(`  departments/${key}.json could not be read back (${err.message}) — what became of its stations is unknown`);
      return { key, unknown: true };
    }
  });
  return { present, gone };
}

export function writeStatus(cfg, name, status) {
  mkdirSync(cfg.statusDir, { recursive: true });
  writeJsonAtomic(join(cfg.statusDir, `${name}.json`), { ...status, writtenAt: new Date().toISOString() });
}

/**
 * Status files of the current run. Older ones (a previous local run) are
 * ignored so they cannot vouch for data this run did not produce.
 */
export function readStatuses(cfg, { now = new Date(), maxAgeMs = 6 * 3600_000 } = {}) {
  const out = {};
  if (!existsSync(cfg.statusDir)) return out;
  for (const f of readdirSync(cfg.statusDir)) {
    if (!f.endsWith('.json')) continue;
    const st = readJsonFile(join(cfg.statusDir, f));
    const written = Date.parse(st?.writtenAt ?? '');
    if (st && Number.isFinite(written) && now.getTime() - written <= maxAgeMs) out[f.slice(0, -5)] = st;
  }
  return out;
}

/**
 * GitHub Actions annotation (plain log line elsewhere). Messages may carry
 * remote text (HTTP errors, feed dates): %, CR and LF are escaped like
 * @actions/core does, so a payload cannot inject a workflow command.
 */
export function annotate(level, message, log = console) {
  const safe = String(message).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const line = process.env.GITHUB_ACTIONS ? `::${level}::${safe}` : `[${level}] ${message}`;
  (level === 'error' ? log.error ?? log.warn : log.warn).call(log, line);
}

/**
 * Run each country job in turn, each in its own try: an UNEXPECTED exception
 * (a bug — runCountry never throws for a source failure) in one country no
 * longer prevents the next one from running. The crashes are returned so the
 * caller still exits 1: a crashed country has no status, and runBlockers then
 * refuses to deploy files nothing vouches for.
 * @param {{ country: string, run: () => Promise<object> }[]} jobs
 * @returns {Promise<{ results: Record<string, object>, crashes: { country: string, error: Error }[] }>}
 */
export async function runCountriesIsolated(jobs, { log = console } = {}) {
  const results = {};
  const crashes = [];
  for (const { country, run } of jobs) {
    try {
      results[country] = await run();
    } catch (error) {
      crashes.push({ country, error });
      annotate('error', `${country}: unexpected crash — ${error?.stack ?? error}`, log);
    }
  }
  return { results, crashes };
}

/**
 * Produce → validate → publish one country; on failure, restore its last
 * published files. Never throws for a source failure: the status file records
 * it and finalize-meta.mjs --check-sources reports it after the deploy (a
 * warning, red only once the published data is older than 48 h).
 *
 * @param {'FR'|'ES'|'PT'} country
 * @param {(ctx: { signal: AbortSignal, previous: ReturnType<typeof previousCountryInfo> }) => Promise<{ groups: Record<string, object[]>, stats?: { rejectedPrices?: number }, feed?: { id: string, official: boolean } }>} produce
 *   `feed` names the upstream source actually used; it is recorded only when
 *   the country is published (a stale country keeps the previous meta's feed).
 *   `snapshotAt` (ISO), when given, dates the publication instead of `now`.
 *   must pass `signal` to its requests: it aborts at `deadlineMs`, so a source
 *   that accepts connections but never answers cannot eat the job's timeout
 *   (and with it the deployment of the other countries).
 */
export async function runCountry(country, produce, { cfg, fetchImpl = fetch, log = console, now = new Date(), sleep, deadlineMs = 12 * 60_000 } = {}) {
  const { meta: previousMeta } = await fetchPreviousMeta(cfg, { fetchImpl, log, sleep });
  const previous = previousCountryInfo(previousMeta, country);
  let previousKeys = null;
  try {
    previousKeys = await fetchLiveKeys(cfg, country, { fetchImpl, log, sleep });
  } catch (err) {
    annotate('warning', `${country}: published departments unknown (${err.message}) — missing-department check skipped (floor and ratio still apply)`, log);
  }

  let status;
  const deadline = AbortSignal.timeout(deadlineMs);
  try {
    // A produce() that completed is valid even if the deadline fired during
    // an optional step it absorbed (e.g. Overpass → cached brands).
    const { groups, stats = {}, feed = null, snapshotAt } = await produce({ signal: deadline, previous });
    const acceptCountChange = acceptedCountChanges().has(country);
    if (acceptCountChange) annotate('warning', `${country}: station-count ratio and missing-department checks skipped (FUEL_ACCEPT_COUNT_CHANGE)`, log);
    const verdict = validateCountry(country, groups, { previousStations: previous.stations, previousKeys, rejectedPrices: stats.rejectedPrices ?? 0, acceptCountChange });
    if (!verdict.ok) {
      const hint = verdict.acceptable ? ` — ${acceptCountChangeHint(country)}` : '';
      throw new Error(`rejected by publication guards: ${verdict.reasons.join('; ')}${hint}`);
    }
    const unofficialKeys = await followUnofficialKeys(cfg, groups, previousKeys, { fetchImpl, log, sleep });
    swapCountryFiles(cfg, country, groups);
    // A source that states when its snapshot was taken (daily file) is dated
    // by that instant, never later than now.
    const snapshot = Date.parse(snapshotAt ?? '');
    const lastUpdate = Number.isFinite(snapshot) && snapshot < now.getTime() ? new Date(snapshot).toISOString() : now.toISOString();
    status = { country, status: 'ok', lastUpdate, stations: verdict.summary.stations, departments: verdict.summary.departments, stats, feed, ...(unofficialKeys && { unofficialKeys }) };
    log.log(`${country}: published ${verdict.summary.stations} stations in ${verdict.summary.departments} departments.`);
  } catch (cause) {
    const err = deadline.aborted ? new Error(`source deadline of ${Math.round(deadlineMs / 1000)} s exceeded (${cause.message})`) : cause;
    annotate('error', `${country} prices not updated — ${err.message}`, log);
    let source = 'checkout';
    let stations = null;
    // The checkout files are only as fresh as the checkout's own meta.json.
    let lastUpdate = previousCountryInfo(readJsonFile(join(cfg.dataDir, 'meta.json')), country).lastUpdate ?? previous.lastUpdate;
    try {
      const live = await fetchLiveCountry(cfg, country, { fetchImpl, log, sleep });
      swapCountryFiles(cfg, country, live.groups, live.bbox);
      source = 'live';
      lastUpdate = previous.lastUpdate;
      stations = Object.values(live.groups).reduce((n, l) => n + l.length, 0);
      log.warn(`${country}: kept the last published files (${stations} stations from the live site).`);
    } catch (restoreErr) {
      stations = countLocalStations(cfg, country);
      annotate('warning', `${country}: live site unavailable (${restoreErr.message}) — keeping the checkout files (${stations} stations), which may be old`, log);
    }
    status = { country, status: 'stale', source, lastUpdate, stations, error: err.message };
  }
  writeStatus(cfg, country, status);
  return status;
}
