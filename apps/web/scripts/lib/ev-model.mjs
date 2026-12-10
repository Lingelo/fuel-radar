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
 *   price  { v, u: 'kWh'|'min', d: 'YYYY-MM-DD' } — simple reliable price (lib/ev-france.mjs)
 *   tar    { d, t: [{ kw?: number[], e?, m?, s? }] } — reliable tariff with power tiers and/or
 *          components (e €/kWh, m €/min, s € per session), `x` = powers of fast points with no
 *          declared price (shown as "not published"); never together with `price`, so an
 *          older app that only knows `price` shows "not published" rather than a partial amount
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

/**
 * Plausible ranges for a published charging tariff (€ TTC). Above: about twice the highest
 * public fast-charging price observed; below: a unit error ("0,45cts/KWH" = 0.0045 €).
 * e = €/kWh, m = €/min, s = € per session.
 */
export const TARIFF_BOUNDS = Object.freeze({ e: [0.1, 1.2], m: [0.02, 1.5], s: [0.1, 5] });
const PRICE_UNIT_KEY = Object.freeze({ kWh: 'e', min: 'm' });
const MAX_TIERS = 8;

function inBounds(key, v) {
  const [lo, hi] = TARIFF_BOUNDS[key];
  return typeof v === 'number' && v >= lo && v <= hi;
}

const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * Published price fields of a station are well-formed: `price` (simple) or
 * `tar` (tiers / components), never both, units known, amounts in range.
 */
export function isValidStationPrice(s) {
  if (s.price && s.tar) return false;
  if (s.price) {
    const key = PRICE_UNIT_KEY[s.price.u];
    return !!key && inBounds(key, s.price.v) && isDay(s.price.d);
  }
  if (s.tar) {
    const t = s.tar.t;
    if (!isDay(s.tar.d) || !Array.isArray(t) || t.length === 0 || t.length > MAX_TIERS) return false;
    const x = s.tar.x;
    if (x !== undefined && !(Array.isArray(x) && x.length > 0 && x.every((k) => k >= MIN_KW && k <= MAX_KW))) return false;
    return t.every((tier) => {
      if (tier.e === undefined && tier.m === undefined) return false;
      for (const key of ['e', 'm', 's']) if (tier[key] !== undefined && !inBounds(key, tier[key])) return false;
      if (tier.kw !== undefined && !(Array.isArray(tier.kw) && tier.kw.length > 0 && tier.kw.every((k) => k >= MIN_KW && k <= MAX_KW))) return false;
      return (t.length === 1 && x === undefined) || tier.kw !== undefined;
    });
  }
  return true;
}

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
  const ordered = orderDayLists(s);
  if (ordered && ALWAYS_OPEN.test(ordered)) return '24/7';
  const out = ordered ?? s;
  return out.length > 120 ? `${out.slice(0, 117)}…` : out;
}

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DAY_RULE = /((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)\s+(\d{1,2}:\d\d)\s*-\s*(\d{1,2}:\d\d)/g;

/**
 * IRVE often publishes unordered day lists: "Th,Sa,Su,Tu,Fr,We,Mo  08:00-18:00,Sa  09:00-18:00".
 * Rewritten in OSM style ("Mo-Su 08:00-18:00; Sa 09:00-18:00") only when the whole
 * text is made of such rules; anything else is left as published (null).
 */
function orderDayLists(s) {
  // Same time range on several rules ("Mo 06:00-18:00,Tu 06:00-18:00") → one rule.
  const byTime = new Map();
  let rest = s;
  for (const m of s.matchAll(DAY_RULE)) {
    rest = rest.replace(m[0], '');
    const time = `${m[2].padStart(5, '0')}-${m[3].padStart(5, '0')}`;
    if (!byTime.has(time)) byTime.set(time, new Set());
    for (const d of m[1].split(/\s*,\s*/)) byTime.get(time).add(d);
  }
  if (!byTime.size || rest.replace(/[\s,;]/g, '') !== '') return null;
  const rules = [];
  for (const [time, set] of byTime) {
    const idx = DAYS.map((d, i) => (set.has(d) ? i : -1)).filter((i) => i >= 0);
    const runs = [];
    for (const i of idx) {
      const last = runs.at(-1);
      if (last && last[1] === i - 1) last[1] = i;
      else runs.push([i, i]);
    }
    const days = runs.map(([a, b]) => (a === b ? DAYS[a] : b === a + 1 ? `${DAYS[a]},${DAYS[b]}` : `${DAYS[a]}-${DAYS[b]}`)).join(',');
    rules.push(`${days} ${time}`);
  }
  return rules.join('; ');
}

export function roundCoord(x) {
  return Math.round(x * 1e5) / 1e5;
}

/** Drop empty optional fields so files stay small. */
/** Free text from operators: "120 , Rdpt de la Foux" → "120, Rdpt de la Foux". */
export function tidyText(v) {
  return v
    .replace(/\s+/g, ' ')
    .replace(/\s+([,;.])/g, '$1')
    .replace(/,(?:\s*,)+/g, ',')
    .replace(/,(?=[^\s\d])/g, ', ')
    .replace(/^[\s,;]+|[\s,;]+$/g, '');
}

const TEXT_FIELDS = new Set(['name', 'op', 'addr', 'city']);

export function compactStation(s) {
  const out = {};
  for (let [k, v] of Object.entries(s)) {
    // Display text only: ids are keys, hours keep their own syntax (normalizeHours).
    if (typeof v === 'string' && TEXT_FIELDS.has(k)) v = tidyText(v);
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
    if (!isValidStationPrice(s)) bad++;
  }
  if (dup > 0) reasons.push(`${dup} duplicate station ids`);
  if (bad > 0) reasons.push(`${bad} stations with invalid coordinates, power, point count or price`);
  return { ok: reasons.length === 0, reasons, warnings };
}

/** Share of stations with availability / price, for the manifest and the run summary. */
export function evStats(stations, extra = {}) {
  let av = 0, price = 0, tesla = 0;
  for (const s of stations) {
    if (s.av) av++;
    if (s.price || s.tar) price++;
    if (s.tesla) tesla++;
  }
  return { stations: stations.length, withAvailability: av, withPrice: price, tesla, ...extra };
}
