#!/usr/bin/env node

/**
 * Last data step of a run, two modes:
 *
 *   node scripts/finalize-meta.mjs
 *     Writes meta.json from the per-country status files (lastUpdate = the
 *     oldest country, see lib/meta.mjs), then checks the whole publication.
 *     Exit 1 on a structural problem → the build/deploy steps do not run and
 *     the previous site stays online.
 *
 *   node scripts/finalize-meta.mjs --check-sources
 *     Run AFTER the deploy. Exit 1 when a country's prices were not updated,
 *     so the run is red even though the other countries were published.
 *     Optional sources (brands, history) only produce warnings.
 */

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRIES, pipelineConfig } from './lib/config.mjs';
import { buildMeta, checkPublication, runBlockers } from './lib/meta.mjs';
import { annotate, fetchPreviousMeta, readStatuses, writeJsonAtomic } from './lib/publish.mjs';

const cfg = pipelineConfig();

function summary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

async function finalize() {
  const statuses = readStatuses(cfg);
  const { meta: previousMeta, source } = await fetchPreviousMeta(cfg);
  const meta = buildMeta({ statuses, previousMeta });
  writeJsonAtomic(join(cfg.dataDir, 'meta.json'), meta);
  console.log(`meta.json written (previous from ${source ?? 'nowhere'}): ${JSON.stringify(meta)}`);

  const rows = COUNTRIES.map((c) => {
    const m = meta.countries[c];
    const st = statuses[c];
    const feed = m.feed ? `${m.feed.id}${m.feed.official ? '' : ' (non officielle)'}` : '—';
    return `| ${c} | ${m.status} | ${m.stations ?? '—'} | ${m.lastUpdate ?? '—'} | ${feed} | ${st?.source ?? ''} ${(st?.error ?? '').replaceAll('|', '/')} |`;
  });
  summary(['### Données publiées', '', '| Pays | Statut | Stations | Dernière mise à jour | Source des prix | Détail |', '|---|---|---|---|---|---|', ...rows, '', `\`lastUpdate\` affiché : ${meta.lastUpdate}`]);

  const check = checkPublication(cfg);
  const errors = [...runBlockers(statuses, { liveConfigured: Boolean(cfg.liveBaseUrl) }), ...check.errors];
  const { warnings } = check;
  for (const w of warnings) annotate('warning', w);
  if (errors.length > 0) {
    for (const e of errors) annotate('error', e);
    console.error(`Publication check failed (${errors.length} problems) — not deploying.`);
    process.exit(1);
  }
  console.log('Publication check passed.');
}

function checkSources() {
  const statuses = readStatuses(cfg);
  for (const optional of ['brands', 'history']) {
    if (statuses[optional] && statuses[optional].status !== 'ok') {
      annotate('warning', `${optional}: ${statuses[optional].error ?? 'not updated'} (previous data kept)`);
    }
  }
  for (const c of COUNTRIES) {
    const feed = statuses[c]?.status === 'ok' ? statuses[c].feed : null;
    if (feed && feed.official === false) annotate('warning', `${c}: published from the NON-OFFICIAL source ${feed.id} (official sources unavailable)`);
  }
  const failed = COUNTRIES.filter((c) => statuses[c]?.status !== 'ok');
  if (failed.length === 0) {
    console.log('All country sources updated.');
    return;
  }
  for (const c of failed) {
    const st = statuses[c];
    annotate('error', `${c}: prices not updated this run (${st ? `${st.error}; kept ${st.source} files from ${st.lastUpdate}` : 'no status — script did not run'})`);
  }
  process.exit(1);
}

if (process.argv.includes('--check-sources')) {
  checkSources();
} else {
  finalize().catch((err) => {
    console.error('FATAL:', err);
    process.exit(1);
  });
}
