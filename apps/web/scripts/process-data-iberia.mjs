#!/usr/bin/env node

/**
 * Spain and Portugal: same per-"department" JSON files as the French pipeline,
 * so the app serves all three countries through a single code path.
 *
 * Spain    — MITECO REST API, then the MITECO Geoportal XLS, then the REST API
 *            province by province, through a chain of sources
 *            (lib/spain-sources.mjs), grouped by province → departments/ES-{IDProvincia}.json
 * Portugal — DGEG API, one request per fuel, grouped by district → departments/PT-{slug}.json
 *
 * Each country is published independently through lib/publish.mjs: a failure
 * or a rejected feed keeps that country's last published files, the other
 * country is still updated. Exit code 0 for source failures (see status files);
 * 1 only for an unexpected crash, after both countries were attempted.
 */

import { pipelineConfig } from './lib/config.mjs';
import { fetchJson } from './lib/http.mjs';
import { PT_FUELS, buildPortugalGroups, ptFuelUrl } from './lib/iberia.mjs';
import { runCountriesIsolated, runCountry } from './lib/publish.mjs';
import { ES_DEADLINE_MS, fetchSpain, loadSpainReference } from './lib/spain-sources.mjs';
import { acceptedCountChanges } from './lib/validate.mjs';

const cfg = pipelineConfig();
// Per request; each country is also bounded as a whole by runCountry's
// deadline, so a source that hangs cannot eat the job timeout. Spain gets
// ES_DEADLINE_MS (17 min): it may walk a chain of five sources, each with its
// own budget (≤ 16 min in total, see lib/spain-sources.mjs).
const HTTP = { timeoutMs: 120_000, attempts: 3, baseDelayMs: 10_000 };
const PT_DEADLINE_MS = 10 * 60_000;
const PT_FEED = Object.freeze({ id: 'precoscombustiveis.dgeg.gov.pt', official: true });

async function produceSpain({ signal, previous }) {
  const result = await fetchSpain({
    signal,
    previousLastUpdate: previous.lastUpdate,
    acceptCountChange: acceptedCountChanges().has('ES'),
    // Only called if the Geoportal XLS is reached (it carries no station id).
    loadReference: ({ signal: sourceSignal }) => loadSpainReference(cfg, { signal: sourceSignal }),
  });
  console.log(`Spain (${result.feed.id}): ${JSON.stringify(result.stats)}`);
  return result;
}

async function producePortugal({ signal }) {
  console.log('Fetching Portuguese stations (DGEG)...');
  const perFuel = [];
  for (const { id, fuel } of PT_FUELS) {
    const payload = await fetchJson(ptFuelUrl(id), { ...HTTP, signal });
    console.log(`  ${fuel}: ${Array.isArray(payload?.resultado) ? payload.resultado.length : 'no'} rows.`);
    perFuel.push({ fuel, payload });
  }
  const result = buildPortugalGroups(perFuel);
  console.log(`Portugal: ${JSON.stringify(result.stats)}`);
  return { ...result, feed: PT_FEED };
}

async function main() {
  console.log('=== FuelRadar — Spain & Portugal Data Pipeline ===\n');
  const { crashes } = await runCountriesIsolated([
    { country: 'ES', run: () => runCountry('ES', produceSpain, { cfg, deadlineMs: ES_DEADLINE_MS }) },
    { country: 'PT', run: () => runCountry('PT', producePortugal, { cfg, deadlineMs: PT_DEADLINE_MS }) },
  ]);
  // A crash is a bug, not a source outage: exit 1 (the crashed country has no
  // status, so the deploy is refused), but only after the other country ran.
  if (crashes.length > 0) {
    console.error(`FATAL: ${crashes.map((c) => c.country).join(', ')} crashed (see above).`);
    process.exit(1);
  }
  console.log('\nDone!');
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
