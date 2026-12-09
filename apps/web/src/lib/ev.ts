import { boundingBox } from './department';
import { findOverlappingDepts } from './deptIndex';
import { evNetworkOf } from './evNetworks';
import type { CountryCode, EvConnector, EvMeta, EvMinKw, EvNetwork, EvSource, EvStation } from '../types';

const BASE = import.meta.env.BASE_URL;
const NO_CACHE: RequestInit = { cache: 'no-cache' };

/** Readings older than this are shown as old (the robot runs about every 2 h). */
export const EV_READING_OLD_MS = 6 * 3600_000;

/*
 * Same caching policy as lib/data.ts: a generation counter instead of a
 * clear, and the last good copy is served when the network fails. Nothing
 * here runs until the user turns the charging layer on.
 */
let gen = 0;
let metaPromise: Promise<EvMeta | null> | null = null;
let lastMeta: EvMeta | null = null;
const tileCache = new Map<string, { gen: number; data: EvStation[] }>();

export function invalidateEv(): void {
  gen += 1;
  metaPromise = null;
}

async function fetchJson<T>(path: string): Promise<T | null> {
  const res = await fetch(`${BASE}data/ev/${path}`, NO_CACHE);
  if (!res.ok) return null;
  if (!(res.headers.get('content-type') ?? '').includes('json')) return null;
  return (await res.json()) as T;
}

export function fetchEvMeta(): Promise<EvMeta | null> {
  if (!metaPromise) {
    metaPromise = fetchJson<EvMeta>('meta.json')
      .then((m) => (lastMeta = m && m.countries ? m : lastMeta))
      .catch(() => {
        metaPromise = null;
        return lastMeta;
      });
  }
  return metaPromise;
}

async function fetchTile(country: CountryCode, key: string): Promise<EvStation[]> {
  const id = `${country}/${key}`;
  const hit = tileCache.get(id);
  if (hit && hit.gen === gen) return hit.data;
  try {
    const data = (await fetchJson<EvStation[]>(`${country}/${key}.json`)) ?? [];
    tileCache.set(id, { gen, data });
    return data;
  } catch {
    return hit?.data ?? [];
  }
}

/** Tiles (per country) whose station bbox overlaps the search circle. */
export function tilesAround(meta: EvMeta, lat: number, lng: number, radiusKm: number): [CountryCode, string][] {
  const target = boundingBox(lat, lng, radiusKm);
  const out: [CountryCode, string][] = [];
  for (const [country, m] of Object.entries(meta.countries) as [CountryCode, EvMeta['countries'][CountryCode]][]) {
    if (!m?.tiles) continue;
    for (const key of findOverlappingDepts(m.tiles, target)) out.push([country, key]);
  }
  return out;
}

export async function fetchEvAround(lat: number, lng: number, radiusKm: number): Promise<{ meta: EvMeta | null; stations: EvStation[] }> {
  const meta = await fetchEvMeta();
  if (!meta) return { meta: null, stations: [] };
  const lists = await Promise.all(tilesAround(meta, lat, lng, radiusKm).map(([c, k]) => fetchTile(c, k)));
  return { meta, stations: lists.flat() };
}

/**
 * « Libre maintenant » : at least one free point in a reading younger than
 * this when the map is shown. Same bound as the robot's own cut-off (3 h):
 * with a refresh every ~2 h, a stricter bound would empty the filter between
 * two runs.
 */
export const EV_FREE_NOW_MAX_AGE_MS = 3 * 3600_000;

export function isFreeNow(s: EvStation, now: number): boolean {
  if (!s.av || s.av.f <= 0) return false;
  const t = Date.parse(s.av.t);
  return Number.isFinite(t) && now - t <= EV_FREE_NOW_MAX_AGE_MS && t <= now + 5 * 60_000;
}

export const EV_CONNECTOR_LABEL: Record<EvConnector, string> = { ccs: 'CCS', t2: 'Type 2', chademo: 'CHAdeMO' };

export interface EvFilterValues {
  network: EvNetwork;
  minKw: EvMinKw;
  operators: readonly string[];
  freeNow: boolean;
  connectors: readonly EvConnector[];
}

export function matchesEvFilters(s: EvStation, f: EvFilterValues, now: number): boolean {
  if (s.kw < f.minKw) return false;
  if (f.network === 'tesla' && s.tesla !== true) return false;
  if (f.network === 'others' && s.tesla === true) return false;
  if (f.connectors.length > 0 && !f.connectors.some((c) => s.c?.includes(c))) return false;
  if (f.operators.length > 0) {
    const key = evNetworkOf(s.op)?.key;
    if (!key || !f.operators.includes(key)) return false;
  }
  if (f.freeNow && !isFreeNow(s, now)) return false;
  return true;
}

export function evCountryOf(s: EvStation): CountryCode {
  const c = s.id.slice(0, 2);
  return c === 'ES' || c === 'PT' ? c : 'FR';
}

export function evSourceOf(meta: EvMeta | null, s: EvStation): EvSource | null {
  return meta?.countries[evCountryOf(s)]?.source ?? null;
}

const SHORT_SOURCE: Record<CountryCode, string> = { FR: 'IRVE', ES: 'DGT/MITERD', PT: '© OpenStreetMap contributors' };
/** Short licence label on the map (one line at 375 px); full name in the link title. */
const SHORT_LICENCE: Record<string, string> = { 'Licence Ouverte 2.0': 'LO 2.0' };

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Map attribution while the layer is shown: one link + licence per country
 * whose stations are loaded around the user (all three would wrap on three
 * lines at 375 px). The full list stays in Settings → sources.
 */
export function evAttributionHtml(meta: EvMeta | null, prefix: string, shown: ReadonlySet<CountryCode>): string {
  if (!meta || shown.size === 0) return '';
  const parts = (['FR', 'ES', 'PT'] as const)
    .filter((c) => shown.has(c))
    .map((c) => meta.countries[c])
    .filter((m): m is NonNullable<typeof m> => !!m && m.status !== 'missing' && !!m.source)
    .map((m) => `<a href="${escapeHtml(m.source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(SHORT_SOURCE[m.country] ?? m.source.name)}</a> (<a href="${escapeHtml(m.source.licenceUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(m.source.licence)}">${escapeHtml(SHORT_LICENCE[m.source.licence] ?? m.source.licence)}</a>)`);
  return parts.length ? `${escapeHtml(prefix)} ${parts.join(' · ')}` : '';
}

/** Price with as many decimals as published (2 to 4), never rounded away. */
export function formatEvPrice(v: number, localeTag: string): string {
  return new Intl.NumberFormat(localeTag, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);
}

/** Power tier colour shared by pins and the station card. */
export function evColor(s: Pick<EvStation, 'kw' | 'tesla'>): string {
  if (s.tesla) return '#e31937';
  if (s.kw >= 250) return '#a855f7';
  if (s.kw >= 150) return '#14b8a6';
  return '#3b82f6';
}

/** 'free' | 'busy' | 'down' | null (not published) — for the pin dot. */
export function evAvailabilityLevel(s: EvStation): 'free' | 'busy' | 'down' | null {
  if (!s.av) return null;
  if (s.av.f > 0) return 'free';
  if (s.av.o > 0) return 'busy';
  if (s.av.x > 0) return 'down';
  return null;
}
