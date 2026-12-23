// Rectangle overlap over the data-file index (dept-bbox.json, EV tile
// indexes). Split out of deptIndex.ts, which reads import.meta.env at load
// time: this one has no imports, so node --test loads it (viewport tests).

/** [minLat, maxLat, minLng, maxLng] per department code. */
export type DeptBbox = Record<string, [number, number, number, number]>;

/** Returns dept codes whose station bbox overlaps a target bounding box. */
export function findOverlappingDepts(
  index: DeptBbox,
  target: { minLat: number; maxLat: number; minLng: number; maxLng: number },
): string[] {
  const out: string[] = [];
  for (const [dept, bb] of Object.entries(index)) {
    const [minLat, maxLat, minLng, maxLng] = bb;
    const overlaps =
      maxLat >= target.minLat &&
      minLat <= target.maxLat &&
      maxLng >= target.minLng &&
      minLng <= target.maxLng;
    if (overlaps) out.push(dept);
  }
  return out;
}
