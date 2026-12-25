import { createDataStore, dataOf, isList, isRecord, type DataRead } from './dataFile';
import { boundingBox } from './department';
import { findOverlappingDepts } from './deptIndex';
import { evNetworkOfStation } from './evNetworks';
import { isFreeNow } from './evFreeNow';
import type { LoadOutcome } from './viewportStations';
import type { CountryCode, EvConnector, EvMeta, EvMinKw, EvNetwork, EvSource, EvStation } from '../types';

/*
 * Same reading rule and copies as the station files (lib/dataFile.ts).
 * Nothing here runs until the user turns the charging layer on.
 */
const url = (key: string) => `${import.meta.env.BASE_URL}data/ev/${key}.json`;
const init: RequestInit = { cache: 'no-cache' };
/** It lists the tiles: without it nothing is known, so its absence is a failure too. */
const metaFile = createDataStore<EvMeta>({
  url,
  isValid: (body) => isRecord(body) && isRecord((body as Partial<EvMeta>).countries),
  init,
  alwaysExists: true,
});
const tiles = createDataStore<EvStation[]>({ url, isValid: isList, init });

export function invalidateEv(): void {
  metaFile.invalidate();
  tiles.invalidate();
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

export interface EvAround {
  meta: EvMeta | null;
  stations: EvStation[];
  /** 'failed' = a tile (or the tile list) is missing; 'stale' = part of it comes from copies (SPEC D6). */
  outcome: LoadOutcome;
}

export async function fetchEvAround(lat: number, lng: number, radiusKm: number): Promise<EvAround> {
  const metaRead = await metaFile.read('meta');
  const meta = dataOf(metaRead);
  if (!meta) return { meta: null, stations: [], outcome: 'failed' };
  const tileReads = await Promise.all(tilesAround(meta, lat, lng, radiusKm).map(([c, k]) => tiles.read(`${c}/${k}`)));
  const reads: DataRead<unknown>[] = [metaRead, ...tileReads];
  const errors = reads.filter((r) => r.status === 'error');
  return {
    meta,
    stations: tileReads.flatMap((r) => dataOf(r) ?? []),
    outcome: errors.some((r) => r.cached === null) ? 'failed' : errors.length > 0 ? 'stale' : 'ok',
  };
}

export {
  EV_AVAILABILITY_FRESH_MS,
  EV_FREE_NOW_MAX_AGE_MS,
  evAvailabilityFreshness,
  isFreeNow,
  evFreeNowState,
  type EvAvailabilityFreshness,
  type EvFreeNowState,
} from './evFreeNow';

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
    const key = evNetworkOfStation(s)?.key;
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


