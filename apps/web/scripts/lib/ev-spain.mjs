/**
 * Spain: charging points published by the DGT on the National Access Point
 * (data owner MITERD), DATEX II v3 EnergyInfrastructureTablePublication,
 * CC BY 4.0, refreshed every 24 h. The feed carries neither tariffs nor
 * status: no price, no availability for Spain.
 *
 * The 84 MB XML is streamed and cut at each </egi:energyInfrastructureSite>;
 * each site block is read with targeted regexes (no XML dependency).
 */

import { createReadStream } from 'node:fs';
import { compactStation, inCountry, normalizeHours, normalizeKw, roundCoord, sortConnectors } from './ev-model.mjs';

export const ES_DATEX_URL = 'https://nap.dgt.es/datex2/v3/miterd/EnergyInfrastructureTablePublication/electrolineras.xml';

const SITE_END = '</egi:energyInfrastructureSite>';
const CONNECTOR_MAP = { iec62196t2combo: 'ccs', iec62196t2: 't2', chademo: 'chademo' };
const DAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];

function decode(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function first(re, s) {
  const m = re.exec(s);
  return m ? decode(m[1]) : '';
}

const OSM_DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/**
 * "Jueves (08:30 - 17:30) Lunes (00:00 - 23:59) …" (days in any order) →
 * '24/7' when the seven days are covered all day, otherwise the
 * opening_hours-like form used by the French feed ("Mo 00:00-23:59, Tu-Sa
 * 08:30-17:30, Su 00:00-23:59"). Unrecognised labels are kept as published.
 */
export function spanishHours(label) {
  const s = decode(label);
  if (!s) return undefined;
  const norm = s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const ranges = new Array(7).fill(null);
  for (const m of norm.matchAll(/([a-z]+) \((\d{2}:\d{2}) - (\d{2}:\d{2})\)/g)) {
    const d = DAYS.indexOf(m[1]);
    if (d === -1) return normalizeHours(s);
    ranges[d] = `${m[2]}-${m[3]}`;
  }
  if (ranges.every((r) => r && /^00:00-23:5\d$/.test(r))) return '24/7';
  if (ranges.every((r) => r === null)) return normalizeHours(s);
  const parts = [];
  for (let i = 0; i < 7; ) {
    let j = i;
    while (j + 1 < 7 && ranges[j + 1] === ranges[i]) j++;
    if (ranges[i]) parts.push(`${OSM_DAYS[i]}${j > i ? `-${OSM_DAYS[j]}` : ''} ${ranges[i]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/** INE-style municipality names put the article last: "Palmas de Gran Canaria, Las". */
export function spanishCity(raw) {
  const m = /^(.+), (L'|La|Las|Los|El|Els|Les|Lo|O|A|Os|As)$/.exec(decode(raw));
  if (!m) return decode(raw);
  return m[2].endsWith("'") ? `${m[2]}${m[1]}` : `${m[2]} ${m[1]}`;
}

/** One <egi:energyInfrastructureSite> block → raw site (all points), or null. */
export function parseDatexSite(block) {
  const id = first(/<egi:energyInfrastructureSite\b[^>]*\bid="([^"]*)"/, block);
  if (!id) return null;
  const lat = Number(first(/<loc:latitude>([^<]*)<\/loc:latitude>/, block));
  const lng = Number(first(/<loc:longitude>([^<]*)<\/loc:longitude>/, block));
  const operatorBlock = /<fac:operator\b[\s\S]*?<\/fac:operator>/.exec(block)?.[0] ?? '';
  const points = [];
  for (const rp of block.split('<egi:refillPoint').slice(1)) {
    const connectors = [];
    for (const c of rp.split('<egi:connector>').slice(1)) {
      connectors.push({
        type: first(/<egi:connectorType>([^<]*)<\/egi:connectorType>/, c).toLowerCase(),
        watts: Number(first(/<egi:maxPowerAtSocket>([^<]*)<\/egi:maxPowerAtSocket>/, c)),
      });
    }
    points.push({ connectors });
  }
  return {
    id,
    name: first(/<fac:name>\s*<com:values>\s*<com:value[^>]*>([^<]*)<\/com:value>/, block),
    lastUpdated: first(/<fac:lastUpdated>([^<]*)<\/fac:lastUpdated>/, block),
    hours: first(/<fac:label>([^<]*)<\/fac:label>/, block),
    addr: first(/<com:value[^>]*>Direcci[oó]n: ([^<]*)<\/com:value>/, block),
    city: first(/<com:value[^>]*>Municipio: ([^<]*)<\/com:value>/, block),
    operator: first(/<com:value[^>]*>([^<]*)<\/com:value>/, operatorBlock),
    lat,
    lng,
    points,
  };
}

/** Raw site → published fast station, or `{ skip }`. Power is in watts in DATEX II. */
export function spainStation(site) {
  let kw = 0;
  let n = 0;
  let implausible = 0;
  const c = new Set();
  for (const p of site.points) {
    const watts = Math.max(0, ...p.connectors.map((x) => (Number.isFinite(x.watts) ? x.watts : 0)));
    const power = normalizeKw(watts / 1000);
    if (power.skip) {
      if (power.skip === 'implausible') implausible++;
      continue;
    }
    n++;
    kw = Math.max(kw, power.kw);
    for (const x of p.connectors) if (CONNECTOR_MAP[x.type]) c.add(CONNECTOR_MAP[x.type]);
  }
  if (n === 0) return { skip: implausible > 0 ? 'implausible' : 'slow' };
  if (!inCountry('ES', site.lat, site.lng)) return { skip: 'outOfBounds' };
  return {
    station: compactStation({
      id: `ES:${site.id}`,
      lat: roundCoord(site.lat),
      lng: roundCoord(site.lng),
      name: site.name,
      op: site.operator,
      addr: site.addr,
      city: spanishCity(site.city),
      kw,
      n,
      c: sortConnectors(c),
      h: spanishHours(site.hours),
      tesla: /tesla/i.test(site.operator) || undefined,
    }),
  };
}

export function createSpainBuilder() {
  const stations = [];
  const seen = new Set();
  const stats = { sites: 0, slow: 0, implausiblePower: 0, outOfBounds: 0, duplicateSites: 0, unparsable: 0 };
  return {
    stats,
    addBlock(block) {
      const site = parseDatexSite(block);
      if (!site) { stats.unparsable++; return; }
      stats.sites++;
      if (seen.has(site.id)) { stats.duplicateSites++; return; }
      seen.add(site.id);
      const r = spainStation(site);
      if (r.skip === 'slow') stats.slow++;
      else if (r.skip === 'implausible') stats.implausiblePower++;
      else if (r.skip === 'outOfBounds') stats.outOfBounds++;
      else stations.push(r.station);
    },
    finish() {
      return { stations, stats: { ...stats, stations: stations.length, withAvailability: 0 } };
    },
  };
}

/** Feed a DATEX text chunk by chunk; calls `onSite(block)` for every complete site. */
export function createDatexSplitter(onSite) {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      let end;
      while ((end = buf.indexOf(SITE_END)) !== -1) {
        const start = buf.lastIndexOf('<egi:energyInfrastructureSite', end);
        if (start !== -1) onSite(buf.slice(start, end + SITE_END.length));
        buf = buf.slice(end + SITE_END.length);
      }
    },
    end() {
      if (buf.includes('<egi:energyInfrastructureSite ')) throw new Error('DATEX feed ends inside a site (truncated file?)');
      if (!/<\/d2:payload>\s*$/.test(buf)) throw new Error('DATEX feed has no closing </d2:payload> (truncated file?)');
    },
  };
}

export async function readDatexFile(path, onSite, { signal } = {}) {
  const splitter = createDatexSplitter(onSite);
  const stream = createReadStream(path, { encoding: 'utf8', highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    if (signal?.aborted) {
      stream.destroy();
      throw signal.reason;
    }
    splitter.push(chunk);
  }
  splitter.end();
}
