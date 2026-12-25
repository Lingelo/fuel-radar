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

const twoDigits = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i).padStart(2, '0'));

/** The five overseas departments; Saint-Pierre-et-Miquelon (975) is not a department. */
export const FR_OVERSEAS = Object.freeze(['971', '972', '973', '974', '976']);

/**
 * Real departments, provinces and districts, in the form of the data-file
 * keys. Keys are built from raw source fields, so a mistyped field creates
 * another one: such a key is published, never mandatory (validateCountry).
 * Madeira and the Azores are autonomous regions, not districts: not here.
 */
export const OFFICIAL_KEYS = Object.freeze({
  // 20 was split into 2A and 2B in 1976.
  FR: Object.freeze([...twoDigits(1, 19), '2A', '2B', ...twoDigits(21, 95), ...FR_OVERSEAS]),
  ES: Object.freeze(twoDigits(1, 52).map((code) => `ES-${code}`)),
  PT: Object.freeze(
    [
      'aveiro', 'beja', 'braga', 'braganca', 'castelo-branco', 'coimbra', 'evora', 'faro', 'guarda',
      'leiria', 'lisboa', 'portalegre', 'porto', 'santarem', 'setubal', 'viana-do-castelo', 'vila-real', 'viseu',
    ].map((district) => `PT-${district}`),
  ),
});

/**
 * Key of a station whose field cannot be read: never official, always a safe
 * file name. The station stays published at its real position — the app finds
 * files by position, not by name.
 */
export const UNREADABLE_KEY = Object.freeze({ FR: '00', ES: 'ES-00', PT: 'PT-outros' });

const officialKeys = new Set(Object.values(OFFICIAL_KEYS).flat());
export const isOfficialKey = (key) => officialKeys.has(key);
