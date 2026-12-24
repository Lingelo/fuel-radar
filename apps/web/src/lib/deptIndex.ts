import { createDataStore, dataOf, isRecord, type DataRead } from './dataFile';
import { boundingBox } from './department';
import { findOverlappingDepts, type DeptBbox } from './deptOverlap';

export { findOverlappingDepts, type DeptBbox };

/**
 * Read once per session: the zones hardly ever change. The file always
 * exists, so its absence is a failure — otherwise a whole country would look
 * empty (SPEC D1).
 */
const indexFile = createDataStore<DeptBbox>({
  url: (name) => `${import.meta.env.BASE_URL}data/${name}`,
  isValid: isRecord,
  alwaysExists: true,
});

/** The zone index: read, or failed — with the last good copy, if any. */
export const readDeptBbox = (): Promise<DataRead<DeptBbox>> => indexFile.read('dept-bbox.json');

export async function fetchDeptBbox(): Promise<DeptBbox | null> {
  return dataOf(await readDeptBbox());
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
