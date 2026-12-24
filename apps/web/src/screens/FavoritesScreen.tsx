import { useEffect, useState } from 'react';
import { useFavorites } from '../state/FavoritesContext';
import { useFilters } from '../state/FiltersContext';
import { useViewNav } from '../state/ViewContext';
import { readDepartment } from '../lib/data';
import { zonesAround } from '../lib/deptIndex';
import { haversineKm } from '../lib/distance';
import { favoritesNotice } from '../lib/loadNotices';
import { loadFiles } from '../lib/viewportStations';
import { useNearbyStations } from '../hooks/useNearbyStations';
import { useI18n } from '../i18n';
import { LoadNotice } from '../components/LoadNotice';
import { StationCard } from '../components/StationCard';
import { ScreenHeader } from '../components/ScreenHeader';
import { Icon } from '../components/Icon';
import type { Station } from '../types';

interface Resolved {
  stations: Station[];
  /** A file that could hold a favorite could not be read. */
  failed: boolean;
  /** Some of the files searched were copies. */
  stale: boolean;
}

const NOTHING: Resolved = { stations: [], failed: false, stale: false };

/**
 * Favorites are stored as raw station IDs in localStorage. To resolve them
 * we first try the cache populated by useNearbyStations, then fall back to
 * loading any nearby department on demand. A favorite missing because of a
 * failed read is announced (favoritesNotice); one that is simply in no nearby
 * department is not.
 */
export function FavoritesScreen() {
  const fav = useFavorites();
  const { t } = useI18n();
  const f = useFilters();
  const nav = useViewNav();
  const { stations: nearby, loading, loadedFor, outcome, retry } = useNearbyStations();
  const [resolved, setResolved] = useState<Resolved>(NOTHING);

  useEffect(() => {
    const ids = [...fav.favorites];
    if (ids.length === 0) {
      setResolved(NOTHING);
      return;
    }
    // The radius first: its files are the ones searched here. Every load of
    // it (« Réessayer » included) gives a new `nearby`, which runs this again.
    if (f.userLocation && loadedFor !== f.userLocation) return;
    let cancelled = false;
    (async () => {
      const fromNearby = new Map<number, Station>();
      for (const s of nearby) {
        if (fav.favorites.has(s.id)) fromNearby.set(s.id, s);
      }
      let failed = false;
      let stale = false;
      if (f.userLocation && (outcome !== 'ok' || ids.some((id) => !fromNearby.has(id)))) {
        // Best-effort lookup: scan the departments around the user
        // (bbox index covers France + Spain + Portugal).
        const { keys, index } = await zonesAround(f.userLocation.lat, f.userLocation.lng, Math.max(f.radiusKm, 15));
        const files = await loadFiles(keys, readDepartment);
        for (const s of files.stations) {
          if (fav.favorites.has(s.id)) fromNearby.set(s.id, s);
        }
        failed = index === 'failed' || files.failed.length > 0;
        stale = index === 'copy' || files.stale.length > 0;
      }
      if (cancelled) return;
      setResolved({ stations: [...fromNearby.values()], failed, stale });
    })();
    return () => {
      cancelled = true;
    };
  }, [fav.favorites, nearby, loadedFor, outcome, f.userLocation, f.radiusKm]);

  const notice = favoritesNotice({
    total: fav.favorites.size,
    resolved: resolved.stations.length,
    failed: resolved.failed,
    stale: resolved.stale,
  });

  const enriched = resolved.stations
    .map((s) => ({
      station: s,
      distance: f.userLocation
        ? haversineKm(f.userLocation.lat, f.userLocation.lng, s.lat, s.lng)
        : 0,
    }))
    .sort((a, b) => a.distance - b.distance);

  return (
    <div className="h-full overflow-y-auto">
      <ScreenHeader
        title={t('fav.title')}
        actions={
          <span className="text-body-sm text-on-surface-variant">
            {t('common.stationsCount', { n: fav.favorites.size })}
          </span>
        }
      />
      <main className="max-w-3xl mx-auto px-md py-lg space-y-lg">
        {fav.favorites.size === 0 && (
          <div className="bg-surface-container border border-outline-variant rounded-xl p-lg text-center">
            <Icon name="star" size={48} className="text-on-surface-variant mb-sm" />
            <p className="text-body-lg text-on-surface mb-1">{t('fav.empty')}</p>
            <p className="text-body-sm text-on-surface-variant">
              {t('fav.emptyHint')}
            </p>
          </div>
        )}

        {notice && (
          <LoadNotice
            kind={notice}
            text={t(notice === 'error' ? 'map.viewportError' : 'load.stale')}
            retryLabel={t('common.retry')}
            onRetry={retry}
            busy={loading}
          />
        )}

        {fav.favorites.size > 0 && enriched.length === 0 && notice !== 'error' && (
          <div className="bg-surface-container border border-outline-variant rounded-xl p-lg text-center">
            <p className="text-body-sm text-on-surface-variant">
              {t('fav.loadingOutside')}
            </p>
          </div>
        )}

        <section className="flex flex-col gap-gutter">
          {enriched.map(({ station, distance }) => (
            <StationCard
              key={station.id}
              station={station}
              selectedFuel={f.selectedFuel}
              distanceKm={distance}
              onClick={() => nav.goDetails(station.id)}
              onViewMap={() => nav.goMap(station.id)}
            />
          ))}
        </section>
      </main>
    </div>
  );
}
