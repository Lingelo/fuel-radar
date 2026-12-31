// Stations of the VISIBLE map area (SPEC D2, A6-A10, A13). After a search,
// panning from Bayonne to Spain showed nothing: only the radius around the
// searched position was ever loaded (report of 23/12/2026).
//
// Two sets live side by side on the map:
//   - the radius (lib/stationList.ts, SPEC R1 of 13/12): list, « Moins cher »,
//     colours of its pins, « N km ». Untouched: panning never changes the list.
//   - the view (this module): extra pins for the data files overlapping the
//     visible area, same filters, coloured against each other.
// Runtime imports carry their .ts extension so node --test loads this file.
import type { CountryCode, FuelType, Station } from '../types';
import { findOverlappingDepts, type DeptBbox } from './deptOverlap.ts';
import { haversineKm } from './distance.ts';
import { COUNTRIES, stationCountry } from './freshness.ts';
import { getPriceBounds, getPriceColor } from './priceColor.ts';

/**
 * Beyond this many data files in view, nothing new is loaded (« Zoomez… »):
 * 12 files ≈ 0.5 MB at the median file size (39 KB, C11).
 */
export const MAX_VIEWPORT_FILES = 12;

/** Visible area, in degrees (Leaflet's getBounds()). */
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export type ViewportPlan = { kind: 'files'; keys: string[] } | { kind: 'tooWide'; count: number };

/** Data files to load for a view; sorted, so the same view gives the same list. */
export function viewportPlan(index: DeptBbox, b: Bounds): ViewportPlan {
  if (![b.south, b.west, b.north, b.east].every(Number.isFinite)) return { kind: 'files', keys: [] };
  const keys = findOverlappingDepts(index, { minLat: b.south, maxLat: b.north, minLng: b.west, maxLng: b.east }).sort();
  return keys.length > MAX_VIEWPORT_FILES ? { kind: 'tooWide', count: keys.length } : { kind: 'files', keys };
}

/** Country of a data file: ES-20, PT-lisboa, else a French department. */
function zoneCountry(key: string): CountryCode {
  if (key.startsWith('ES-')) return 'ES';
  if (key.startsWith('PT-')) return 'PT';
  return 'FR';
}

/**
 * Countries on screen, for the « prices not refreshed » banner. The stations
 * inside the view decide: a zone's rectangle overflows the border (Navarre's
 * covers Saint-Jean-Pied-de-Port). The rectangles only answer when no station
 * can: none in the view (countryside), or `stations` null = not known for this
 * view (too wide, failed load). With no station in the view, the `previous`
 * countries still under a rectangle are kept, so the answer does not flip
 * between two villages near the border.
 */
export function visibleCountries(
  index: DeptBbox,
  b: Bounds,
  stations: readonly Pick<Station, 'id' | 'lat' | 'lng'>[] | null,
  previous: readonly CountryCode[] = [],
): CountryCode[] {
  const ordered = (found: readonly CountryCode[]) => COUNTRIES.filter((c) => found.includes(c));
  const inView = (stations ?? []).filter((s) => s.lat >= b.south && s.lat <= b.north && s.lng >= b.west && s.lng <= b.east);
  if (inView.length > 0) return ordered(inView.map((s) => stationCountry(s.id)));
  const zones = ordered(findOverlappingDepts(index, { minLat: b.south, maxLat: b.north, minLng: b.west, maxLng: b.east }).map(zoneCountry));
  const kept = stations ? zones.filter((c) => previous.includes(c)) : [];
  return kept.length > 0 ? kept : zones;
}

/** One data-file read (lib/data.ts readDepartment). */
export type FileRead =
  | { status: 'ok'; stations: Station[] }
  /** 404 / not JSON: a zone without station, not a failure. */
  | { status: 'absent' }
  /** Network failure; `cached` = last good copy, if any. */
  | { status: 'error'; cached: Station[] | null };

export interface LoadedFiles {
  stations: Station[];
  /** Files that could not be read and have no copy. */
  failed: string[];
  /** Files shown from their last good copy. */
  stale: string[];
}

/**
 * Reads every file (in parallel). A file has FAILED only when its read
 * failed AND no copy was cached (A9): a failure must say « failure », never
 * look like « no station ». A file shown from a copy is `stale`: its prices
 * are the last known ones, and that has to be said too (SPEC D4).
 */
export async function loadFiles(
  keys: readonly string[],
  readOne: (key: string) => Promise<FileRead>,
): Promise<LoadedFiles> {
  const reads = await Promise.all(
    keys.map((k) => readOne(k).catch((): FileRead => ({ status: 'error', cached: null }))),
  );
  const stations: Station[] = [];
  const failed: string[] = [];
  const stale: string[] = [];
  reads.forEach((r, i) => {
    if (r.status === 'ok') stations.push(...r.stations);
    else if (r.status === 'error') {
      if (r.cached) {
        stations.push(...r.cached);
        stale.push(keys[i]);
      } else failed.push(keys[i]);
    }
  });
  return { stations, failed, stale };
}

/** What a finished load is worth: complete, shown (partly) from copies, or incomplete. */
export type LoadOutcome = 'ok' | 'stale' | 'failed';

/** How the zone index was read; 'copy' = from its last good copy. */
export type IndexRead = 'ok' | 'copy' | 'failed';

/**
 * Outcome of a radius load. Without the zone index the zones around are
 * unknown, so the load has failed even when the fallback geocoding found one
 * department.
 */
export function loadOutcome(index: IndexRead, files: Pick<LoadedFiles, 'failed' | 'stale'>): LoadOutcome {
  if (index === 'failed' || files.failed.length > 0) return 'failed';
  return index === 'copy' || files.stale.length > 0 ? 'stale' : 'ok';
}

export interface ViewportPin {
  station: Station;
  price: number;
  /** km from the searched position; null without a position (A6). */
  distance: number | null;
  color: string;
}

export interface ViewportPinOptions {
  fuel: FuelType;
  /** Empty = every brand. */
  brands: ReadonlySet<string>;
  h24Only: boolean;
  origin: { lat: number; lng: number } | null;
  radiusKm: number;
  /** Ids of the radius set (already pinned with their radius colour). */
  excludeIds: ReadonlySet<number>;
}

/**
 * Pins of the view outside the radius: same filters as the list, coloured
 * against the other view pins. A station of the radius is never repeated
 * here — neither by id nor by distance (the radius set may still be loading).
 */
export function viewportPins(stations: readonly Station[], o: ViewportPinOptions): ViewportPin[] {
  const rows: Omit<ViewportPin, 'color'>[] = [];
  const seen = new Set<number>();
  for (const s of stations) {
    if (seen.has(s.id) || o.excludeIds.has(s.id)) continue;
    const fp = s.fuels[o.fuel];
    if (!fp || !Number.isFinite(fp.p)) continue;
    if (o.brands.size > 0 && !(s.brand && o.brands.has(s.brand))) continue;
    if (o.h24Only && s.h24 !== true) continue;
    const distance = o.origin ? haversineKm(o.origin.lat, o.origin.lng, s.lat, s.lng) : null;
    if (distance !== null && distance <= o.radiusKm) continue;
    seen.add(s.id);
    rows.push({ station: s, price: fp.p, distance });
  }
  const { pMin, pMax } = getPriceBounds(rows.map((r) => r.price));
  return rows.map((r) => ({ ...r, color: getPriceColor(r.price, pMin, pMax) }));
}

export type ViewportStatus = 'idle' | 'loading' | 'ready' | 'tooWide' | 'error';

export type MapStatusKind = 'viewportError' | 'loading' | 'stalePrices' | 'welcome' | 'tooWide' | 'noStationsFuel';

/**
 * The ONE status chip of the map (A10): they share the same spot, so they
 * are ranked instead of stacked. Without a position the welcome beats
 * « Zoomez » (first launch is at zoom 6, which is tooWide). The radius and
 * the view share the « failure » and « last known prices » chips; the latter
 * beats the welcome, which would hide it as long as there is no position.
 */
export function mapStatus(s: {
  viewport: ViewportStatus;
  /** Radius (or chargers) loading. */
  loading: boolean;
  hasLocation: boolean;
  noStationsForFuel: boolean;
  /** Pins of the view shown from copies. */
  viewportStale?: boolean;
  /** Last load of the fuel radius. */
  radius?: LoadOutcome;
  /** False in « Bornes » mode: the fuel radius is not on screen. */
  fuelMode?: boolean;
}): MapStatusKind | null {
  const radius = s.fuelMode === false ? 'ok' : (s.radius ?? 'ok');
  if (s.viewport === 'error' || radius === 'failed') return 'viewportError';
  if (s.loading || s.viewport === 'loading') return 'loading';
  if (s.viewportStale || radius === 'stale') return 'stalePrices';
  if (!s.hasLocation) return 'welcome';
  if (s.viewport === 'tooWide') return 'tooWide';
  if (s.noStationsForFuel) return 'noStationsFuel';
  return null;
}

/** Why a list shows nothing, for the desktop and the phone alike: « none » only when everything was read. */
export function emptyListReason(s: { hasLocation: boolean; loading: boolean; failed: boolean }): 'welcome' | 'loading' | 'failed' | 'none' {
  if (!s.hasLocation) return 'welcome';
  if (s.loading) return 'loading';
  return s.failed ? 'failed' : 'none';
}

/**
 * Message of the charging layer once loaded (SPEC D6). A partial failure is
 * said too: the nearest charger may be in the missing tile.
 */
export function chargerStatus(s: { loading: boolean; outcome: LoadOutcome; visible: number }): 'failed' | 'stale' | 'none' | null {
  if (s.loading) return null; // the map's own chip says « loading »
  if (s.outcome !== 'ok') return s.outcome;
  return s.visible === 0 ? 'none' : null;
}

/**
 * Automatic framing of a new position (SPEC D5): once its load is over, with
 * something to frame or nothing missing. A total failure holds it until
 * « Réessayer » brings the stations — unless the user has moved the map since:
 * it must not jump back.
 */
export function fitStep(s: { ready: boolean; failed: boolean; points: number; movedSinceFailure: boolean }): 'wait' | 'hold' | 'fit' | 'drop' {
  if (s.movedSinceFailure) return 'drop';
  if (!s.ready) return 'wait';
  return s.failed && s.points === 0 ? 'hold' : 'fit';
}

/**
 * A13: a pin of the view opens its station page; the page first looks in
 * the files already loaded (any key), and gets the file key for the history.
 */
export function findLoadedStation(
  files: Iterable<readonly [string, readonly Station[]]>,
  id: number,
): { station: Station; key: string } | null {
  for (const [key, stations] of files) {
    const station = stations.find((s) => s.id === id);
    if (station) return { station, key };
  }
  return null;
}
