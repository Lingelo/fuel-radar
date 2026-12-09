/**
 * Spain: ordered chain of price sources, the first acceptable one wins.
 *
 *   1. energia.serviciosmin.gob.es      official MITECO REST API (current host)
 *   2. sedeaplicaciones.minetur.gob.es  same API, historical host (503 since 01/12/2026)
 *   3. preciosgasolina.es CSV           third party, CC BY 4.0 — OFF unless FUEL_ES_THIRD_PARTY=1
 *
 * The Geoportal XLS download is not in the chain: unreachable for verification
 * on 09/12/2026 and a real .xls would need a parser dependency (SPEC H6).
 *
 * A source is rejected — and the next one tried — on any HTTP/network error,
 * its own time budget, an unparsable or empty payload, fewer stations than the
 * country floor, or a snapshot older than the source's maxAgeMs: a mirror stuck
 * on an old snapshot must not be published with today's lastUpdate.
 */

import { fetchJson, fetchText } from './http.mjs';
import { ES_LEGACY_URL, ES_THIRD_PARTY_CSV_URL, ES_URL, buildSpainGroups, spainSnapshotTime, thirdPartyCsvToMinetur } from './iberia.mjs';
import { annotate } from './publish.mjs';
import { MIN_STATIONS } from './validate.mjs';

/**
 * Max snapshot age, per source: the MITECO API refreshes every 30 min (6 h
 * leaves room for an incident without publishing a stuck mirror as fresh);
 * the third-party CSV is rebuilt about once a day.
 */
export const OFFICIAL_MAX_AGE_MS = 6 * 3600_000;
export const THIRD_PARTY_MAX_AGE_MS = 36 * 3600_000;

/**
 * Budgets fit inside the ES deadline of process-data-iberia.mjs (12 min):
 * 5 + 4 + 2 = 11 min even if every source hangs until its budget.
 */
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
    budgetMs: 4 * 60_000,
    http: { timeoutMs: 90_000, attempts: 3, baseDelayMs: 10_000 },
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

async function loadPayload(source, http) {
  if (source.format === 'third-party-csv') {
    return thirdPartyCsvToMinetur(await fetchText(source.url, { ...http, headers: { Accept: 'text/csv' } }));
  }
  return fetchJson(source.url, http);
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
 * @returns {Promise<{ groups: Record<string, object[]>, stats: object, feed: { id: string, official: boolean }, snapshotAt: string }>}
 *   `snapshotAt` = the payload's own instant, used as the country's lastUpdate.
 * @throws {Error} listing every source and why it was not used
 */
export async function fetchSpain({ sources = spainSources(), signal, fetchImpl, sleep, log = console, now = new Date(), minStations, maxAgeMs, previousLastUpdate } = {}) {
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
      const payload = await loadPayload(source, { ...source.http, signal: sourceSignal, fetchImpl, sleep, log });
      const result = buildSpainGroups(payload, { now });
      const snapshot = checkSpainResult(payload, result.groups, {
        now, minStations, maxAgeMs: maxAgeMs ?? source.maxAgeMs, notBefore: source.official ? undefined : published,
      });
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
