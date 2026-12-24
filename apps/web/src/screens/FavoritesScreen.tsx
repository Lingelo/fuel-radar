import { useFavorites } from '../state/FavoritesContext';
import { useFilters } from '../state/FiltersContext';
import { useViewNav } from '../state/ViewContext';
import { haversineKm } from '../lib/distance';
import { favoritesNotice, findFavorites } from '../lib/loadNotices';
import { retryMeta } from '../hooks/useMeta';
import { useNearbyStations } from '../hooks/useNearbyStations';
import { useI18n } from '../i18n';
import { LoadNotice } from '../components/LoadNotice';
import { StationCard } from '../components/StationCard';
import { ScreenHeader } from '../components/ScreenHeader';
import { Icon } from '../components/Icon';

/**
 * Favorites are stored as raw station IDs in localStorage. They are looked up
 * in the files useNearbyStations has read around the position (whole
 * departments, not only the radius). A favorite missing because of a failed
 * read is announced (favoritesNotice); one that is simply in no nearby
 * department is not.
 */
export function FavoritesScreen() {
  const fav = useFavorites();
  const { t } = useI18n();
  const f = useFilters();
  const nav = useViewNav();
  const { lastRead, loading, retry } = useNearbyStations();
  const found = findFavorites(lastRead?.stations ?? [], fav.favorites);

  const notice = favoritesNotice({
    total: fav.favorites.size,
    resolved: found.length,
    failed: lastRead?.failed ?? false,
    stale: lastRead?.stale ?? false,
  });

  const enriched = found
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
            onRetry={() => {
              retry();
              void retryMeta();
            }}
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
