/**
 * Station brands from OpenStreetMap (Overpass API). OPTIONAL source: it
 * never throws, the caller falls back to brands-cache.json.
 *
 * Joined on the `ref:FR:prix-carburants` tag (= gouv.fr station id).
 */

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
export async function fetchOSMBrands({ fetchImpl = fetch, sleep, log = console, attempts = 3, baseDelayMs = 15_000 } = {}) {
  try {
    log.log('Fetching OSM brands (Overpass)...');
    const brands = await fetchJson(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `data=${encodeURIComponent(OVERPASS_QUERY)}`,
      // The query itself allows 180 s server-side.
      timeoutMs: 200_000,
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

/** Cached brands as the base, fresh OSM brands take priority. */
export function mergeBrands(cached, fresh) {
  const merged = new Map(cached);
  for (const [id, brand] of fresh) merged.set(id, brand);
  return merged;
}
