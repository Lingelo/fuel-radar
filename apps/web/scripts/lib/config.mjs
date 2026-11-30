/**
 * Paths and endpoints of the pipeline, overridable by environment so a local
 * run never has to overwrite the data files tracked by git:
 *
 *   FUEL_DATA_DIR       output directory           (default apps/web/public/data)
 *   FUEL_PIPELINE_DIR   per-run state + staging    (default apps/web/.pipeline)
 *   FUEL_LIVE_BASE_URL  last publication, used as baseline and fallback
 *                       (default the GitHub Pages site; empty string = disabled)
 *   FUEL_BRANDS_CACHE   brands cache file          (default apps/web/brands-cache.json)
 */

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_LIVE_BASE_URL = 'https://lingelo.github.io/fuel-radar/data/';
export const COUNTRIES = Object.freeze(['FR', 'ES', 'PT']);

export function pipelineConfig(env = process.env) {
  const dataDir = env.FUEL_DATA_DIR ? resolve(env.FUEL_DATA_DIR) : join(WEB_ROOT, 'public', 'data');
  const pipelineDir = env.FUEL_PIPELINE_DIR ? resolve(env.FUEL_PIPELINE_DIR) : join(WEB_ROOT, '.pipeline');
  const live = env.FUEL_LIVE_BASE_URL ?? DEFAULT_LIVE_BASE_URL;
  return {
    dataDir,
    deptDir: join(dataDir, 'departments'),
    historyDir: join(dataDir, 'history'),
    pipelineDir,
    statusDir: join(pipelineDir, 'status'),
    stagingDir: join(pipelineDir, 'staging'),
    liveBaseUrl: live ? (live.endsWith('/') ? live : `${live}/`) : null,
    brandsCache: env.FUEL_BRANDS_CACHE ? resolve(env.FUEL_BRANDS_CACHE) : join(WEB_ROOT, 'brands-cache.json'),
  };
}

/** Department/bbox key → country code. */
export function countryOfKey(key) {
  if (key.startsWith('ES-')) return 'ES';
  if (key.startsWith('PT-')) return 'PT';
  return 'FR';
}
