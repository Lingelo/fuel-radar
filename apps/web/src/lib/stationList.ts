// Fuel station list of the map: ONE set of stations — those within the search
// radius around the searched position, filters applied — shared by the list,
// the « Moins cher » badge, the price colours and the « N km » label (SPEC R1).
// The visible map area never narrows it: a cheaper station just off-screen
// must not lose the badge to a dearer one in view (report of 12/12/2026).
// Runtime imports carry their .ts extension so node --test loads this file.
import type { FuelType, Station } from '../types';
import { haversineKm } from './distance.ts';
import { getPriceBounds, getPriceColor } from './priceColor.ts';

export interface PricedStation {
  station: Station;
  price: number;
  /** km from the searched position. */
  distance: number;
  color: string;
}

export interface StationListOptions {
  fuel: FuelType;
  /** Empty = every brand. */
  brands: ReadonlySet<string>;
  h24Only: boolean;
  origin: { lat: number; lng: number };
  radiusKm: number;
}

/**
 * Stations of the radius selling `fuel`, filtered, coloured against each
 * other, cheapest first (equal prices: nearest first).
 */
export function priceStations(stations: readonly Station[], o: StationListOptions): PricedStation[] {
  const rows: Omit<PricedStation, 'color'>[] = [];
  for (const s of stations) {
    const fp = s.fuels[o.fuel];
    if (!fp || !Number.isFinite(fp.p)) continue;
    if (o.brands.size > 0 && !(s.brand && o.brands.has(s.brand))) continue;
    if (o.h24Only && s.h24 !== true) continue;
    const distance = haversineKm(o.origin.lat, o.origin.lng, s.lat, s.lng);
    if (!(distance <= o.radiusKm)) continue;
    rows.push({ station: s, price: fp.p, distance });
  }
  const { pMin, pMax } = getPriceBounds(rows.map((r) => r.price));
  return rows
    .map((r) => ({ ...r, color: getPriceColor(r.price, pMin, pMax) }))
    .sort(byPrice);
}

function byPrice(a: PricedStation, b: PricedStation): number {
  return a.price - b.price || a.distance - b.distance;
}

/** List order: price (default) or distance, ties broken by the other key. */
export function sortStations(priced: readonly PricedStation[], sortBy: 'price' | 'distance'): PricedStation[] {
  if (sortBy === 'distance') return [...priced].sort((a, b) => a.distance - b.distance || a.price - b.price);
  return [...priced].sort(byPrice);
}

/**
 * Prices of ONE fuel at the stations within `radiusKm` of `origin`: the only
 * meaningful reference for that fuel's colour. Comparing the fuels of one
 * station (SPEC R5) painted the cheapest diesel of a Spanish town red because
 * diesel costs more than unleaded there.
 */
export function fuelReferencePrices(
  stations: readonly Station[],
  fuel: FuelType,
  origin: { lat: number; lng: number },
  radiusKm: number,
): number[] {
  const out: number[] = [];
  for (const s of stations) {
    const p = s.fuels[fuel]?.p;
    if (p === undefined || !Number.isFinite(p)) continue;
    if (haversineKm(origin.lat, origin.lng, s.lat, s.lng) <= radiusKm) out.push(p);
  }
  return out;
}

/** Colour of a price among same-fuel references; null (neutral) below 2 references. */
export function fuelPriceColor(price: number, references: readonly number[]): string | null {
  if (references.length < 2) return null;
  const { pMin, pMax } = getPriceBounds([...references]);
  return getPriceColor(price, pMin, pMax);
}

/** « Moins cher » of the whole radius: lowest price, nearest on a tie; null when empty. */
export function cheapestStationId(priced: readonly PricedStation[]): number | null {
  let best: PricedStation | null = null;
  for (const p of priced) if (!best || byPrice(p, best) < 0) best = p;
  return best?.station.id ?? null;
}
