/**
 * Pure parsing of the French "instantané" XML feed (prix-carburants.gouv.fr).
 *
 * The feed is pretty-printed one element per line, so a line-oriented regex
 * parser streams it in constant memory. `parseFranceLines` takes any
 * (async) iterable of lines — a readline interface in production, the
 * fixture in tests.
 */

import { FR_OVERSEAS, UNREADABLE_KEY } from './config.mjs';
import { isPlausiblePrice } from './validate.mjs';

// Fuel ids of the feed → app fuel names.
export const FUEL_MAP = Object.freeze({
  1: 'Gazole',
  2: 'SP95',
  3: 'E85',
  4: 'GPLc',
  5: 'E10',
  6: 'SP98',
});

// Brand normalization (duplicated from src/utils/brands.ts for plain JS usage)
const BRAND_NORMALIZE = {
  'Total': 'TotalEnergies',
  'Total Access': 'TotalEnergies',
  'TotalEnergies Access': 'TotalEnergies',
  'total': 'TotalEnergies',
  'TOTAL': 'TotalEnergies',
  'TOTALENERGIES': 'TotalEnergies',
  'TotalEnergies': 'TotalEnergies',
  'E.Leclerc': 'Leclerc',
  'Leclerc': 'Leclerc',
  'E. Leclerc': 'Leclerc',
  'LECLERC': 'Leclerc',
  'Carrefour': 'Carrefour',
  'Carrefour Market': 'Carrefour',
  'Carrefour Contact': 'Carrefour',
  'Carrefour Express': 'Carrefour',
  'CARREFOUR': 'Carrefour',
  'Intermarché': 'Intermarché',
  'Intermarche': 'Intermarché',
  'INTERMARCHE': 'Intermarché',
  'Intermarché Super': 'Intermarché',
  'Intermarché Contact': 'Intermarché',
  'Super U': 'Système U',
  'Hyper U': 'Système U',
  'U Express': 'Système U',
  'Système U': 'Système U',
  'Systeme U': 'Système U',
  'BP': 'BP',
  'bp': 'BP',
  'Shell': 'Shell',
  'SHELL': 'Shell',
  'Esso': 'Esso',
  'ESSO': 'Esso',
  'Esso Express': 'Esso',
  'Auchan': 'Auchan',
  'AUCHAN': 'Auchan',
  'Casino': 'Casino',
  'CASINO': 'Casino',
  'Géant Casino': 'Casino',
  'Netto': 'Netto',
  'NETTO': 'Netto',
  'Avia': 'Avia',
  'AVIA': 'Avia',
  'Dyneff': 'Dyneff',
  'DYNEFF': 'Dyneff',
  'Elan': 'Elan',
  'ELAN': 'Elan',
  'Vito': 'Vito',
  'VITO': 'Vito',
  'Cora': 'Cora',
  'CORA': 'Cora',
  'Lidl': 'Lidl',
  'LIDL': 'Lidl',
  'Colruyt': 'Colruyt',
  'COLRUYT': 'Colruyt',
};

export function normalizeBrand(raw) {
  return BRAND_NORMALIZE[raw] ?? raw;
}

export function decodeXMLEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&'); // last, so "&amp;lt;" stays "&lt;"
}

/** "2026-03-04 12:30:00" → "2026-03-04" (no timezone shift: the feed is local time). */
export function formatDate(dateStr) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(dateStr ?? '');
  return m ? m[1] : String(dateStr ?? '').split(' ')[0];
}

/** Feed timestamp ("2026-10-01 00:00:00") → epoch ms, NaN when empty/invalid. */
function parseFeedTime(str) {
  if (!str) return NaN;
  return Date.parse(String(str).trim().replace(' ', 'T'));
}

/** Is a [debut, fin) window active at `now`? Empty fin = open-ended. */
function isActive(debut, fin, now) {
  const start = parseFeedTime(debut);
  const end = parseFeedTime(fin);
  if (Number.isFinite(start) && start > now) return false;
  return !Number.isFinite(end) || end > now;
}

/** Postcode → department key. Anything but five digits is unreadable: `7/001` must not become a file name. */
export function getDepartment(rawCp) {
  const cp = String(rawCp ?? '').trim();
  if (!/^\d{5}$/.test(cp)) return UNREADABLE_KEY.FR;
  // DOM-TOM: 97xxx → 971, 972, 973, 974, 976
  if (cp.startsWith('97')) return cp.substring(0, 3);
  // Corse: 20xxx → 2A or 2B
  if (cp.startsWith('20')) {
    const num = parseInt(cp, 10);
    return num < 20200 ? '2A' : '2B';
  }
  return cp.substring(0, 2);
}

/** The five overseas departments are all south of 20° N, mainland France and Corsica north of 41°. */
const MAINLAND_MIN_LAT = 40;

/**
 * Department key of a station. An overseas postcode on a mainland station is
 * a typing error (79400 → 97400): kept under an official key, it would block
 * France the day the source corrects it.
 */
function departmentOf(station) {
  const dept = getDepartment(station.cp);
  return FR_OVERSEAS.includes(dept) && station.lat > MAINLAND_MIN_LAT ? UNREADABLE_KEY.FR : dept;
}

const RE_PDV = /<pdv\s+id="(\d+)"\s+latitude="([^"]*?)"\s+longitude="([^"]*?)"\s+cp="([^"]*?)"\s+pop="([^"]*?)"/;
const RE_PRIX = /<prix\s+nom="([^"]*?)"\s+id="(\d+)"\s+maj="([^"]*?)"\s+valeur="([^"]*?)"/;
const attr = (line, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(line)?.[1] ?? '';

/**
 * @param {Iterable<string>|AsyncIterable<string>} lines
 * @param {{ now?: Date }} [options]
 * @returns {Promise<{ stations: Map<number, object>, stats: { rejectedPrices: number, withoutPrice: number, closed: number, outOfStock: number } }>}
 *
 * Exclusion rules (see SPEC R4):
 *  - no plausible price at all → excluded (the feed's 206 "dead" stations);
 *  - <fermeture type="D"> already started, or type="T" currently active → excluded;
 *  - <rupture> currently active → that fuel is removed.
 * The feed of 30/11/2026 carries no <fermeture>/<rupture>; their handling
 * follows the documented attributes (type/debut/fin) and stays defensive.
 */
export async function parseFranceLines(lines, { now = new Date() } = {}) {
  const nowMs = now.getTime();
  const stations = new Map();
  const stats = { rejectedPrices: 0, withoutPrice: 0, closed: 0, outOfStock: 0 };
  let cur = null;

  for await (const line of lines) {
    const pdv = RE_PDV.exec(line);
    if (pdv) {
      const [, id, latRaw, lngRaw, cp, pop] = pdv;
      cur = {
        station: {
          id: parseInt(id, 10),
          lat: parseFloat(latRaw) / 100000,
          lng: parseFloat(lngRaw) / 100000,
          cp: cp.trim().padStart(5, '0'),
          addr: '',
          city: '',
          // pop="A" (autoroute) vs "R" (route) is the official road classification.
          // On French motorways fuel only exists inside a service area, so this
          // flag is exactly "aire d'autoroute". Deliberately no address-text
          // fallback — "Bretelle Est Autoroute A9" is *next to* an exit.
          hw: pop === 'A',
          fuels: {},
        },
        closed: false,
        ruptures: new Set(),
      };
      continue;
    }
    if (!cur) continue;
    const s = cur.station;

    const addr = /<adresse>(.*?)<\/adresse>/i.exec(line);
    if (addr) s.addr = decodeXMLEntities(addr[1].trim());
    const city = /<ville>(.*?)<\/ville>/i.exec(line);
    if (city) s.city = decodeXMLEntities(city[1].trim());
    if (/<horaires\s[^>]*automate-24-24="1"/i.test(line)) s.h24 = true;
    const service = /<service>(.*?)<\/service>/i.exec(line);
    if (service) (s.services ??= []).push(decodeXMLEntities(service[1].trim()));

    const prix = RE_PRIX.exec(line);
    if (prix) {
      const [, , fuelId, maj, valeur] = prix;
      const fuelName = FUEL_MAP[parseInt(fuelId, 10)];
      if (fuelName) {
        const p = parseFloat(valeur);
        if (isPlausiblePrice(p)) s.fuels[fuelName] = { p, d: formatDate(maj) };
        else stats.rejectedPrices++;
      }
    }

    if (/<fermeture\s/i.test(line)) {
      const type = attr(line, 'type').toUpperCase();
      const debut = attr(line, 'debut');
      const fin = attr(line, 'fin');
      const definitive = type === 'D' && isActive(debut, '', nowMs);
      const temporary = type !== 'D' && isActive(debut, fin, nowMs);
      if (definitive || temporary) cur.closed = true;
    }

    if (/<rupture\s/i.test(line) && isActive(attr(line, 'debut'), attr(line, 'fin'), nowMs)) {
      const fuelName = FUEL_MAP[parseInt(attr(line, 'id'), 10)] ?? attr(line, 'nom');
      if (fuelName) cur.ruptures.add(fuelName);
    }

    if (line.includes('</pdv>')) {
      for (const fuel of cur.ruptures) {
        if (s.fuels[fuel]) {
          delete s.fuels[fuel];
          stats.outOfStock++;
        }
      }
      if (cur.closed) stats.closed++;
      else if (Object.keys(s.fuels).length === 0) stats.withoutPrice++;
      else if (s.lat && s.lng) stations.set(s.id, s);
      cur = null;
    }
  }
  return { stations, stats };
}

/** Map<id, station> → { dept: Station[] } in the published shape. */
export function groupByDepartment(stations, brandMap = new Map()) {
  const groups = {};
  for (const station of stations.values()) {
    const dept = departmentOf(station);
    const entry = {
      id: station.id,
      lat: station.lat,
      lng: station.lng,
      addr: station.addr,
      city: station.city,
      cp: station.cp,
      fuels: station.fuels,
    };
    const brand = brandMap.get(station.id);
    if (brand) entry.brand = brand;
    if (station.h24) entry.h24 = true;
    if (station.hw) entry.hw = true;
    if (station.services && station.services.length > 0) entry.services = station.services;
    (groups[dept] ??= []).push(entry);
  }
  return groups;
}
