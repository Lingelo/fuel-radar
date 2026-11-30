#!/usr/bin/env node

/**
 * Spain and Portugal: same per-"department" JSON files as the French pipeline,
 * so the app serves all three countries through a single code path.
 *
 * Spain    — MINETUR REST API, grouped by province → departments/ES-{IDProvincia}.json
 * Portugal — DGEG API, one request per fuel, grouped by district → departments/PT-{slug}.json
 *
 * Each country is published independently through lib/publish.mjs: a failure
 * or a rejected feed keeps that country's last published files, the other
 * country is still updated. Exit code 0 for source failures (see status files).
 */

import { pipelineConfig } from './lib/config.mjs';
import { fetchJson } from './lib/http.mjs';
import { ES_URL, PT_FUELS, buildPortugalGroups, buildSpainGroups, ptFuelUrl } from './lib/iberia.mjs';
import { runCountry } from './lib/publish.mjs';

const cfg = pipelineConfig();
// Per request; each country is also bounded as a whole by runCountry's
// deadline (10 min), so a source that hangs cannot eat the job timeout.
const HTTP = { timeoutMs: 120_000, attempts: 3, baseDelayMs: 10_000 };
const DEADLINE_MS = 10 * 60_000;

async function produceSpain({ signal }) {
  console.log('Fetching Spanish stations (MINETUR)...');
  const result = buildSpainGroups(await fetchJson(ES_URL, { ...HTTP, signal }));
  console.log(`Spain: ${JSON.stringify(result.stats)}`);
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
  return result;
}

async function main() {
  console.log('=== FuelRadar — Spain & Portugal Data Pipeline ===\n');
  await runCountry('ES', produceSpain, { cfg, deadlineMs: DEADLINE_MS });
  await runCountry('PT', producePortugal, { cfg, deadlineMs: DEADLINE_MS });
  console.log('\nDone!');
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
