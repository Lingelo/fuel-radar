import { createDataStore, dataOf, isRecord, type DataRead, type Shape } from './dataFile';
import { boundingBox } from './department';
import { findOverlappingDepts, type DeptBbox } from './deptOverlap';
import type { IndexRead } from './viewportStations';

export { findOverlappingDepts, type DeptBbox };

/**
 * Kept for the whole session, so checked down to its values: a maintenance
 * answer in valid JSON would otherwise leave the map empty without a word.
 */
const isIndex: Shape = (body) => {
  if (!isRecord(body)) return false;
  const zones = Object.values(body as Record<string, unknown>);
  return zones.length > 0 && zones.every((z) => Array.isArray(z) && z.length === 4 && z.every(Number.isFinite));
};

/**
 * Read once per session: the zones hardly ever change. The file always
 * exists, so its absence is a failure — otherwise a whole country would look
 * empty (SPEC D1).
 */
const indexFile = createDataStore<DeptBbox>({
  url: (name) => `${import.meta.env.BASE_URL}data/${name}`,
  isValid: isIndex,
  alwaysExists: true,
});

/** The zone index: read, or failed — with the last good copy, if any. */
export const readDeptBbox = (): Promise<DataRead<DeptBbox>> => indexFile.read('dept-bbox.json');

/**
 * Dept codes (French departments + ES/PT pseudo-departments) whose station
 * bbox overlaps a circle of radiusKm around a point. `index: 'failed'` = no
 * index at all: `keys` is then empty for want of an answer, not of zones.
 */
export async function zonesAround(lat: number, lng: number, radiusKm: number): Promise<{ keys: string[]; index: IndexRead }> {
  const read = await readDeptBbox();
  const bbox = dataOf(read);
  if (!bbox) return { keys: [], index: 'failed' };
  return { keys: findOverlappingDepts(bbox, boundingBox(lat, lng, radiusKm)), index: read.status === 'ok' ? 'ok' : 'copy' };
}
