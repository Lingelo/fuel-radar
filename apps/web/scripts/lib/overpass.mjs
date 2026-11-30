/**
 * Station brands from OpenStreetMap (Overpass API). OPTIONAL source: it
 * never throws, the caller falls back to brands-cache.json.
 *
 * Joined on the `ref:FR:prix-carburants` tag (= gouv.fr station id).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchJson } from './http.mjs';
import { normalizeBrand } from './france.mjs';

export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

export const OVERPASS_QUERY = `
[out:json][timeout:180];
(
  node["amenity"="fuel"]["ref:FR:prix-carburants"](41.0,-5.5,51.5,10.0);
  way["amenity"="fuel"]["ref:FR:prix-carburants"](41.0,-5.5,51.5,10.0);
);
out tags;
`.trim();

/** Overpass JSON → Map<stationId, normalizedBrand>. Throws on a payload without `elements`. */
export function parseOverpassBrands(data, normalize = normalizeBrand) {
  if (!data || !Array.isArray(data.elements)) {
    throw new Error(`Overpass payload has no elements${data?.remark ? ` (${data.remark})` : ''}`);
  }
  const brands = new Map();
  for (const el of data.elements) {
    const ref = el.tags?.['ref:FR:prix-carburants'];
    const rawBrand = el.tags?.brand || el.tags?.operator;
    if (!ref || !rawBrand) continue;
    const stationId = parseInt(ref, 10);
    if (Number.isFinite(stationId) && String(stationId) === ref.trim()) {
      brands.set(stationId, normalize(rawBrand));
    }
  }
  return brands;
}

/**
 * @returns {Promise<{ ok: boolean, brands: Map<number, string>, error?: string }>}
 */
export async function fetchOSMBrands({ fetchImpl = fetch, sleep, log = console, attempts = 2, baseDelayMs = 15_000, signal } = {}) {
  try {
    log.log('Fetching OSM brands (Overpass)...');
    const brands = await fetchJson(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `data=${encodeURIComponent(OVERPASS_QUERY)}`,
      // The query itself allows 180 s server-side. Worst case ≈ 2 × 190 s + 15 s.
      timeoutMs: 190_000,
      signal,
      attempts,
      baseDelayMs,
      maxDelayMs: 120_000,
      fetchImpl,
      sleep,
      log,
    }).then((data) => parseOverpassBrands(data));
    log.log(`OSM brands: ${brands.size} stations matched.`);
    return { ok: true, brands };
  } catch (err) {
    return { ok: false, brands: new Map(), error: err.message };
  }
}

/** brands-cache.json → Map<stationId, brand>; an unreadable cache is reported, not fatal. */
export function loadBrandsCache(cacheFile) {
  if (!existsSync(cacheFile)) return { brands: new Map() };
  try {
    const obj = JSON.parse(readFileSync(cacheFile, 'utf-8'));
    return { brands: new Map(Object.entries(obj).map(([k, v]) => [parseInt(k, 10), v])) };
  } catch (err) {
    return { brands: new Map(), error: `brands-cache.json unreadable (${err.message})` };
  }
}

/**
 * Brands for this run: OSM merged over the cache, or the cache alone when
 * Overpass fails (optional source). The cache file is only rewritten after a
 * successful fetch, so a failed run leaves it byte-identical (no commit).
 * @returns {Promise<{ brands: Map<number,string>, status: { status: 'ok'|'stale', error?: string, cached: number, fresh?: number, total: number } }>}
 */
export async function refreshBrands(cacheFile, { fetchImpl, sleep, log = console, signal, attempts } = {}) {
  const cache = loadBrandsCache(cacheFile);
  if (cache.error) log.warn(cache.error);
  const osm = await fetchOSMBrands({ fetchImpl, sleep, log, signal, attempts });
  if (!osm.ok) {
    return { brands: cache.brands, status: { status: 'stale', error: osm.error, cached: cache.brands.size, total: cache.brands.size } };
  }
  const merged = mergeBrands(cache.brands, osm.brands);
  writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(merged)));
  return { brands: merged, status: { status: 'ok', cached: cache.brands.size, fresh: osm.brands.size, total: merged.size } };
}

/** Cached brands as the base, fresh OSM brands take priority. */
export function mergeBrands(cached, fresh) {
  const merged = new Map(cached);
  for (const [id, brand] of fresh) merged.set(id, brand);
  return merged;
}
