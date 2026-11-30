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

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipelineConfig } from './lib/config.mjs';
import { groupByDepartment, parseFranceLines } from './lib/france.mjs';
import { downloadToFile } from './lib/http.mjs';
import { fetchOSMBrands, mergeBrands } from './lib/overpass.mjs';
import { annotate, runCountry, writeStatus } from './lib/publish.mjs';
import { openFirstEntryStream } from './lib/unzip.mjs';

const SOURCE_URL = 'https://donnees.roulez-eco.fr/opendata/instantane';
const cfg = pipelineConfig();

function loadBrandsCache() {
  if (!existsSync(cfg.brandsCache)) return new Map();
  try {
    const obj = JSON.parse(readFileSync(cfg.brandsCache, 'utf-8'));
    const map = new Map(Object.entries(obj).map(([k, v]) => [parseInt(k, 10), v]));
    console.log(`Brands cache loaded: ${map.size} stations.`);
    return map;
  } catch (err) {
    annotate('warning', `brands-cache.json unreadable (${err.message}) — starting from an empty cache`);
    return new Map();
  }
}

async function brands() {
  const cached = loadBrandsCache();
  const osm = await fetchOSMBrands();
  if (!osm.ok) {
    // Optional source: never fails the run, the cache keeps brands visible.
    annotate('warning', `OSM brands unavailable (${osm.error}) — reusing the cache (${cached.size} stations)`);
    writeStatus(cfg, 'brands', { status: 'stale', error: osm.error, cached: cached.size });
    return cached;
  }
  const merged = mergeBrands(cached, osm.brands);
  writeFileSync(cfg.brandsCache, JSON.stringify(Object.fromEntries(merged)));
  writeStatus(cfg, 'brands', { status: 'ok', fresh: osm.brands.size, total: merged.size });
  console.log(`Brands cache saved: ${merged.size} stations.`);
  return merged;
}

async function produceFrance() {
  mkdirSync(cfg.pipelineDir, { recursive: true });
  const zipPath = join(cfg.pipelineDir, 'fr-instantane.zip');
  let parsed;
  try {
    console.log(`Downloading ${SOURCE_URL}...`);
    await downloadToFile(SOURCE_URL, zipPath, { attempts: 4, baseDelayMs: 10_000, timeoutMs: 180_000 });
    const xml = await openFirstEntryStream(zipPath);
    xml.setEncoding('latin1');
    parsed = await parseFranceLines(createInterface({ input: xml, crlfDelay: Infinity }));
  } finally {
    rmSync(zipPath, { force: true });
  }
  const { stations, stats } = parsed;
  console.log(`Parsed ${stations.size} stations (${JSON.stringify(stats)}).`);
  return { groups: groupByDepartment(stations, await brands()), stats };
}

async function main() {
  console.log('=== FuelRadar — France Data Pipeline ===\n');
  await runCountry('FR', produceFrance, { cfg });
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
