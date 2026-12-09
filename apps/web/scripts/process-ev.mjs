#!/usr/bin/env node

/**
 * Fast-charging stations (≥ 50 kW) for France, Spain and Portugal →
 * data/ev/{CC}/*.json + data/ev/meta.json. See SPEC.md (B1–B5).
 *
 *   FR  national IRVE base (transport.data.gouv.fr): static CSV + dynamic CSV
 *   ES  DGT / MITERD DATEX II (no price, no status)
 *   PT  OpenStreetMap via Overpass (no price, no status), at most every ~20 h
 *
 * OPTIONAL layer: this script ALWAYS exits 0 — a source failure keeps that
 * country's last published files and only produces a ::warning::. The fuel
 * prices are published whatever happens here.
 *
 *   EV_COUNTRIES=FR,ES   restrict the countries (default: all three)
 */

import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pipelineConfig } from './lib/config.mjs';
import { csvObjects, readCsvFile } from './lib/csv.mjs';
import { downloadToFile, fetchJson, fetchWithRetry, withRetry } from './lib/http.mjs';
import { EV_COUNTRIES, evStats } from './lib/ev-model.mjs';
import { FR_DYNAMIC_URL, FR_STATIC_URL, collectAvailability, createFranceBuilder } from './lib/ev-france.mjs';
import { ES_DATEX_URL, createSpainBuilder, readDatexFile } from './lib/ev-spain.mjs';
import { OVERPASS_ENDPOINTS, PT_OVERPASS_QUERY, buildPortugalStations } from './lib/ev-osm.mjs';
import { runEvCountry, writeEvMeta } from './lib/ev-publish.mjs';
import { annotate } from './lib/publish.mjs';

const cfg = pipelineConfig();
const tmpDir = join(cfg.pipelineDir, 'ev-download');
const HTTP = { timeoutMs: 180_000, attempts: 3, baseDelayMs: 10_000 };

async function produceFrance({ signal }) {
  mkdirSync(tmpDir, { recursive: true });
  const file = join(tmpDir, 'irve-statique.csv');
  console.log('Downloading the IRVE static base (transport.data.gouv.fr)...');
  await downloadToFile(FR_STATIC_URL, file, { ...HTTP, timeoutMs: 300_000, signal });
  const builder = createFranceBuilder();
  const { header, rows } = await readCsvFile(file, builder.add, { signal });
  rmSync(file, { force: true });
  for (const col of ['id_pdc_itinerance', 'puissance_nominale', 'tarification', 'date_maj']) {
    if (!header.includes(col)) throw new Error(`IRVE static CSV has no "${col}" column (schema change?)`);
  }
  console.log(`  ${rows} rows read.`);

  // Availability is a bonus: its failure must not block the stations.
  let availability = new Map();
  let availabilityStats = null;
  const now = Date.now();
  try {
    console.log('Downloading the IRVE dynamic base...');
    const text = await withRetry(async () => {
      const res = await fetchWithRetry(FR_DYNAMIC_URL, { ...HTTP, attempts: 1, timeoutMs: 120_000, signal });
      return res.text();
    }, { ...HTTP, label: FR_DYNAMIC_URL, signal });
    const collected = collectAvailability(csvObjects(text), { now });
    availability = collected.map;
    availabilityStats = collected.stats;
  } catch (err) {
    if (signal.aborted) throw err;
    annotate('warning', `ev FR: availability not updated (${err.message}) — stations published without it`);
  }
  const { stations, stats } = builder.finish({ availability, now });
  return {
    stations,
    availabilityAt: availabilityStats ? new Date(now).toISOString() : null,
    stats: { ...evStats(stations), build: stats, dynamic: availabilityStats },
  };
}

async function produceSpain({ signal }) {
  mkdirSync(tmpDir, { recursive: true });
  const file = join(tmpDir, 'es-datex.xml');
  console.log('Downloading the Spanish DATEX II charging points (DGT)...');
  await downloadToFile(ES_DATEX_URL, file, { ...HTTP, timeoutMs: 300_000, signal });
  const builder = createSpainBuilder();
  await readDatexFile(file, builder.addBlock, { signal });
  rmSync(file, { force: true });
  const { stations, stats } = builder.finish();
  return { stations, stats: { ...evStats(stations), build: stats } };
}

async function producePortugal({ signal }) {
  let lastErr;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying Overpass (${url}) for Portuguese charging stations...`);
      const payload = await fetchJson(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: `data=${encodeURIComponent(PT_OVERPASS_QUERY)}`,
        timeoutMs: 190_000,
        attempts: 2,
        baseDelayMs: 20_000,
        signal,
      });
      const { stations, stats } = buildPortugalStations(payload);
      return { stations, stats: { ...evStats(stations), build: stats } };
    } catch (err) {
      if (signal.aborted) throw err;
      lastErr = err;
      console.warn(`  ${url} failed: ${err.message}`);
    }
  }
  throw lastErr;
}

const PRODUCERS = {
  FR: { produce: produceFrance, deadlineMs: 12 * 60_000 },
  ES: { produce: produceSpain, deadlineMs: 8 * 60_000 },
  PT: { produce: producePortugal, deadlineMs: 6 * 60_000, reuseIfYoungerThanMs: 20 * 3600_000 },
};

function summary(meta, statuses) {
  const rows = EV_COUNTRIES.map((c) => {
    const m = meta.countries[c];
    const s = m.stats ?? {};
    const pct = (n) => (s.stations ? `${Math.round((100 * (n ?? 0)) / s.stations)} %` : '—');
    return `| ${c} | ${m.status} | ${s.stations ?? 0} | ${pct(s.withAvailability)} | ${pct(s.withPrice)} | ${m.lastUpdate ?? '—'} | ${statuses[c]?.source ?? ''} ${statuses[c]?.error ?? ''} |`;
  });
  const lines = ['### Bornes de recharge (≥ 50 kW)', '', '| Pays | Statut | Stations | Avec disponibilité | Avec prix fiable | Mise à jour | Détail |', '|---|---|---|---|---|---|---|', ...rows];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

async function main() {
  console.log('=== FuelRadar — fast-charging stations ===\n');
  const wanted = (process.env.EV_COUNTRIES ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const countries = wanted.length > 0 ? EV_COUNTRIES.filter((c) => wanted.includes(c)) : EV_COUNTRIES;
  const statuses = {};
  for (const c of countries) {
    const { produce, ...opts } = PRODUCERS[c];
    statuses[c] = await runEvCountry(c, produce, { cfg, ...opts });
  }
  rmSync(tmpDir, { recursive: true, force: true });
  const meta = writeEvMeta(cfg);
  summary(meta, statuses);
}

main().catch((err) => {
  // Optional layer: report, never fail the run.
  annotate('warning', `ev: charging layer not updated — ${err.stack ?? err.message}`);
  try { writeEvMeta(cfg); } catch { /* best effort */ }
  process.exitCode = 0;
});
