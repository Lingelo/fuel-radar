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
 * country floor, or a snapshot older than MAX_SNAPSHOT_AGE_MS: a mirror stuck
 * on an old snapshot must not be published with today's lastUpdate.
 */

import { fetchJson, fetchText } from './http.mjs';
import { ES_LEGACY_URL, ES_THIRD_PARTY_CSV_URL, ES_URL, buildSpainGroups, spainSnapshotTime, thirdPartyCsvToMinetur } from './iberia.mjs';
import { annotate } from './publish.mjs';
import { MIN_STATIONS } from './validate.mjs';

/** The API refreshes every 30 min, the third-party CSV about once a day. */
export const MAX_SNAPSHOT_AGE_MS = 36 * 3600_000;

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
    budgetMs: 5 * 60_000,
    http: { timeoutMs: 120_000, attempts: 2, baseDelayMs: 10_000 },
  },
  {
    id: 'sedeaplicaciones.minetur.gob.es',
    official: true,
    format: 'minetur-json',
    url: ES_LEGACY_URL,
    budgetMs: 4 * 60_000,
    http: { timeoutMs: 90_000, attempts: 3, baseDelayMs: 10_000 },
  },
  {
    id: 'preciosgasolina.es',
    official: false,
    format: 'third-party-csv',
    url: ES_THIRD_PARTY_CSV_URL,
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

/** Throws when an otherwise well-formed result must not be published. */
export function checkSpainResult(payload, groups, { now = new Date(), minStations = MIN_STATIONS.ES, maxAgeMs = MAX_SNAPSHOT_AGE_MS } = {}) {
  const snapshot = spainSnapshotTime(payload);
  if (!Number.isFinite(snapshot)) throw new Error('no snapshot date (Fecha) in the payload');
  const age = now.getTime() - snapshot;
  if (age > maxAgeMs) throw new Error(`snapshot ${payload.Fecha} is ${Math.round(age / 3600_000)} h old (max ${maxAgeMs / 3600_000} h)`);
  const stations = Object.values(groups).reduce((n, l) => n + l.length, 0);
  if (stations < minStations) throw new Error(`${stations} stations, below the floor of ${minStations}`);
}

/**
 * Try each source in order. `signal` is the country deadline: once aborted,
 * no further source is tried.
 * @returns {Promise<{ groups: Record<string, object[]>, stats: object, feed: { id: string, official: boolean } }>}
 * @throws {Error} listing every source and why it was not used
 */
export async function fetchSpain({ sources = spainSources(), signal, fetchImpl, sleep, log = console, now = new Date(), minStations, maxAgeMs } = {}) {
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
      checkSpainResult(payload, result.groups, { now, minStations, maxAgeMs });
      if (!source.official) {
        annotate('warning', `ES: prices taken from the NON-OFFICIAL source ${source.id} (official sources: ${failures.join(' ; ') || 'none tried'})`, log);
      }
      return { ...result, feed: { id: source.id, official: source.official } };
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
