/**
 * Portugal: OpenStreetMap `amenity=charging_station` through Overpass (ODbL).
 *
 * Mobi.E (the national network manager) has no open feed: its OCPI hub is
 * reserved to registered operators (docs.mobie.pt, checked 09/12/2026). OSM
 * is the best open source available; it carries no reliable tariff and no
 * status, so Portuguese stations never show a price or an availability.
 *
 * Only stations with a KNOWN output ≥ 50 kW are kept (socket:*:output or
 * charging_station:output); the others are counted, not guessed.
 */

import { compactStation, inCountry, normalizeHours, normalizeKw, roundCoord, sortConnectors } from './ev-model.mjs';

export const OVERPASS_ENDPOINTS = Object.freeze(['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']);
export const PT_OVERPASS_QUERY = '[out:json][timeout:180];area["ISO3166-1"="PT"][admin_level=2]->.pt;nwr["amenity"="charging_station"](area.pt);out center tags;';

const SOCKETS = {
  type2_combo: 'ccs',
  chademo: 'chademo',
  type2: 't2',
  type2_cable: 't2',
  tesla_supercharger: null, // legacy Tesla plug: counts as a fast point, no listed connector
  tesla_supercharger_ccs: 'ccs',
};
const DC_SOCKETS = ['type2_combo', 'chademo', 'tesla_supercharger', 'tesla_supercharger_ccs'];

/** "150 kW", "50kW;22 kW", "22000 W", "7,4 kW" → max kW (null when unreadable). */
export function parseOsmOutput(raw) {
  let best = null;
  for (const part of String(raw ?? '').split(/;|\/|,(?!\d)/)) {
    const m = /^\s*(\d+(?:[.,]\d+)?)\s*(kw|w|kva)?\s*$/i.exec(part);
    if (!m) continue;
    let v = Number(m[1].replace(',', '.'));
    if ((m[2] ?? '').toLowerCase() === 'w') v /= 1000;
    if (Number.isFinite(v) && (best === null || v > best)) best = v;
  }
  return best;
}

function socketCount(raw) {
  const n = parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : String(raw ?? '').trim() === 'yes' ? 1 : 0;
}

/** One Overpass element → `{ station }` or `{ skip }`. */
export function osmStation(el) {
  const t = el.tags ?? {};
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const access = String(t.access ?? '').toLowerCase();
  if (access === 'private' || access === 'no') return { skip: 'private' };

  let kw = 0;
  let n = 0;
  let anyOutput = false;
  const c = new Set();
  for (const [socket, connector] of Object.entries(SOCKETS)) {
    const count = socketCount(t[`socket:${socket}`]);
    const out = parseOsmOutput(t[`socket:${socket}:output`]);
    if (out === null) continue;
    anyOutput = true;
    const p = normalizeKw(out);
    if (p.skip) continue;
    kw = Math.max(kw, p.kw);
    n += Math.max(count, 1);
    if (connector) c.add(connector);
  }
  // Only a station-level output: fast if it says so, points = DC sockets (or 1).
  if (n === 0) {
    const out = parseOsmOutput(t['charging_station:output']);
    if (out !== null) {
      anyOutput = true;
      const p = normalizeKw(out);
      if (!p.skip) {
        kw = p.kw;
        n = DC_SOCKETS.reduce((s, k) => s + socketCount(t[`socket:${k}`]), 0) || 1;
        for (const k of DC_SOCKETS) if (socketCount(t[`socket:${k}`]) > 0 && SOCKETS[k]) c.add(SOCKETS[k]);
      }
    }
  }
  if (n === 0) return { skip: anyOutput ? 'slow' : 'unknownPower' };
  if (!inCountry('PT', lat, lng)) return { skip: 'outOfBounds' };

  const brand = t.brand || t.operator || t.network || '';
  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  return {
    station: compactStation({
      id: `PT:${el.type?.[0] ?? 'n'}${el.id}`,
      lat: roundCoord(lat),
      lng: roundCoord(lng),
      name: t.name || brand,
      op: t.operator && t.brand && t.operator !== t.brand ? `${t.brand} (${t.operator})` : brand,
      addr: street,
      city: t['addr:city'] || '',
      kw,
      n,
      c: sortConnectors(c),
      h: normalizeHours(t.opening_hours),
      acc: access === 'customers' ? 'restricted' : access === 'yes' || access === 'public' || access === 'permissive' ? 'free' : undefined,
      tesla: /tesla/i.test(`${t.brand ?? ''} ${t.operator ?? ''} ${t.network ?? ''}`) || undefined,
    }),
  };
}

/** Overpass payload → stations + counts. Throws on a payload without `elements`. */
export function buildPortugalStations(payload) {
  if (!payload || !Array.isArray(payload.elements)) {
    throw new Error(`Overpass payload has no elements${payload?.remark ? ` (${payload.remark})` : ''}`);
  }
  const stats = { elements: payload.elements.length, private: 0, slow: 0, unknownPower: 0, outOfBounds: 0, osmBase: payload.osm3s?.timestamp_osm_base ?? null };
  const stations = [];
  for (const el of payload.elements) {
    const r = osmStation(el);
    if (r.skip) stats[r.skip]++;
    else stations.push(r.station);
  }
  return { stations, stats: { ...stats, stations: stations.length, withAvailability: 0 } };
}
