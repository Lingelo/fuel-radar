import { useCallback, useEffect, useState } from 'react';
import { readDepartment } from '../lib/data';
import { getDepartment } from '../lib/department';
import { zonesAround } from '../lib/deptIndex';
import { haversineKm } from '../lib/distance';
import { loadFiles, loadOutcome, type LoadOutcome } from '../lib/viewportStations';
import { useFilters } from '../state/FiltersContext';
import { useForegroundRefresh } from './useForegroundRefresh';
import type { Coords, Station } from '../types';

/** What the files around the position said, the last time they were all asked for. */
interface FilesRead {
  /** Every station of these files, beyond the radius too. */
  stations: Station[];
  /** Something is missing: a file, or the zone index. */
  failed: boolean;
  /** Part of it comes from copies. */
  stale: boolean;
}

interface Result {
  stations: Station[];
  loading: boolean;
  /**
   * Position (same object as `userLocation`) the stations were loaded for:
   * until it equals the current position, `stations` belong to the previous one.
   */
  loadedFor: Coords | null;
  /** 'failed' = the list is incomplete, or empty for want of an answer (SPEC D4, D5). */
  outcome: LoadOutcome;
  /**
   * The last FINISHED load, kept while the next one runs (unlike `outcome`):
   * prices shown from a copy keep their warning until the answer is there.
   */
  lastRead: FilesRead | null;
  /** Loads again: only what failed or came from a copy goes back to the network. */
  retry: () => void;
}

/**
 * Loads stations within the active radius around the user location.
 * Discovers involved data files (French departments, Spanish provinces,
 * Portuguese districts) via the dept-bbox.json index; falls back to
 * reverse-geocoding the user position (France only) if the index is
 * missing — the load then counts as failed: the zones around are unknown.
 */
export function useNearbyStations(): Result {
  const { userLocation, radiusKm } = useFilters();
  // Bumped when the app returns to foreground after >60s — re-runs the
  // effect below so the user always sees fresh prices on app resume.
  const foregroundVersion = useForegroundRefresh();
  const [stations, setStations] = useState<Station[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState<Coords | null>(null);
  const [outcome, setOutcome] = useState<LoadOutcome>('ok');
  const [lastRead, setLastRead] = useState<FilesRead | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!userLocation) return;
    let cancelled = false;
    setLoading(true);
    // A failure belongs to the load that met it, not to the next one.
    setOutcome('ok');

    (async () => {
      const { keys, index } = await zonesAround(userLocation.lat, userLocation.lng, Math.max(radiusKm, 15));
      const deptCodes = new Set<string>(keys);

      // Index unavailable (e.g. first offline launch) — fall back to
      // reverse-geocoding the user position. France only. An index that WAS
      // read and lists nothing here means « outside the covered countries ».
      if (index === 'failed') {
        try {
          const r = await fetch(
            `https://api-adresse.data.gouv.fr/reverse/?lat=${userLocation.lat}&lon=${userLocation.lng}&limit=1`,
          );
          if (r.ok) {
            const d = await r.json();
            const cp = d.features?.[0]?.properties?.postcode;
            if (cp) deptCodes.add(getDepartment(cp));
          }
        } catch {
          // ignore
        }
      }

      if (cancelled) return;
      const files = await loadFiles([...deptCodes], readDepartment);
      if (cancelled) return;

      const within = files.stations.filter((s) => {
        const d = haversineKm(userLocation.lat, userLocation.lng, s.lat, s.lng);
        return d <= radiusKm;
      });

      setStations(within);
      setOutcome(loadOutcome(index, files));
      setLastRead({
        stations: files.stations,
        failed: index === 'failed' || files.failed.length > 0,
        stale: index === 'copy' || files.stale.length > 0,
      });
      setLoadedFor(userLocation);
      setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setOutcome('failed');
        setLastRead((prev) => ({ stations: prev?.stations ?? [], failed: true, stale: prev?.stale ?? false }));
        setLoadedFor(userLocation);
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userLocation, radiusKm, foregroundVersion, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { stations, loading, loadedFor, outcome, lastRead, retry };
}
