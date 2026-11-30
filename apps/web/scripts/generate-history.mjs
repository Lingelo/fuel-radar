#!/usr/bin/env node

/**
 * French price history:
 *   1. national daily averages  → public/data/history.json
 *   2. per-station history       → public/data/history/{dept}.json
 *
 * Modes:
 *   --bootstrap   merge the current year's archive (previous year as fallback
 *                 while the new one does not exist yet)
 *   --daily       merge yesterday's daily flux
 *
 * Both modes MERGE into the last published history (fetched from the live
 * site; the checkout copy is months old), so the 1st of January no longer
 * wipes the previous year. Optional source: on failure the previous history
 * is kept, a warning is emitted and the exit code stays 0.
 *
 * Output formats:
 *   history.json: { fuels: { Gazole: [[epoch, price], ...] }, updated: ISO }
 *   history/{dept}.json: { "stationId": { "Gazole": [[epoch, price], ...] } }
 */

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { countryOfKey, pipelineConfig } from './lib/config.mjs';
import {
  DAILY_URL,
  annualArchiveUrl,
  archiveYearCandidates,
  computeAverages,
  mergeDeptHistory,
  mergeNationalHistory,
  parseHistoryLines,
  stationHistoryByDept,
} from './lib/history.mjs';
import { HttpError, downloadToFile, fetchJson } from './lib/http.mjs';
import { annotate, mapLimit, readJsonFile, writeJsonAtomic, writeStatus } from './lib/publish.mjs';
import { openFirstEntryStream } from './lib/unzip.mjs';

const cfg = pipelineConfig();
const HISTORY_PATH = join(cfg.dataDir, 'history.json');

/**
 * Overwrite the checkout copies with the live ones (best effort, per file:
 * a file the live site does not have keeps its checkout copy).
 */
async function restorePublishedHistory() {
  if (!cfg.liveBaseUrl) return 'disabled';
  const http = { attempts: 2, baseDelayMs: 3000, timeoutMs: 60_000 };
  const bbox = await fetchJson(`${cfg.liveBaseUrl}dept-bbox.json`, http);
  const keys = new Set(Object.keys(bbox ?? {}).filter((k) => countryOfKey(k) === 'FR'));
  if (existsSync(cfg.historyDir)) {
    for (const f of readdirSync(cfg.historyDir)) if (f.endsWith('.json')) keys.add(f.slice(0, -5));
  }
  mkdirSync(cfg.historyDir, { recursive: true });
  let restored = 0;
  const national = await fetchJson(`${cfg.liveBaseUrl}history.json`, http);
  if (national?.fuels) { writeJsonAtomic(HISTORY_PATH, national); restored++; }
  await mapLimit([...keys], 8, async (key) => {
    try {
      const data = await fetchJson(`${cfg.liveBaseUrl}history/${encodeURIComponent(key)}.json`, http);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        writeJsonAtomic(join(cfg.historyDir, `${key}.json`), data);
        restored++;
      }
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 404)) throw err;
    }
  });
  return `${restored} files from the live site`;
}

async function downloadArchive(mode, zipPath, signal) {
  if (mode === '--daily') {
    await downloadToFile(DAILY_URL, zipPath, { attempts: 3, baseDelayMs: 10_000, timeoutMs: 300_000, signal });
    return DAILY_URL;
  }
  let lastErr;
  for (const year of archiveYearCandidates()) {
    const url = annualArchiveUrl(year);
    try {
      console.log(`Downloading ${url}...`);
      await downloadToFile(url, zipPath, { attempts: 3, baseDelayMs: 10_000, timeoutMs: 600_000, signal });
      return url;
    } catch (err) {
      lastErr = err;
      // Only "this year's archive does not exist yet" falls through to the previous year.
      if (!(err instanceof HttpError && err.status === 404)) throw err;
      console.warn(`  ${url} not found — trying the previous year.`);
    }
  }
  throw lastErr;
}

async function run(mode) {
  const now = new Date();
  try {
    console.log(`Restoring the published history: ${await restorePublishedHistory()}.`);
  } catch (err) {
    // Merging into the checkout copy (months old) and publishing it would
    // make it the "last published" history of the next run: permanent loss
    // of everything since the snapshot once the yearly archive rolls over.
    // Leave the files alone; finalize-meta.mjs refuses to deploy them.
    annotate('error', `history: published copy could not be restored (${err.message}) — not merging`);
    writeStatus(cfg, 'history', { status: 'stale', source: 'checkout', error: err.message });
    return;
  }

  mkdirSync(cfg.pipelineDir, { recursive: true });
  const zipPath = join(cfg.pipelineDir, 'fr-history.zip');
  let parsed;
  let url;
  try {
    // Whole download bounded: the yearly archive is large, but a hung server
    // must not eat the job timeout.
    url = await downloadArchive(mode, zipPath, AbortSignal.timeout(20 * 60_000));
    const xml = await openFirstEntryStream(zipPath);
    xml.setEncoding('latin1');
    parsed = await parseHistoryLines(createInterface({ input: xml, crlfDelay: Infinity }));
  } finally {
    rmSync(zipPath, { force: true });
  }
  console.log(`Parsed ${url}: ${parsed.daily.size} dates, ${parsed.stations.size} stations.`);

  const newFuels = computeAverages(parsed.daily);
  const history = mergeNationalHistory(readJsonFile(HISTORY_PATH), newFuels, now);
  writeJsonAtomic(HISTORY_PATH, history);
  console.log(`history.json: ${Object.values(history.fuels).reduce((n, s) => n + s.length, 0)} points.`);

  mkdirSync(cfg.historyDir, { recursive: true });
  let files = 0;
  for (const [dept, incoming] of stationHistoryByDept(parsed.stations)) {
    const path = join(cfg.historyDir, `${dept}.json`);
    writeJsonAtomic(path, mergeDeptHistory(readJsonFile(path, {}) ?? {}, incoming, now));
    files++;
  }
  console.log(`Station history: ${files} department files merged.`);
  writeStatus(cfg, 'history', { status: 'ok', source: 'live', archive: url, dates: parsed.daily.size });
}

const mode = process.argv[2];
if (mode !== '--bootstrap' && mode !== '--daily') {
  console.log('Usage: node scripts/generate-history.mjs [--bootstrap|--daily]');
  process.exit(1);
}
console.log(`=== FuelRadar — price history (${mode}) ===\n`);
run(mode).catch((err) => {
  // Optional source: keep whatever history is in place, never block prices.
  annotate('warning', `history not updated (${err.message}) — previous history kept`);
  try { writeStatus(cfg, 'history', { status: 'stale', source: 'live', error: err.message }); } catch { /* status is best effort */ }
});
