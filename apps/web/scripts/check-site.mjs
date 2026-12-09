#!/usr/bin/env node

/**
 * Structural check of an already built site before update-ev.yml redeploys
 * it with new charging files: the base comes from the last Pages artifact,
 * so its fuel publication must still pass the same checks as a fuel run
 * (lib/meta.mjs checkPublication), and data/ev/meta.json must be readable.
 *
 *   node scripts/check-site.mjs <site-dir>     exit 1 on error (nothing deployed)
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipelineConfig } from './lib/config.mjs';
import { checkPublication } from './lib/meta.mjs';
import { annotate, readJsonFile } from './lib/publish.mjs';

const site = process.argv[2];
if (!site) {
  console.error('usage: node scripts/check-site.mjs <site-dir>');
  process.exit(2);
}
const dataDir = join(resolve(site), 'data');
const cfg = pipelineConfig({ FUEL_DATA_DIR: dataDir, FUEL_LIVE_BASE_URL: '' });
const { errors, warnings, perCountry } = checkPublication(cfg);
const ev = readJsonFile(join(dataDir, 'ev', 'meta.json'));
if (!ev?.countries) errors.push('data/ev/meta.json missing or unreadable');
if (!existsSync(join(resolve(site), 'index.html'))) errors.push('index.html missing (not a built site)');
for (const w of warnings) annotate('warning', `site: ${w}`);
for (const e of errors) annotate('error', `site: ${e}`);
console.log(`Fuel stations per country: ${JSON.stringify(perCountry ?? {})}`);
process.exit(errors.length > 0 ? 1 : 0);
