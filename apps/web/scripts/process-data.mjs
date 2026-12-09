#!/usr/bin/env node

/**
 * France: downloads the "instantané" feed of prix-carburants.gouv.fr and
 * publishes per-department JSON files (public/data/departments/{dept}.json).
 *
 * Source: https://donnees.roulez-eco.fr/opendata/instantane (ZIP of one XML)
 * Brands: OpenStreetMap via Overpass — optional, falls back to brands-cache.json.
 *
 * Publication goes through lib/publish.mjs (guards, atomic swap, fallback to
 * the last published files). meta.json is written by finalize-meta.mjs.
 * Exit code 0 even when the feed is down: the status file records it.
 */

import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipelineConfig } from './lib/config.mjs';
import { groupByDepartment, parseFranceLines } from './lib/france.mjs';
import { downloadToFile } from './lib/http.mjs';
import { refreshBrands } from './lib/overpass.mjs';
import { annotate, runCountry, writeStatus } from './lib/publish.mjs';
import { openFirstEntryStream } from './lib/unzip.mjs';

const SOURCE_URL = 'https://donnees.roulez-eco.fr/opendata/instantane';
const FR_FEED = Object.freeze({ id: 'donnees.roulez-eco.fr', official: true });
const cfg = pipelineConfig();

async function brands(signal) {
  const { brands: map, status } = await refreshBrands(cfg.brandsCache, { signal });
  if (status.status !== 'ok') {
    // Optional source: never fails the run, the cache keeps brands visible.
    annotate('warning', `OSM brands unavailable (${status.error}) — reusing the cache (${status.cached} stations)`);
  } else {
    console.log(`Brands: ${status.fresh} from OSM, cache saved with ${status.total} stations.`);
  }
  writeStatus(cfg, 'brands', status);
  return map;
}

async function produceFrance({ signal }) {
  mkdirSync(cfg.pipelineDir, { recursive: true });
  const zipPath = join(cfg.pipelineDir, 'fr-instantane.zip');
  let parsed;
  try {
    console.log(`Downloading ${SOURCE_URL}...`);
    // Worst case ≈ 3 × 120 s + 30 s of backoff, well inside the FR deadline.
    await downloadToFile(SOURCE_URL, zipPath, { attempts: 3, baseDelayMs: 10_000, timeoutMs: 120_000, signal });
    const xml = await openFirstEntryStream(zipPath);
    xml.setEncoding('latin1');
    parsed = await parseFranceLines(createInterface({ input: xml, crlfDelay: Infinity }));
  } finally {
    rmSync(zipPath, { force: true });
  }
  const { stations, stats } = parsed;
  console.log(`Parsed ${stations.size} stations (${JSON.stringify(stats)}).`);
  return { groups: groupByDepartment(stations, await brands(signal)), stats, feed: FR_FEED };
}

async function main() {
  console.log('=== FuelRadar — France Data Pipeline ===\n');
  // Download (≤ ~6.5 min) + Overpass (≤ ~6.6 min) must fit: 15 min.
  await runCountry('FR', produceFrance, { cfg, deadlineMs: 15 * 60_000 });
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
