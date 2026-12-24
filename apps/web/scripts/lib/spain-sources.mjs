/**
 * Spain: ordered chain of price sources, the first acceptable one wins.
 *
 *   1. energia.serviciosmin.gob.es      official MITECO REST API (current host)
 *   2. sedeaplicaciones.minetur.gob.es  same API, historical host (503 since 01/12/2026)
 *   3. geoportalgasolineras.es XLS      official MITECO hourly Excel file; no station
 *                                       id, so ids come from the last publication
 *                                       (lib/geoportal-xls.mjs)
 *   4. energia.serviciosmin.gob.es      same API queried province by province
 *      (FiltroProvincia)                 (52 small answers instead of one large), all or nothing
 *   5. preciosgasolina.es CSV           third party, CC BY 4.0 — OFF unless FUEL_ES_THIRD_PARTY=1
 *
 * A source is rejected — and the next one tried — on any HTTP/network error,
 * its own time budget, an unparsable or empty payload, fewer stations than the
 * country floor, or a snapshot older than the source's maxAgeMs: a mirror stuck
 * on an old snapshot must not be published with today's lastUpdate. The XLS
 * is also rejected when it lacks too many of the stations already published
 * (checkIdCoverage); the stations it adds are left out, for want of an id.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { countryOfKey } from './config.mjs';
import { ES_PROVINCE_CODES, GEOPORTAL_XLS_URL, checkIdCoverage, geoportalRowsToMinetur, keepMissingStations, parseGeoportalXls } from './geoportal-xls.mjs';
import { fetchBuffer, fetchJson, fetchText } from './http.mjs';
import { ES_LEGACY_URL, ES_THIRD_PARTY_CSV_URL, ES_URL, buildSpainGroups, spainSnapshotTime, thirdPartyCsvToMinetur } from './iberia.mjs';
import { annotate, fetchLiveCountry, mapLimit, readJsonFile } from './publish.mjs';
import { MIN_STATIONS } from './validate.mjs';

/**
 * Max snapshot age, per source: the MITECO API refreshes every 30 min (6 h
 * leaves room for an incident without publishing a stuck mirror as fresh);
 * the third-party CSV is rebuilt about once a day.
 */
export const OFFICIAL_MAX_AGE_MS = 6 * 3600_000;
export const THIRD_PARTY_MAX_AGE_MS = 36 * 3600_000;

/**
 * Deadline of the whole Spanish chain (runCountry in process-data-iberia.mjs).
 * The source budgets below fit inside it: 5 + 3 + 3 + 3 + 2 = 16 min even if
 * every source hangs until its budget.
 */
export const ES_DEADLINE_MS = 17 * 60_000;

export const ES_SOURCES = Object.freeze([
  {
    id: 'energia.serviciosmin.gob.es',
    official: true,
    format: 'minetur-json',
    url: ES_URL,
    maxAgeMs: OFFICIAL_MAX_AGE_MS,
    budgetMs: 5 * 60_000,
    http: { timeoutMs: 120_000, attempts: 2, baseDelayMs: 10_000 },
  },
  {
    id: 'sedeaplicaciones.minetur.gob.es',
    official: true,
    format: 'minetur-json',
    url: ES_LEGACY_URL,
    maxAgeMs: OFFICIAL_MAX_AGE_MS,
    budgetMs: 3 * 60_000,
    http: { timeoutMs: 60_000, attempts: 3, baseDelayMs: 10_000 },
  },
  {
    // Regenerated every hour ("Fecha:" in cell B1): same 6 h bound as the API.
    // 7.9 MB on 09/12/2026; budget includes loading the id reference.
    id: 'geoportalgasolineras.es',
    official: true,
    format: 'geoportal-xls',
    url: GEOPORTAL_XLS_URL,
    maxAgeMs: OFFICIAL_MAX_AGE_MS,
    budgetMs: 3 * 60_000,
    http: { timeoutMs: 90_000, attempts: 2, baseDelayMs: 10_000 },
  },
  {
    // Same API, one small request per province (EstacionesTerrestres/
    // FiltroProvincia/{IDProvincia}, listed on the service's public help page).
    // SAME HOST as source 1: only helps when the full (large) answer is what
    // times out, not when the host is down. All 52 provinces or nothing.
    id: 'energia.serviciosmin.gob.es (FiltroProvincia)',
    official: true,
    format: 'minetur-provinces',
    url: `${ES_URL}FiltroProvincia/`,
    maxAgeMs: OFFICIAL_MAX_AGE_MS,
    budgetMs: 3 * 60_000,
    http: { timeoutMs: 30_000, attempts: 2, baseDelayMs: 5_000 },
  },
  {
    id: 'preciosgasolina.es',
    official: false,
    format: 'third-party-csv',
    url: ES_THIRD_PARTY_CSV_URL,
    maxAgeMs: THIRD_PARTY_MAX_AGE_MS,
    budgetMs: 2 * 60_000,
    http: { timeoutMs: 60_000, attempts: 2, baseDelayMs: 5_000 },
    optInEnv: 'FUEL_ES_THIRD_PARTY',
  },
]);

/** ES_SOURCES with `disabled` set on opt-in sources whose variable is not "1"/"true". */
export function spainSources(env = process.env, sources = ES_SOURCES) {
  return sources.map((s) => {
    if (!s.optInEnv) return s;
    const on = /^(1|true)$/i.test(String(env[s.optInEnv] ?? '').trim());
    return on ? s : { ...s, disabled: true };
  });
}

/**
 * Station-id reference for the XLS source: the last published ES stations
 * (live site), else the checkout's ES files (older, still official ids).
 * `provinces` (live only): station id → key of its published file.
 * @returns {Promise<{ stations: object[], origin: 'live'|'checkout', provinces?: Map<number, string> }>}
 */
export async function loadSpainReference(cfg, { signal, fetchImpl, log = console, sleep } = {}) {
  try {
    const live = await fetchLiveCountry(cfg, 'ES', { signal, fetchImpl, log, sleep });
    const stations = Object.values(live.groups).flat();
    const provinces = new Map(Object.entries(live.groups).flatMap(([key, list]) => list.map((s) => [s?.id, key])));
    if (stations.length > 0) return { stations, origin: 'live', provinces };
    throw new Error('no ES station on the live site');
  } catch (err) {
    if (signal?.aborted) throw err;
    const stations = existsSync(cfg.deptDir)
      ? readdirSync(cfg.deptDir).filter((f) => f.endsWith('.json') && countryOfKey(f) === 'ES').flatMap((f) => readJsonFile(join(cfg.deptDir, f), []) ?? [])
      : [];
    if (stations.length === 0) throw new Error(`no station-id reference (live site: ${err.message}; no ES file in the checkout)`, { cause: err });
    annotate('warning', `ES: station ids taken from the checkout files (live site: ${err.message}) — new stations since then are left out`, log);
    return { stations, origin: 'checkout' };
  }
}

/** Requests in flight for the per-province source. */
export const PROVINCE_CONCURRENCY = 6;

/**
 * The MITECO API province by province (`${baseUrl}${code}` for the 52 codes),
 * merged into ONE MINETUR-shaped payload — all or nothing:
 *  - any province failing (HTTP/network error, invalid JSON, empty list, no
 *    readable Fecha) rejects the whole source, naming that province; no new
 *    province is requested after the first failure;
 *  - rows are de-duplicated by IDEESS (a station is never listed twice);
 *  - the payload's Fecha is the OLDEST of the answers: the country is never
 *    announced fresher than its most lagging province.
 * @returns {Promise<{ Fecha: string, ListaEESSPrecio: object[] }>}
 */
export async function fetchSpainProvinces(baseUrl, http, { codes = ES_PROVINCE_CODES, concurrency = PROVINCE_CONCURRENCY } = {}) {
  const stop = new AbortController();
  const signal = http.signal ? AbortSignal.any([http.signal, stop.signal]) : stop.signal;
  let failure = null;
  const answers = await mapLimit(codes, concurrency, async (code) => {
    if (failure) return null;
    try {
      const payload = await fetchJson(`${baseUrl}${code}`, { ...http, signal });
      const list = payload?.ListaEESSPrecio;
      if (!Array.isArray(list) || list.length === 0) throw new Error('empty or missing ListaEESSPrecio');
      const snapshot = spainSnapshotTime(payload);
      if (!Number.isFinite(snapshot)) throw new Error('no snapshot date (Fecha)');
      return { code, list, snapshot, fecha: payload.Fecha };
    } catch (err) {
      if (!failure) {
        const detail = err.cause?.code ? `${err.message} (${err.cause.code})` : err.message;
        failure = new Error(`province ${code}: ${detail}`, { cause: err });
        stop.abort(failure); // the other in-flight provinces stop too
      }
      return null;
    }
  });
  if (failure) throw failure;

  const oldest = answers.reduce((a, b) => (b.snapshot < a.snapshot ? b : a));
  const seen = new Set();
  const rows = [];
  for (const { code, list } of answers) {
    for (const row of list) {
      const id = String(row?.IDEESS ?? '').trim();
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      // The answer is for one province: fill IDProvincia if a row omits it.
      rows.push(row?.IDProvincia ? row : { ...row, IDProvincia: code });
    }
  }
  return { Fecha: oldest.fecha, ListaEESSPrecio: rows };
}

async function loadPayload(source, http, { loadReference, log }) {
  if (source.format === 'minetur-provinces') {
    const payload = await fetchSpainProvinces(source.url, http);
    log.log(`  ${source.id}: ${payload.ListaEESSPrecio.length} rows from ${ES_PROVINCE_CODES.length} provinces, oldest Fecha ${payload.Fecha}`);
    return { payload };
  }
  if (source.format === 'third-party-csv') {
    return { payload: thirdPartyCsvToMinetur(await fetchText(source.url, { ...http, headers: { Accept: 'text/csv' } })) };
  }
  if (source.format === 'geoportal-xls') {
    const buffer = await fetchBuffer(source.url, { ...http, headers: { Accept: 'application/vnd.ms-excel, */*' } });
    // Downloaded and parsed first: a 503 or a bad file costs no reference fetch.
    const parsed = await parseGeoportalXls(buffer);
    if (!loadReference) throw new Error('no station-id reference loader');
    const reference = await loadReference({ signal: http.signal });
    const { payload, xlsStats } = geoportalRowsToMinetur(parsed, reference.stations);
    log.log(`  ${source.id}: ${buffer.length} bytes, Fecha ${payload.Fecha ?? 'absent'}, ids from the ${reference.origin} publication ${JSON.stringify(xlsStats)}`);
    return { payload, reference, extraStats: { xls: { ...xlsStats, reference: reference.origin } } };
  }
  return { payload: await fetchJson(source.url, http) };
}

/** Clock skew tolerated between the source's Fecha and the runner. */
export const MAX_FUTURE_SKEW_MS = 15 * 60_000;

/**
 * Throws when an otherwise well-formed result must not be published.
 * `notBefore` (epoch ms): the published data's date — a source older than
 * what is already online would move the country backwards.
 * @returns {number} the snapshot instant (epoch ms)
 */
export function checkSpainResult(payload, groups, { now = new Date(), minStations = MIN_STATIONS.ES, maxAgeMs = OFFICIAL_MAX_AGE_MS, notBefore } = {}) {
  const snapshot = spainSnapshotTime(payload);
  if (!Number.isFinite(snapshot)) throw new Error('no snapshot date (Fecha) in the payload');
  const age = now.getTime() - snapshot;
  if (age > maxAgeMs) throw new Error(`snapshot ${payload.Fecha} is ${Math.round(age / 3600_000)} h old (max ${maxAgeMs / 3600_000} h)`);
  if (-age > MAX_FUTURE_SKEW_MS) throw new Error(`snapshot ${payload.Fecha} is in the future`);
  if (Number.isFinite(notBefore) && snapshot < notBefore) {
    throw new Error(`snapshot ${payload.Fecha} is older than the published data (${new Date(notBefore).toISOString()})`);
  }
  const stations = Object.values(groups).reduce((n, l) => n + l.length, 0);
  if (stations < minStations) throw new Error(`${stations} stations, below the floor of ${minStations}`);
  return snapshot;
}

/**
 * Try each source in order. `signal` is the country deadline: once aborted,
 * no further source is tried.
 * `previousLastUpdate` (ISO, the published ES date): a NON-official source
 * older than it is refused — a day-old CSV must not replace fresher official
 * prices kept online. Official sources are bounded by their max age only.
 * `minStations` / `maxAgeMs` override the floor and every source's max age (tests).
 * `loadReference({ signal })` → `{ stations, origin, provinces }`: published ES
 * stations giving the XLS rows their ids (see loadSpainReference); without it
 * the XLS source is refused. Those the workbook lacks are kept for a few days
 * with the instant of their last reading (keepMissingStations).
 * `acceptCountChange` (manual run, accept_count_change=ES): a real fall of the
 * workbook is accepted down to MIN_COVERAGE_ACCEPTED and those stations retired.
 * @returns {Promise<{ groups: Record<string, object[]>, stats: object, feed: { id: string, official: boolean }, snapshotAt: string }>}
 *   `snapshotAt` = the payload's own instant, used as the country's lastUpdate.
 * @throws {Error} listing every source and why it was not used
 */
export async function fetchSpain({ sources = spainSources(), signal, fetchImpl, sleep, log = console, now = new Date(), minStations, maxAgeMs, previousLastUpdate, loadReference, acceptCountChange = false } = {}) {
  const published = Date.parse(previousLastUpdate ?? '');
  const failures = [];
  for (const source of sources) {
    if (source.disabled) {
      failures.push(`${source.id}: disabled (set ${source.optInEnv}=1 to allow this non-official source)`);
      continue;
    }
    if (signal?.aborted) {
      failures.push(`${source.id}: not tried (country deadline reached)`);
      continue;
    }
    const budget = AbortSignal.timeout(source.budgetMs);
    const sourceSignal = signal ? AbortSignal.any([signal, budget]) : budget;
    log.log(`Fetching Spanish stations from ${source.id}${source.official ? '' : ' (NON-OFFICIAL)'}...`);
    try {
      const { payload, extraStats, reference } = await loadPayload(source, { ...source.http, signal: sourceSignal, fetchImpl, sleep, log }, { loadReference, log });
      const built = buildSpainGroups(payload, { now });
      const result = extraStats ? { ...built, stats: { ...built.stats, ...extraStats } } : built;
      // Before the floor: with a wrong reference nothing gets an id, and « 0
      // stations » would hide the cause.
      if (source.format === 'geoportal-xls') checkIdCoverage(result.stats.xls.ids, { acceptCountChange, origin: reference.origin });
      const snapshot = checkSpainResult(payload, result.groups, {
        now, minStations, maxAgeMs: maxAgeMs ?? source.maxAgeMs, notBefore: source.official ? undefined : published,
      });
      if (source.format === 'geoportal-xls') {
        // Last, once every check has passed on the fresh stations alone: old
        // ones must not vouch for a partial workbook. Live reference only: the
        // checkout's prices are months old. None after an accepted fall: kept in
        // the publication, they would have the next run refused again.
        const missing = keepMissingStations(reference, {
          rows: payload.ListaEESSPrecio, groups: result.groups, snapshot, previousLastUpdate, keep: reference.origin === 'live' && !acceptCountChange,
        });
        for (const [key, list] of Object.entries(missing.groups)) result.groups[key] = [...result.groups[key], ...list];
        Object.assign(result.stats.xls, { kept: missing.kept, keptOldest: missing.keptOldest, retired: missing.retired });
      }
      if (!source.official) {
        annotate('warning', `ES: prices taken from the NON-OFFICIAL source ${source.id} (official sources: ${failures.join(' ; ') || 'none tried'})`, log);
      }
      return { ...result, feed: { id: source.id, official: source.official }, snapshotAt: new Date(snapshot).toISOString() };
    } catch (err) {
      // "fetch failed" alone does not say whether DNS, TCP or TLS failed.
      const detail = err.cause?.code ? `${err.message} (${err.cause.code})` : err.message;
      const reason = budget.aborted && !signal?.aborted
        ? `time budget of ${Math.round(source.budgetMs / 1000)} s exceeded (${detail})`
        : detail;
      failures.push(`${source.id}: ${reason}`);
      log.warn(`  ES source ${source.id} not used: ${reason}`);
    }
  }
  throw new Error(`no usable Spanish source — ${failures.join(' ; ')}`);
}
