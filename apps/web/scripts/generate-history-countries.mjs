#!/usr/bin/env node

/**
 * Accumulates daily national average fuel prices per country into
 * public/data/history-countries.json, from the department snapshot files
 * written by process-data.mjs (FR) and process-data-iberia.mjs (ES/PT).
 *
 * Unlike the French pipeline (generate-history.mjs), Spain and Portugal have
 * no downloadable yearly archive, so their history cannot be reconstructed —
 * it has to be accumulated over time. This file is therefore committed back
 * to the repository by the update-data workflow (like brands-cache.json) so
 * each scheduled run extends the series by at most one point per day.
 *
 * Output format:
 *   {
 *     countries: {
 *       FR:  { Gazole: [[epoch, avgPrice], ...], ... },
 *       ES:  { ... },
 *       PT:  { ... },
 *       ALL: { ... }   // every station of the three countries together
 *     },
 *     updated: ISO
 *   }
 *
 * Run after process-data.mjs and process-data-iberia.mjs.
 */

import { writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pipelineConfig } from './lib/config.mjs';
import { readStatuses } from './lib/publish.mjs';

const cfg = pipelineConfig();
const DEPT_DIR = cfg.deptDir;
const OUT_PATH = join(cfg.dataDir, 'history-countries.json');

// A country whose prices were not refreshed this run is served from older
// files (last publication, or the months-old checkout): averaging them would
// stamp a point with an old date, and 'ALL' would mix fresh and old data.
// Without status files (manual local run) every country is used.
const statuses = readStatuses(cfg);
const SKIPPED = new Set(['FR', 'ES', 'PT'].filter((c) => statuses[c] && statuses[c].status !== 'ok'));
if (SKIPPED.size > 0) SKIPPED.add('ALL');

const FUELS = ['Gazole', 'SP95', 'E10', 'SP98', 'E85', 'GPLc'];
const SCOPES = ['FR', 'ES', 'PT', 'ALL'];

// Same bounds as generate-history.mjs: enough stations for a meaningful
// average, and a rolling window so the file stays small forever.
const MIN_PRICES_PER_POINT = 10;
const RETENTION_DAYS = 730;

function countryOf(deptFile) {
  if (deptFile.startsWith('ES-')) return 'ES';
  if (deptFile.startsWith('PT-')) return 'PT';
  return 'FR';
}

/** scope -> fuel -> { prices: number[], latestDate: 'YYYY-MM-DD' } */
function collectPrices() {
  const acc = new Map();
  for (const scope of SCOPES) {
    acc.set(scope, new Map(FUELS.map((f) => [f, { prices: [], latestDate: '' }])));
  }

  const files = readdirSync(DEPT_DIR).filter((f) => f.endsWith('.json'));
  let stationCount = 0;
  for (const file of files) {
    const country = countryOf(file);
    let stations;
    try {
      stations = JSON.parse(readFileSync(join(DEPT_DIR, file), 'utf-8'));
    } catch {
      console.warn(`  skipping unreadable ${file}`);
      continue;
    }
    if (!Array.isArray(stations)) continue;
    stationCount += stations.length;

    for (const station of stations) {
      for (const fuel of FUELS) {
        const fp = station.fuels?.[fuel];
        if (!fp || typeof fp.p !== 'number' || fp.p <= 0 || fp.p > 5) continue;
        for (const scope of [country, 'ALL']) {
          const bucket = acc.get(scope).get(fuel);
          bucket.prices.push(fp.p);
          // The day only: a Spanish station kept from an earlier reading carries
          // a full instant (keepMissingStations), which would sort after the bare day.
          const day = typeof fp.d === 'string' ? fp.d.slice(0, 10) : '';
          if (day > bucket.latestDate) bucket.latestDate = day;
        }
      }
    }
  }

  console.log(`Scanned ${files.length} department files, ${stationCount} stations.`);
  return acc;
}

function loadExisting() {
  if (!existsSync(OUT_PATH)) return { countries: {} };
  try {
    const parsed = JSON.parse(readFileSync(OUT_PATH, 'utf-8'));
    if (parsed && typeof parsed === 'object' && parsed.countries) return parsed;
  } catch {}
  return { countries: {} };
}

function main() {
  console.log('=== FuelRadar — per-country daily averages ===\n');
  const acc = collectPrices();
  const history = loadExisting();

  const pruneCutoff = Date.now() - RETENTION_DAYS * 86400_000;
  let added = 0;
  if (SKIPPED.size > 0) console.log(`Not refreshed this run, no new point: ${[...SKIPPED].join(', ')}.`);
  for (const scope of SCOPES) {
    if (!history.countries[scope]) history.countries[scope] = {};
    if (SKIPPED.has(scope)) continue;
    for (const fuel of FUELS) {
      const { prices, latestDate } = acc.get(scope).get(fuel);
      const series = (history.countries[scope][fuel] ?? []).filter(([e]) => e >= pruneCutoff);
      history.countries[scope][fuel] = series;

      if (prices.length < MIN_PRICES_PER_POINT || !latestDate) continue;
      // One point per calendar day, stamped with the freshest update date in
      // the snapshot (repo data may be older than the wall clock). First run
      // of the day wins; later same-day runs are no-ops to keep commits calm.
      const epoch = new Date(latestDate + 'T12:00:00Z').getTime();
      if (Number.isNaN(epoch) || series.some(([e]) => e === epoch)) continue;

      const avg = prices.reduce((s, p) => s + p, 0) / prices.length;
      series.push([epoch, Math.round(avg * 1000) / 1000]);
      series.sort((a, b) => a[0] - b[0]);
      added++;
      console.log(`  ${scope} ${fuel}: ${latestDate} → ${avg.toFixed(3)} € (${prices.length} stations)`);
    }
  }

  if (added === 0 && existsSync(OUT_PATH)) {
    // Leave the file byte-identical so the workflow's "commit if changed"
    // step stays quiet on the 2-hourly runs after the day's first one.
    console.log('\nNo new points for today — file left untouched.');
    return;
  }

  history.updated = new Date().toISOString();
  writeFileSync(OUT_PATH, JSON.stringify(history));
  const sizeKB = (Buffer.byteLength(JSON.stringify(history)) / 1024).toFixed(1);
  console.log(`\nAdded ${added} points. Saved history-countries.json (${sizeKB} KB).`);
}

main();
