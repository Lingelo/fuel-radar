// Framing of a new searched position (SPEC R2): the position plus its nearest
// stations, so the map never opens empty when the stations are a few km away
// (Melgaço: nothing within 3 km, the nearest fresh prices across the Minho at
// 3.4-6.6 km, while a zoom-13 phone view spans about ±2.6 km).
// Runtime imports carry their .ts extension so node --test loads this file.
import { haversineKm } from './distance.ts';

export interface FitBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Stations kept in the frame: enough to compare, few enough to stay zoomed in. */
export const FIT_NEAREST = 3;

/**
 * Box holding `origin` and its `k` nearest points; null when there is no
 * point (the caller keeps its default view rather than zooming on nothing).
 */
export function nearestFitBox(
  origin: { lat: number; lng: number },
  points: readonly { lat: number; lng: number }[],
  k = FIT_NEAREST,
): FitBox | null {
  const nearest = points
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .map((p) => ({ p, d: haversineKm(origin.lat, origin.lng, p.lat, p.lng) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, Math.max(0, k));
  if (nearest.length === 0) return null;
  const box: FitBox = { south: origin.lat, west: origin.lng, north: origin.lat, east: origin.lng };
  for (const { p } of nearest) {
    box.south = Math.min(box.south, p.lat);
    box.north = Math.max(box.north, p.lat);
    box.west = Math.min(box.west, p.lng);
    box.east = Math.max(box.east, p.lng);
  }
  return box;
}
