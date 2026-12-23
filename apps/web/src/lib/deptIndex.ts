import { boundingBox } from './department';
import { findOverlappingDepts, type DeptBbox } from './deptOverlap';

export { findOverlappingDepts, type DeptBbox };

const BASE = import.meta.env.BASE_URL;

let promise: Promise<DeptBbox | null> | null = null;

export async function fetchDeptBbox(): Promise<DeptBbox | null> {
  if (!promise) {
    promise = (async () => {
      try {
        const res = await fetch(`${BASE}data/dept-bbox.json`);
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('json')) return null;
        return (await res.json()) as DeptBbox;
      } catch {
        return null;
      }
    })().then((index) => {
      // A failed read is not kept: the next call (« Réessayer », SPEC A9) asks again.
      if (!index) promise = null;
      return index;
    });
  }
  return promise;
}

/**
 * Dept codes (French departments + ES/PT pseudo-departments) whose
 * station bbox overlaps a circle of radiusKm around a point. Returns null
 * when the index could not be loaded (caller should fall back).
 */
export async function deptsAround(
  lat: number,
  lng: number,
  radiusKm: number,
): Promise<string[] | null> {
  const index = await fetchDeptBbox();
  if (!index) return null;
  return findOverlappingDepts(index, boundingBox(lat, lng, radiusKm));
}
