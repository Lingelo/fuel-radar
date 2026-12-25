import { useCallback, useEffect, useState } from 'react';
import { fetchEvAround } from '../lib/ev';
import { dedupeEvStations } from '../lib/evDedupe';
import { haversineKm } from '../lib/distance';
import { useFilters } from '../state/FiltersContext';
import { useEv } from '../state/EvContext';
import type { LoadOutcome } from '../lib/viewportStations';
import { useForegroundRefresh } from './useForegroundRefresh';
import type { EvMeta, EvStation } from '../types';

interface Result {
  stations: EvStation[];
  meta: EvMeta | null;
  loading: boolean;
  /** 'failed': the tile list or a tile could not be loaded (host error, offline, first deployment). */
  outcome: LoadOutcome;
  /** When the current data was received (epoch ms) — reference for "reading age". */
  loadedAt: number;
  /** Loads again: only what failed or came from a copy goes back to the network. */
  retry: () => void;
}

interface Loaded {
  key: string;
  stations: EvStation[];
  meta: EvMeta | null;
  outcome: LoadOutcome;
  loadedAt: number;
}

/** One array for good: a new one per render would redraw the map. */
const NO_STATION: EvStation[] = [];

/**
 * Charging stations within the fuel search radius. Does nothing (no
 * request at all) while the layer is off. `loading` is derived from the
 * request key, so the effect never sets state synchronously.
 */
export function useNearbyEvStations(): Result {
  const { userLocation, radiusKm } = useFilters();
  const { enabled } = useEv();
  const foregroundVersion = useForegroundRefresh();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const key = enabled && userLocation ? `${userLocation.lat},${userLocation.lng},${radiusKm},${foregroundVersion},${attempt}` : null;

  useEffect(() => {
    if (!key || !userLocation) return;
    let cancelled = false;
    fetchEvAround(userLocation.lat, userLocation.lng, Math.max(radiusKm, 5))
      .then(({ meta, stations, outcome }) => {
        if (cancelled) return;
        // One record per site (SPEC R4), before the radius so a merged site is
        // kept or dropped as a whole.
        const within = dedupeEvStations(stations).filter((s) => haversineKm(userLocation.lat, userLocation.lng, s.lat, s.lng) <= radiusKm);
        setLoaded({ key, stations: within, meta, outcome, loadedAt: Date.now() });
      })
      .catch(() => {
        if (!cancelled) setLoaded((prev) => ({ key, stations: prev?.stations ?? [], meta: prev?.meta ?? null, outcome: 'failed', loadedAt: Date.now() }));
      });
    return () => {
      cancelled = true;
    };
    // `key` already encodes userLocation, radiusKm, the refresh version and the attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return { stations: NO_STATION, meta: null, loading: false, outcome: 'ok', loadedAt: 0, retry };
  // While a new request runs, keep showing the previous stations.
  return {
    stations: loaded?.stations ?? NO_STATION,
    meta: loaded?.meta ?? null,
    outcome: loaded?.outcome ?? 'ok',
    loadedAt: loaded?.loadedAt ?? 0,
    loading: loaded?.key !== key,
    retry,
  };
}
