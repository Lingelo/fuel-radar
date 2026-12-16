import { useEffect, useState } from 'react';
import { fetchEvAround } from '../lib/ev';
import { dedupeEvStations } from '../lib/evDedupe';
import { haversineKm } from '../lib/distance';
import { useFilters } from '../state/FiltersContext';
import { useEv } from '../state/EvContext';
import { useForegroundRefresh } from './useForegroundRefresh';
import type { EvMeta, EvStation } from '../types';

interface Result {
  stations: EvStation[];
  meta: EvMeta | null;
  loading: boolean;
  /** meta.json could not be loaded (offline, first deployment). */
  failed: boolean;
  /** When the current data was received (epoch ms) — reference for "reading age". */
  loadedAt: number;
}

interface Loaded {
  key: string;
  stations: EvStation[];
  meta: EvMeta | null;
  failed: boolean;
  loadedAt: number;
}

const OFF: Result = { stations: [], meta: null, loading: false, failed: false, loadedAt: 0 };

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
  const key = enabled && userLocation ? `${userLocation.lat},${userLocation.lng},${radiusKm},${foregroundVersion}` : null;

  useEffect(() => {
    if (!key || !userLocation) return;
    let cancelled = false;
    fetchEvAround(userLocation.lat, userLocation.lng, Math.max(radiusKm, 5))
      .then(({ meta, stations }) => {
        if (cancelled) return;
        // One record per site (SPEC R4), before the radius so a merged site is
        // kept or dropped as a whole.
        const within = dedupeEvStations(stations).filter((s) => haversineKm(userLocation.lat, userLocation.lng, s.lat, s.lng) <= radiusKm);
        setLoaded({ key, stations: within, meta, failed: meta === null, loadedAt: Date.now() });
      })
      .catch(() => {
        if (!cancelled) setLoaded((prev) => ({ key, stations: prev?.stations ?? [], meta: prev?.meta ?? null, failed: true, loadedAt: Date.now() }));
      });
    return () => {
      cancelled = true;
    };
    // `key` already encodes userLocation, radiusKm and the refresh version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return OFF;
  // While a new request runs, keep showing the previous stations.
  return {
    stations: loaded?.stations ?? [],
    meta: loaded?.meta ?? null,
    failed: loaded?.failed ?? false,
    loadedAt: loaded?.loadedAt ?? 0,
    loading: loaded?.key !== key,
  };
}
