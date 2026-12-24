#!/usr/bin/env node

/**
 * Would the Geoportal workbook be accepted right now? The real file against
 * the real publication, through the production chain (fetchSpain, limited to
 * that source) with the production thresholds. Writes nothing.
 *
 *   node apps/web/scripts/test/tools/probe-es-geoportal.mjs
 *
 * Prints the section of the job summary and the station count against the
 * publication. Exit 1 when the workbook is refused or cannot be reached. Not
 * run by the CI: it needs the network.
 */

import { pipelineConfig } from '../../lib/config.mjs';
import { workbookSummary } from '../../lib/meta.mjs';
import { fetchPreviousMeta, previousCountryInfo } from '../../lib/publish.mjs';
import { fetchSpain, loadSpainReference, spainSources } from '../../lib/spain-sources.mjs';
import { validateCountry } from '../../lib/validate.mjs';

const cfg = pipelineConfig();

async function main() {
  const { meta, source } = await fetchPreviousMeta(cfg);
  const previous = previousCountryInfo(meta, 'ES');
  console.log(`Publication (${source}) : ${previous.stations} stations, relevé du ${previous.lastUpdate}`);

  let reference;
  const { groups, stats, snapshotAt } = await fetchSpain({
    sources: spainSources({}).filter((s) => s.format === 'geoportal-xls'),
    previousLastUpdate: previous.lastUpdate,
    loadReference: async ({ signal }) => (reference = await loadSpainReference(cfg, { signal })),
  });

  // The same guards as runCountry, against the same publication.
  const previousKeys = [...new Set(reference.provinces?.values() ?? [])];
  const verdict = validateCountry('ES', groups, { previousStations: previous.stations, previousKeys, rejectedPrices: stats.rejectedPrices });
  console.log(`\n${workbookSummary({ ES: { status: 'ok', stats } }).join('\n')}\n`);
  console.log(`Relevé du classeur : ${snapshotAt}`);
  console.log(`Contradictions code postal + adresse : ${stats.xls.ids.contradicted}`);
  console.log(`À publier : ${verdict.summary.stations} stations dans ${verdict.summary.departments} provinces`);
  if (!verdict.ok) throw new Error(`rejected by publication guards: ${verdict.reasons.join('; ')}`);
  console.log('Accepté.');
}

main().catch((err) => {
  console.error(`Refusé : ${err.message}`);
  process.exit(1);
});
