/**
 * Fast-charging stations (≥ 50 kW): model shared by the three countries.
 *
 * Published station (short keys, files are read on mobile):
 *   { id, lat, lng, name, op, addr, city, kw, n, c, h?, acc?, tesla?, price?, av? }
 *   id     'FR:…' | 'ES:…' | 'PT:n123'
 *   kw     max power of the station's fast points (kW)
 *   n      number of charge points ≥ 50 kW
 *   c      connectors among 'ccs' | 't2' | 'chademo'
 *   h      opening hours ('24/7' normalised, otherwise the source text)
 *   acc    'free' | 'restricted' (absent when unknown)
 *   price  { v, u: 'kWh'|'min', d: 'YYYY-MM-DD' } — only when reliable (lib/ev-france.mjs)
 *   av     { f, o, x, u, t } free / occupied / out of service / unknown points, t = oldest reading
 *
 * Files: data/ev/{CC}/{lat}_{lng}.json (1° tiles per country) + data/ev/{CC}/index.json.
 */

export const EV_COUNTRIES = Object.freeze(['FR', 'ES', 'PT']);
export const MIN_KW = 50;
export const MAX_KW = 1000;
export const CONNECTORS = Object.freeze(['ccs', 't2', 'chademo']);

/** Minimum station count per country (measured 09/12/2026: FR ~11 600, ES ~5 300, PT ~1 500). */
export const EV_FLOORS = Object.freeze({ FR: 6000, ES: 3000, PT: 600 });
/** The network grows fast: a wider band than the fuel guard (±20 %). */
export const EV_MAX_RATIO_CHANGE = 0.4;
export const MAX_TILE_BYTES = 600 * 1024;

/** [minLat, maxLat, minLng, maxLng] boxes per country (FR: mainland + Corsica, no overseas). */
export const COUNTRY_BOUNDS = Object.freeze({
  FR: [[41.3, 51.2, -5.3, 9.7]],
  ES: [
    [35.9, 43.9, -9.5, 4.5], // peninsula + Balearic Islands
    [27.5, 29.5, -18.3, -13.3], // Canary Islands
    [35.1, 35.95, -5.5, -2.8], // Ceuta, Melilla
  ],
  PT: [
    [36.9, 42.2, -9.6, -6.1], // mainland
    [32.3, 33.2, -17.4, -16.2], // Madeira
    [36.8, 39.8, -31.4, -24.9], // Azores
  ],
});

export function inCountry(country, lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (COUNTRY_BOUNDS[country] ?? []).some(([a, b, c, d]) => lat >= a && lat <= b && lng >= c && lng <= d);
}

export function tileKey(lat, lng) {
  return `${Math.floor(lat)}_${Math.floor(lng)}`;
}

/** Itinerance ids are written with or without `*` and spaces ("FR*55C*E0627…" vs "FR55CE0627…"). */
export function normalizeEvId(raw) {
  return String(raw ?? '').replace(/[\s*]/g, '').toUpperCase();
}

/**
 * Declared power → kW. Values ≥ 50 000 are watts (e.g. 160000). Returns
 * `{ kw }` for a fast point, `{ skip: 'slow' | 'invalid' | 'implausible' }` otherwise.
 */
export function normalizeKw(raw) {
  const v = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return { skip: 'invalid' };
  const kw = v >= 50_000 ? v / 1000 : v;
  if (kw < MIN_KW) return { skip: 'slow' };
  if (kw > MAX_KW) return { skip: 'implausible' };
  return { kw: Math.round(kw * 10) / 10 };
}

// '24/7', '24h/24', 'Mo-Su 00:00-23:59' (also -23:57, -24:00, -00:00 as published).
const ALWAYS_OPEN = /^(24\s*h?\s*\/?\s*24|24\s*\/\s*7|24\s*h\s*\/\s*7\s*j?|24 ?h ?\/ ?24 ?- ?7 ?j ?\/ ?7|mo-su 00:00-(23:5\d|24:00|00:00))$/i;

/** '24/7' when the text means always open; otherwise the trimmed source text (≤ 120 chars). */
export function normalizeHours(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;
  if (ALWAYS_OPEN.test(s)) return '24/7';
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

export function roundCoord(x) {
  return Math.round(x * 1e5) / 1e5;
}

/** Drop empty optional fields so files stay small. */
export function compactStation(s) {
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

export function sortConnectors(set) {
  return CONNECTORS.filter((c) => set.has(c));
}

/**
 * Stations → 1° tiles. Stations are sorted by id inside a tile so a rerun on
 * the same data produces byte-identical files.
 * @returns {{ tiles: Record<string, object[]>, bbox: Record<string, number[]> }}
 */
export function groupTiles(stations) {
  const tiles = {};
  for (const s of stations) (tiles[tileKey(s.lat, s.lng)] ??= []).push(s);
  const bbox = {};
  for (const [k, list] of Object.entries(tiles)) {
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const s of list) {
      minLat = Math.min(minLat, s.lat); maxLat = Math.max(maxLat, s.lat);
      minLng = Math.min(minLng, s.lng); maxLng = Math.max(maxLng, s.lng);
    }
    const r = (n) => Math.round(n * 1000) / 1000;
    bbox[k] = [r(minLat), r(maxLat), r(minLng), r(maxLng)];
  }
  return { tiles, bbox };
}

/**
 * Publication guards for one country. Errors reject the run (previous files
 * are kept); warnings are only reported.
 */
export function validateEvCountry(country, stations, { previousStations = null } = {}) {
  const reasons = [];
  const warnings = [];
  const n = stations.length;
  const floor = EV_FLOORS[country] ?? 1;
  if (n < floor) reasons.push(`${n} stations, below the floor of ${floor}`);
  if (Number.isFinite(previousStations) && previousStations > 0) {
    const ratio = n / previousStations;
    if (Math.abs(ratio - 1) > EV_MAX_RATIO_CHANGE) {
      reasons.push(`${n} stations vs ${previousStations} last published (${Math.round((ratio - 1) * 100)} %, limit ±${EV_MAX_RATIO_CHANGE * 100} %)`);
    }
  }
  const seen = new Set();
  let dup = 0;
  let bad = 0;
  for (const s of stations) {
    if (seen.has(s.id)) dup++;
    seen.add(s.id);
    if (!inCountry(country, s.lat, s.lng) || !(s.kw >= MIN_KW && s.kw <= MAX_KW) || !(s.n >= 1)) bad++;
    if (s.price && !(s.price.u === 'kWh' || s.price.u === 'min')) bad++;
  }
  if (dup > 0) reasons.push(`${dup} duplicate station ids`);
  if (bad > 0) reasons.push(`${bad} stations with invalid coordinates, power, point count or price unit`);
  return { ok: reasons.length === 0, reasons, warnings };
}

/** Share of stations with availability / price, for the manifest and the run summary. */
export function evStats(stations, extra = {}) {
  let av = 0, price = 0, tesla = 0;
  for (const s of stations) {
    if (s.av) av++;
    if (s.price) price++;
    if (s.tesla) tesla++;
  }
  return { stations: stations.length, withAvailability: av, withPrice: price, tesla, ...extra };
}
