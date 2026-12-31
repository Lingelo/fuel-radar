import { useCallback, useEffect, useRef, useState } from 'react';
import { readDepartment } from '../lib/data';
import { dataOf } from '../lib/dataFile';
import { readDeptBbox, type DeptBbox } from '../lib/deptIndex';
import { loadFiles, viewportPlan, visibleCountries, type Bounds, type ViewportStatus } from '../lib/viewportStations';
import { useForegroundRefresh } from './useForegroundRefresh';
import type { CountryCode, Station } from '../types';

/** Wait after the last move/zoom before loading (SPEC A8): one load per gesture, not per frame. */
const SETTLE_MS = 350;

interface Result {
  /** Every station of the loaded files (markercluster only draws what is visible). */
  stations: Station[];
  status: ViewportStatus;
  /** The view is complete, but part of it comes from copies (SPEC D4: last known prices). */
  stale: boolean;
  /** Countries on screen; empty until a first view is known, and in charging mode. */
  countries: readonly CountryCode[];
  retry: () => void;
}

const NO_COUNTRY: readonly CountryCode[] = [];

/**
 * Stations of the data files under the visible map area (SPEC A8, A9, R4).
 * Never touches the searched position (A7): the radius list is not its job.
 *
 * - `bounds` changes on every moveend/zoomend; the load starts 350 ms after
 *   the last one, and a response for an older view is dropped (sequence).
 * - The pins already shown stay while loading, on failure and when the view
 *   is too wide: zooming out past the threshold stops new loads, it never
 *   blanks the map (that was the defect).
 * - `stations` only changes when the list of files does (C11).
 * - Files shown from copies are not asked for again while the view keeps the
 *   same files (SPEC D5: no burst towards a host in trouble); a new area, a
 *   refresh or « Réessayer » does.
 * - `countries` changes once the view is settled AND loaded, never in between:
 *   the banner that reads it does not blink from one province to the next.
 * - `enabled` false (charging mode, A11): no request at all.
 */
export function useViewportStations(bounds: Bounds | null, enabled: boolean): Result {
  const [stations, setStations] = useState<Station[]>([]);
  const [status, setStatus] = useState<ViewportStatus>('idle');
  /** Goes with `stations`: it survives a move within the same files. */
  const [stale, setStale] = useState(false);
  const [countries, setCountries] = useState(NO_COUNTRY);
  // Forgotten on a mode change: the map may move before the fuel mode is back.
  // State adjusted during render, no effect needed.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    setCountries(NO_COUNTRY);
  }
  const [attempt, setAttempt] = useState(0);
  const foregroundVersion = useForegroundRefresh();
  const seq = useRef(0);
  /** Sorted file keys behind `stations`, `null` when they must be (re)loaded. */
  const loadedKeys = useRef<string | null>(null);
  /** The stations of `loadedKeys`, to place a move within the same files. */
  const loadedStations = useRef<Station[]>([]);
  const loadedVersion = useRef(foregroundVersion);
  /** Zone index served from a copy: kept until the next refresh or retry, not asked for on every move. */
  const indexCopy = useRef<{ version: number; index: DeptBbox } | null>(null);

  useEffect(() => {
    const mySeq = ++seq.current; // any older load in flight is now stale
    if (!enabled || !bounds) return; // status reads « idle » (below)
    const timer = window.setTimeout(async () => {
      let index = indexCopy.current?.version === foregroundVersion ? indexCopy.current.index : null;
      if (!index) {
        const read = await readDeptBbox();
        if (mySeq !== seq.current) return;
        index = dataOf(read);
        if (!index) {
          setStatus('error');
          return;
        }
        indexCopy.current = read.status === 'ok' ? null : { version: foregroundVersion, index };
      }
      const plan = viewportPlan(index, bounds);
      if (plan.kind === 'tooWide') {
        setCountries(visibleCountries(index, bounds, null));
        setStatus('tooWide');
        return;
      }
      const key = plan.keys.join(',');
      if (key === loadedKeys.current && loadedVersion.current === foregroundVersion) {
        setCountries((prev) => visibleCountries(index, bounds, loadedStations.current, prev));
        setStatus('ready'); // same files: the pins do not move
        return;
      }
      setStatus('loading');
      const { stations: loaded, failed, stale: copies } = await loadFiles(plan.keys, readDepartment);
      if (mySeq !== seq.current) return;
      if (failed.length > 0) {
        // Keep what is on screen, add what did load; next move or « Réessayer » reloads.
        setStations((prev) => mergeById(prev, loaded));
        loadedKeys.current = null;
        setCountries(visibleCountries(index, bounds, null));
        setStatus('error');
        return;
      }
      loadedKeys.current = key;
      loadedVersion.current = foregroundVersion;
      loadedStations.current = loaded;
      setStations(loaded);
      setCountries((prev) => visibleCountries(index, bounds, loaded, prev));
      setStale(copies.length > 0 || indexCopy.current !== null);
      setStatus('ready');
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [bounds, enabled, attempt, foregroundVersion]);

  const retry = useCallback(() => {
    loadedKeys.current = null;
    indexCopy.current = null;
    setStatus('loading'); // at once: the button answers before the settle delay
    setAttempt((n) => n + 1);
  }, []);

  // Disabled: idle at once, whatever the last load said (derived, no effect).
  const shown = enabled && bounds ? status : 'idle';
  // Too wide: nothing can be reloaded and « Zoomez » says what to do; `stale` is back with the zoom.
  return { stations, status: shown, stale: stale && shown === 'ready', countries, retry };
}

function mergeById(a: readonly Station[], b: readonly Station[]): Station[] {
  const byId = new Map<number, Station>();
  for (const s of a) byId.set(s.id, s);
  for (const s of b) byId.set(s.id, s);
  return [...byId.values()];
}
