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
 *     Run AFTER the deploy (it blocks nothing). A country whose prices were
 *     not updated is a warning plus a « Pays non mis à jour » section in the
 *     job summary; exit 1 only when a country's published data is older than
 *     48 h, or has no status or no date (see sourceReport in lib/meta.mjs).
 *     Optional sources (brands, history) only produce warnings.
 */

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRIES, pipelineConfig } from './lib/config.mjs';
import { buildMeta, checkPublication, runBlockers, sourceReport, unofficialKeysReport, workbookSummary } from './lib/meta.mjs';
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
  const workbook = workbookSummary(statuses);
  if (workbook.length > 0) summary(['', ...workbook]);
  const unofficial = unofficialKeysReport(statuses);
  if (unofficial.summary.length > 0) summary(['', ...unofficial.summary]);
  for (const n of unofficial.notices) annotate('notice', n);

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
  const { warnings, errors, summary: section } = sourceReport(readStatuses(cfg));
  for (const w of warnings) annotate('warning', w);
  for (const e of errors) annotate('error', e);
  if (section.length > 0) summary(section);
  if (errors.length > 0) process.exit(1);
  console.log(warnings.length > 0 ? 'Source report: warnings only (see above).' : 'All country sources updated.');
}

if (process.argv.includes('--check-sources')) {
  checkSources();
} else {
  finalize().catch((err) => {
    console.error('FATAL:', err);
    process.exit(1);
  });
}
