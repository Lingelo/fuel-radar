// Charging stations published twice for one site (SPEC R4), merged in the app
// after the tiles are loaded — the tile contract and ev/FR/points.json stay
// untouched. Seen on 12/12/2026: Ionity under two id families (`FRIONE…`, one
// point, no availability, and `FRIOYP…`), « Carrefour Energies » (price, no
// availability) and « Carrefour Energies by Allego » (availability, no price)
// 3-136 m apart, Driveco sites split by power under two ids at 0 m.
// Runtime imports carry their .ts extension so node --test loads this file.
import type { EvAvailability, EvConnector, EvStation } from '../types';
import { haversineKm } from './distance.ts';
import { evNetworkOfStation } from './evNetworks.ts';

/** Beyond this, two records are two sites (Hastingues Nord / Sud: 69 m, distinct). */
export const EV_DEDUPE_MAX_M = 150;
/** Within this, same network = same site whatever the names (`FRIONE` records are mislabelled). */
export const EV_DEDUPE_SAME_POINT_M = 20;

const DIRECTIONS = new Set(['nord', 'sud', 'est', 'ouest']);
// Words that name the network, the legal form or the kind of place, not the site.
const NOISE = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'sur', 's', 'a', 'aux', 'en', 'by', 'the',
  'gmbh', 'sas', 'sa', 'france', 'energies', 'energie', 'station', 'stations', 'recharge', 'borne',
  'bornes', 'fast', 'express', 'hpc', 'supercharger', 'superchargeur', 'market', 'hyper', 'super',
  'contact', 'city', 'aire', 'centre', 'commercial',
]);

// Heavy-vehicle areas (« Trucks Only », « Truck Charging Station », « … PL »):
// another site than the car area next door, whose points cars cannot use.
const TRUCK = new Set(['truck', 'trucks', 'camion', 'camions', 'lourds']);

function tokens(text: string, network: string): { words: Set<string>; dirs: Set<string>; truck: boolean } {
  const words = new Set<string>();
  const dirs = new Set<string>();
  const skip = new Set(network.split('-'));
  const norm = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const raw = norm.split(/[^a-z0-9]+/).filter(Boolean);
  const truck = raw.some((w) => TRUCK.has(w)) || raw[raw.length - 1] === 'pl';
  for (let w of raw) {
    if (!w) continue;
    if (w === 'st') w = 'saint';
    else if (w === 'ste') w = 'sainte';
    if (DIRECTIONS.has(w)) dirs.add(w);
    else if (!NOISE.has(w) && !skip.has(w)) words.add(w);
  }
  return { words, dirs, truck };
}

const subset = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));

function priceKey(s: EvStation): string {
  return s.price ? JSON.stringify(s.price) : s.tar ? JSON.stringify(s.tar) : '';
}

interface Item {
  s: EvStation;
  net: string;
  words: Set<string>;
  dirs: Set<string>;
  truck: boolean;
}

/** Same site? Same network, close, no opposite carriageway, names or position agree, prices compatible. */
function sameSite(a: Item, b: Item): boolean {
  if (a.net !== b.net) return false;
  const m = haversineKm(a.s.lat, a.s.lng, b.s.lat, b.s.lng) * 1000;
  if (!(m <= EV_DEDUPE_MAX_M)) return false;
  if (a.dirs.size > 0 && b.dirs.size > 0 && !subset(a.dirs, b.dirs)) return false;
  if (a.truck !== b.truck) return false;
  const pa = priceKey(a.s);
  const pb = priceKey(b.s);
  if (pa && pb && pa !== pb) return false;
  if (m <= EV_DEDUPE_SAME_POINT_M) return true;
  if (a.words.size === 0 || b.words.size === 0) return true;
  // Same words in another order = the other carriageway (« Avia Volt Comminges
  // Toulouse-Bayonne » / « … Bayonne-Toulouse », 107 m apart on the A64).
  if (a.words.size > 1 && a.words.size === b.words.size && subset(a.words, b.words) && [...a.words].join(' ') !== [...b.words].join(' ')) return false;
  return subset(a.words, b.words) || subset(b.words, a.words);
}

/**
 * Id family: AFIREV operator code + record kind (« FR:FRDRVP… » → « FRDRVP »,
 * « FR:FRS81E… » → « FRS81E »). Within a family the published charge points
 * have distinct ids, so their counts add up; two families (FRIONE / FRIOYP,
 * FRALLP / FREVCP) may list the same points twice, so they do not.
 */
const idFamily = (id: string) => id.replace(/^[A-Z]{2}:/, '').slice(0, 6);

function bucket<T>(list: readonly T[], key: (t: T) => string | number): T[][] {
  const m = new Map<string | number, T[]>();
  for (const t of list) {
    const k = key(t);
    const l = m.get(k);
    if (l) l.push(t);
    else m.set(k, [t]);
  }
  return [...m.values()];
}

const points = (list: readonly Pick<EvStation, 'n'>[]) => list.reduce((t, s) => t + s.n, 0);
const hasAv = (list: readonly Pick<EvStation, 'av'>[]) => Number(list.some((s) => s.av));

/**
 * Records whose points are counted for the merged site (n = sum of their n).
 * Measured on the FR tiles of 12/12/2026:
 * - one id per point (Le Plein Tarnais `FRS81E…`, E.Leclerc Ares: 24 ids
 *   at n = 1) → those records add up;
 * - one site split by power (Driveco 150 kW n = 4 + 50 kW n = 2) → powers add up;
 * - same power, one operator, distinct names (Sowatt « ABB T360 HyperU
 *   Rumilly 1 / 2 / 3 », 2 points each) → distinct chargers, they add up;
 * - same power and same name, several points per record (Bump
 *   `FRBMPP740946P` and `…P5001…`: 4 + 4 at 240 kW), or two legal entities
 *   (Eranovum S.L. / France SAS) → the same points published twice: the
 *   largest only (under-count rather than double);
 * - two id families (`FRIONE` / `FRIOYP`, `FRALLP` / `FREVCP`) → the family
 *   with the most points, never a sum across families.
 */
export function countedRecords<T extends Pick<EvStation, 'id' | 'n' | 'kw' | 'av' | 'op' | 'name'>>(group: readonly T[]): T[] {
  const best = (lists: T[][]) => lists.sort((a, b) => points(b) - points(a) || hasAv(b) - hasAv(a))[0];
  const sameName = (same: T[]) => {
    const singles = same.filter((s) => s.n <= 1);
    const largest = same.filter((s) => s.n > 1).sort((a, b) => b.n - a.n || hasAv([b]) - hasAv([a]))[0];
    return largest && largest.n > points(singles) ? [largest] : singles;
  };
  const key = (t: string | undefined) => (t ?? '').trim().toLowerCase();
  const families = bucket(group, (s) => idFamily(s.id)).map((family) =>
    bucket(family, (s) => s.kw).flatMap((samePower) =>
      best(bucket(samePower, (s) => key(s.op)).map((sameOp) => bucket(sameOp, (s) => key(s.name)).flatMap(sameName))),
    ),
  );
  return best(families);
}

const CONNECTOR_ORDER: EvConnector[] = ['ccs', 't2', 'chademo'];

function merge(group: EvStation[]): EvStation {
  // Survivor: the record users can act on — with availability, then most points.
  const survivor = [...group].sort((a, b) => Number(!!b.av) - Number(!!a.av) || b.n - a.n || a.id.localeCompare(b.id))[0];
  const others = group.filter((s) => s !== survivor);
  const counted = countedRecords(group);
  const out: EvStation = { ...survivor };
  out.kw = Math.max(...group.map((s) => s.kw));
  out.n = points(counted);
  const c = new Set(group.flatMap((s) => s.c ?? []));
  if (c.size > 0) out.c = CONNECTOR_ORDER.filter((k) => c.has(k));
  for (const k of ['h', 'acc', 'addr', 'city'] as const) {
    if (out[k] === undefined || out[k] === '') {
      const v = others.find((s) => s[k] !== undefined && s[k] !== '')?.[k];
      if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (group.some((s) => s.tesla)) out.tesla = true;
  if (!out.price && !out.tar) {
    const priced = others.find((s) => s.price || s.tar);
    if (priced?.price) out.price = priced.price;
    if (priced?.tar) out.tar = priced.tar;
  }
  // Availability of the counted records, else any published one.
  const avs = counted.map((s) => s.av).filter((a): a is EvAvailability => !!a);
  if (avs.length > 1) {
    // Oldest reading of the merged points, like the robot does per station.
    const oldest = avs.reduce((a, b) => (Date.parse(a.t) <= Date.parse(b.t) ? a : b));
    out.av = {
      f: avs.reduce((t, a) => t + a.f, 0),
      o: avs.reduce((t, a) => t + a.o, 0),
      x: avs.reduce((t, a) => t + a.x, 0),
      u: avs.reduce((t, a) => t + a.u, 0),
      t: oldest.t,
    };
  } else if (avs.length === 1) {
    out.av = avs[0];
  } else if (!out.av) {
    const any = group.find((s) => s.av)?.av;
    if (any) out.av = any;
  }
  return out;
}

/**
 * eMI3 ids of the French source only (« FR:FRDRV… », also « FR:ESZUN… »,
 * « FR:DKMON… » for foreign operators): the duplicates were seen there. ES
 * records are registry entries, one per charger (Endesa X Way: two serial
 * numbers 3 m apart), PT records are OSM objects and ids synthesised from a
 * name (« FR:SCALA PERPIGNAN@… ») carry no operator: the id family means
 * nothing for them, so merging would under-count points — measured on
 * 13/12/2026, 242 ES and 16 PT records would have been merged.
 */
const dedupable = (s: EvStation) => /^FR:[A-Z]{2}[A-Z0-9]{4,}$/.test(s.id);

/**
 * Merge records of one site (see sameSite); order of the input kept for the
 * survivors. Stations without an identified network, and non-AFIREV ids, are
 * never merged.
 */
export function dedupeEvStations(stations: readonly EvStation[]): EvStation[] {
  return groupEvStations(stations).map((g) => (g.length === 1 ? stations[g[0]] : merge(g.map((k) => stations[k]))));
}

/** Indexes of the records of each site, in input order (exported for audits and tests). */
export function groupEvStations(stations: readonly EvStation[]): number[][] {
  const items: Item[] = stations.map((s) => {
    const net = !dedupable(s) ? '' : s.tesla ? 'tesla' : evNetworkOfStation(s)?.key ?? '';
    return { s, net, ...tokens(s.name || s.op || '', net) };
  });
  // Grid of ~200 m cells: candidates are in the 3 × 3 neighbourhood.
  const cell = (lat: number, lng: number) => `${Math.floor(lat * 500)}_${Math.floor(lng * 500)}`;
  const grid = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (!it.net || !Number.isFinite(it.s.lat) || !Number.isFinite(it.s.lng)) return;
    const k = cell(it.s.lat, it.s.lng);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const pairs: [number, number, number][] = [];
  items.forEach((it, i) => {
    if (!it.net || !Number.isFinite(it.s.lat) || !Number.isFinite(it.s.lng)) return;
    const la = Math.floor(it.s.lat * 500);
    const ln = Math.floor(it.s.lng * 500);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(`${la + dy}_${ln + dx}`) ?? []) {
          if (j <= i || !sameSite(it, items[j])) continue;
          pairs.push([haversineKm(it.s.lat, it.s.lng, items[j].s.lat, items[j].s.lng), i, j]);
        }
      }
    }
  });
  if (pairs.length === 0) return stations.map((_, i) => [i]);
  // Greedy, closest pairs first; two groups join only if EVERY cross pair is the same site.
  pairs.sort((a, b) => a[0] - b[0]);
  const groupOf = items.map((_, i) => [i]);
  for (const [, i, j] of pairs) {
    const gi = groupOf[i];
    const gj = groupOf[j];
    if (gi === gj) continue;
    if (!gi.every((a) => gj.every((b) => sameSite(items[a], items[b])))) continue;
    gi.push(...gj);
    for (const k of gj) groupOf[k] = gi;
  }
  const out: number[][] = [];
  const emitted = new Set<number[]>();
  items.forEach((_, i) => {
    const g = groupOf[i];
    if (emitted.has(g)) return;
    emitted.add(g);
    out.push([...g].sort((a, b) => a - b));
  });
  return out;
}
