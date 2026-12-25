import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet';
import { useFilters } from '../state/FiltersContext';
import { useViewNav } from '../state/ViewContext';
import { useFavorites } from '../state/FavoritesContext';
import { useSettings } from '../state/SettingsContext';
import { loadedDepartments, readDepartment, readDeptHistory } from '../lib/data';
import { dataOf, type DataRead } from '../lib/dataFile';
import { zonesAround } from '../lib/deptIndex';
import { lookupStation, type StationLookup } from '../lib/stationLookup';
import { haversineKm, formatDistance } from '../lib/distance';
import { deviceTimeZone } from '../lib/readingTime';
import { detailHeaderView } from '../lib/source';
import { useI18n } from '../i18n';
import { MESSAGES } from '../i18n/messages';
import { useForegroundRefresh } from '../hooks/useForegroundRefresh';
import { retryMeta } from '../hooks/useMeta';
import { useFreshnessClock, usePriceAgeView } from '../hooks/usePriceAgeView';
import { Icon } from '../components/Icon';
import { LoadNotice } from '../components/LoadNotice';
import { BrandAvatar } from '../components/BrandAvatar';
import { PriceAgeText } from '../components/PriceAgeText';
import { PriceSourceLine } from '../components/PriceSourceLine';
import { StationHistoryChart } from '../components/StationHistoryChart';
import { historyChartView, priceVariation, readingSeries, variationView } from '../lib/stationHistory';
import { formatPricePerLitre } from '../lib/format';
import { darkTiles } from '../lib/tiles';
import { fuelPriceColor, fuelReferencePrices } from '../lib/stationList';
import { getServiceIcon } from '../lib/services';
import type { FuelType, StationHistoryData } from '../types';
import { FUEL_LABELS, FUEL_TYPES } from '../types';

interface Props {
  stationId: number;
}

/**
 * Searched when there is no position: Île-de-France (small files, served
 * from cache after the first hit).
 */
const DEFAULT_ZONES = ['75', '92', '93', '94', '77', '78', '91', '95'];

interface Loaded {
  lookup: StationLookup;
  history: DataRead<StationHistoryData>;
}

const detailPin = L.divIcon({
  html: `
    <div style="display:flex;flex-direction:column;align-items:center;">
      <div style="background:var(--color-primary);color:var(--color-on-primary);padding:4px 8px;border-radius:8px;border:2px solid white;font-weight:700;font-size:13px;line-height:1;box-shadow:0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent),0 2px 8px rgba(0,0,0,0.5);">
        <span class="material-symbols-outlined" style="font-size:16px;vertical-align:middle;">local_gas_station</span>
      </div>
      <div style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-top:8px solid var(--color-primary);margin-top:-1px;"></div>
    </div>
  `,
  className: '',
  iconSize: [40, 36],
  iconAnchor: [20, 36],
});

/** Force tiles to repaint when the container size settles. */
function MapInvalidator() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 50);
    return () => clearTimeout(t);
  }, [map]);
  return null;
}

export function StationDetailScreen({ stationId }: Props) {
  const f = useFilters();
  const { t, locale, localeTag } = useI18n();
  // PriceSourceLine carries the country indicator: prices only warn about their own age.
  const ageOf = usePriceAgeView({ countryShownElsewhere: true });
  const { meta, now } = useFreshnessClock();
  const { showStaleWarning } = useSettings();
  const nav = useViewNav();
  const fav = useFavorites();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Auto-dismiss the toast after 2.5 s.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    setAttempt((n) => n + 1);
    void retryMeta();
  };
  // Background refreshes (app resumed) update prices in place; only a new
  // station (or one not found yet) shows the loading state.
  const refreshVersion = useForegroundRefresh();
  const loadedId = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (loadedId.current !== stationId) setLoading(true);
    (async () => {
      const lookup = await lookupStation(stationId, {
        loaded: loadedDepartments(),
        read: readDepartment,
        // The departments around the user — the bbox index covers France plus
        // the Spanish/Portuguese datasets, so foreign stations resolve
        // through the exact same path.
        zones: async () => {
          if (!f.userLocation) return { keys: DEFAULT_ZONES, index: 'ok' };
          const around = await zonesAround(f.userLocation.lat, f.userLocation.lng, Math.max(f.radiusKm, 15));
          return around.keys.length > 0 ? around : { ...around, keys: DEFAULT_ZONES };
        },
      });
      const history: DataRead<StationHistoryData> = lookup.key ? await readDeptHistory(lookup.key) : { status: 'absent' };
      if (cancelled) return;
      setLoaded({ lookup, history });
      setLoading(false);
      setRetrying(false);
      loadedId.current = lookup.station ? stationId : null;
    })();
    return () => {
      cancelled = true;
    };
  }, [stationId, f.userLocation, f.radiusKm, refreshVersion, attempt]);

  if (loading || !loaded) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-on-surface-variant">
        {t('common.loading')}
      </div>
    );
  }

  const { station, neighbours, outcome } = loaded.lookup;
  if (!station) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-md text-on-surface-variant">
        {outcome === 'failed' ? (
          <LoadNotice kind="error" text={t('map.viewportError')} retryLabel={t('common.retry')} onRetry={retry} />
        ) : (
          <p>{t('station.notFound')}</p>
        )}
        <button onClick={() => nav.goBack()} className="text-primary underline">
          {t('common.back')}
        </button>
      </div>
    );
  }

  const distance = f.userLocation
    ? haversineKm(f.userLocation.lat, f.userLocation.lng, station.lat, station.lng)
    : null;

  // Real readings only (SPEC A1): the history (France) + the current price at
  // ITS day. ES/PT have no per-station history: one reading, never « today ».
  // A history that could not be read is not « one reading » (SPEC R4).
  const history = dataOf(loaded.history)?.[String(stationId)] ?? {};
  const historyFailed = loaded.history.status === 'error' && loaded.history.cached === null;
  const showsCopies = outcome === 'stale' || (loaded.history.status === 'error' && !historyFailed);
  const seriesOf = (fuel: FuelType) => readingSeries(history[fuel], station.fuels[fuel]);
  const messages = MESSAGES[locale];
  const header = detailHeaderView({ station, selectedFuel: f.selectedFuel, meta, now, showStaleWarning }, messages, localeTag, deviceTimeZone());

  const directionsHref = `https://www.google.com/maps/dir/?api=1&destination=${station.lat},${station.lng}`;

  const share = async () => {
    const url = window.location.href;
    const title = `${station.brand ?? t('station.fallbackNameId', { id: station.id })} — FuelRadar`;
    const text = `${station.brand ?? t('station.fallbackNameId', { id: station.id })} • ${station.cp} ${station.city}`;
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch {
        // user cancelled or share failed → fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setToast(t('common.linkCopied'));
    } catch {
      window.prompt(t('common.copyLink'), url);
    }
  };

  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain pb-8">
      {/* Map header */}
      <div className="relative w-full h-48 md:h-64">
        <MapContainer
          center={[station.lat, station.lng]}
          zoom={16}
          dragging={false}
          scrollWheelZoom={false}
          doubleClickZoom={false}
          zoomControl={false}
          touchZoom={false}
          attributionControl={false}
          className="absolute inset-0 z-0"
        >
          <TileLayer
            url={darkTiles.url}
            tileSize={darkTiles.tileSize}
            zoomOffset={darkTiles.zoomOffset}
          />
          <MapInvalidator />
          <Marker position={[station.lat, station.lng]} icon={detailPin} />
        </MapContainer>
        <div className="absolute inset-0 bg-gradient-to-b from-background/60 via-transparent to-background/60 pointer-events-none" />
        <button
          onClick={() => nav.goBack()}
          className="absolute top-4 left-4 bg-surface-container text-on-surface border border-outline-variant p-2 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 transition-transform z-[400]"
          aria-label={t('common.back')}
        >
          <Icon name="arrow_back" />
        </button>
        <div className="absolute top-4 right-4 z-[400] flex gap-2">
          <button
            onClick={share}
            className="bg-surface-container border border-outline-variant p-2 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 transition-transform"
            aria-label={t('station.shareStation')}
            title={t('common.share')}
          >
            <Icon name="share" className="text-on-surface" />
          </button>
          <button
            onClick={() => fav.toggle(station.id)}
            className="bg-surface-container border border-outline-variant p-2 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 transition-transform"
            aria-label={fav.isFavorite(station.id) ? t('station.removeFav') : t('station.addFav')}
          >
            <Icon
              name="star"
              filled={fav.isFavorite(station.id)}
              className={fav.isFavorite(station.id) ? 'text-primary' : 'text-on-surface'}
            />
          </button>
        </div>
      </div>

      <main className="w-full max-w-3xl mx-auto px-md pb-lg pt-md space-y-lg relative z-10">
        {showsCopies && (
          <LoadNotice kind="stale" text={t('load.stale')} retryLabel={t('common.retry')} onRetry={retry} busy={retrying} />
        )}

        {/* Identity card */}
        <section className="bg-surface-container-lowest border border-outline-variant p-lg rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-md">
            <div className="min-w-0 flex items-center gap-3">
              <BrandAvatar brand={station.brand} size={52} />
              <div className="min-w-0">
                <h1 className="text-headline-lg font-semibold text-on-surface truncate">
                  {station.brand ?? t('station.fallbackNameId', { id: station.id })}
                </h1>
                <p className="text-body-sm text-on-surface-variant mt-1 flex items-start gap-1">
                  <Icon name="location_on" size={16} />
                  <span>
                    {station.addr ? `${station.addr}, ` : ''}
                    {station.cp} {station.city}
                    {distance !== null && ` • ${formatDistance(distance)}`}
                  </span>
                </p>
              </div>
            </div>
            <a
              href={directionsHref}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-primary text-on-primary px-4 py-2 rounded-xl text-body-sm font-semibold flex items-center justify-center gap-2 active:scale-95 transition-transform"
            >
              <Icon name="directions" size={20} /> {t('common.directions')}
            </a>
          </div>
        </section>

        <div className="grid md:grid-cols-2 gap-gutter items-start">
          {/* Prices */}
          <section className="bg-surface-container-lowest p-lg rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.1)]">
            <h2 className="text-headline-md font-semibold text-on-surface mb-md flex items-center gap-2 border-b border-surface-variant pb-2">
              <Icon name="local_gas_station" className="text-primary" />
              {t('station.currentPrices')}
            </h2>
            {/* The price's own date first, then the source, which carries the screen's one country indicator (SPEC A4). */}
            <PriceSourceLine view={header.line} lead={header.lead} note={header.note} className="mb-md" />
            <div className="space-y-sm">
              {(() => {
                const fuelsAvail = FUEL_TYPES.filter((fl) => station.fuels[fl]);
                // Each fuel against the SAME fuel nearby, never against the
                // station's other fuels; neutral when there is no reference.
                const refRadius = Math.max(f.radiusKm, 10);
                return fuelsAvail.map((fuel) => {
                const fp = station.fuels[fuel]!;
                // Between two real readings ≥ 7 days apart, with their dates (A4).
                const variation = variationView(priceVariation(seriesOf(fuel), now), localeTag, messages);
                const isMain = fuel === f.selectedFuel;
                const priceColor =
                  fuelPriceColor(fp.p, fuelReferencePrices(neighbours, fuel, station, refRadius)) ?? undefined;
                return (
                  <div
                    key={fuel}
                    className={[
                      'flex justify-between items-center p-3 rounded-lg border transition-colors',
                      isMain
                        ? 'bg-surface-container-low border-secondary'
                        : 'bg-surface-container border-surface-variant hover:border-primary',
                    ].join(' ')}
                  >
                    <div className="flex items-center gap-sm">
                      <span
                        className={[
                          'text-label-caps font-bold tracking-wider px-3 py-1 rounded-full',
                          isMain
                            ? 'bg-secondary text-on-secondary'
                            : 'bg-surface-variant text-on-surface',
                        ].join(' ')}
                      >
                        {FUEL_LABELS[fuel]}
                      </span>
                    </div>
                    <div className="text-right">
                      <div
                        className="text-headline-lg font-bold whitespace-nowrap"
                        style={{ color: priceColor }}
                      >
                        {formatPricePerLitre(fp.p)}
                      </div>
                      {variation && (
                        <div
                          className={[
                            'text-[11px] flex items-center justify-end gap-1',
                            variation.trend === 'down' ? 'text-tertiary' : 'text-on-surface-variant',
                          ].join(' ')}
                        >
                          <Icon
                            name={
                              variation.trend === 'down'
                                ? 'trending_down'
                                : variation.trend === 'up'
                                  ? 'trending_up'
                                  : 'trending_flat'
                            }
                            size={12}
                          />
                          {variation.text}
                        </div>
                      )}
                      {/* Always the age, also next to a variation (SPEC C5 of #55). */}
                      <div className="text-body-sm text-on-surface-variant flex justify-end">
                        <PriceAgeText view={ageOf(station, fp)} />
                      </div>
                    </div>
                  </div>
                );
                });
              })()}
            </div>
          </section>

          {/* Trend chart */}
          <section className="bg-surface-container-lowest p-lg rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.1)]">
            <h2 className="text-headline-md font-semibold text-on-surface mb-md flex items-center gap-2 border-b border-surface-variant pb-2">
              <Icon name="insights" className="text-secondary" />
              {t('station.trend30d', { fuel: FUEL_LABELS[f.selectedFuel] })}
            </h2>
            <StationHistoryChart
              view={historyChartView(seriesOf(f.selectedFuel), now, localeTag, messages, { historyFailed })}
              retryLabel={t('common.retry')}
              onRetry={retry}
              busy={retrying}
            />
          </section>
        </div>

        {(station.h24 || station.hw || (station.services && station.services.length > 0)) && (
          <section className="bg-surface-container-lowest p-lg rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.1)]">
            <h2 className="text-headline-md font-semibold text-on-surface mb-md flex items-center gap-2 border-b border-surface-variant pb-2">
              <Icon name="handyman" className="text-secondary" />
              {t('station.services')}
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-sm">
              {station.h24 && (
                <div className="flex items-center gap-sm text-body-sm text-on-surface bg-tertiary-container/40 border border-tertiary-fixed-dim/40 px-3 py-2 rounded-lg">
                  <Icon name="schedule" filled className="text-tertiary" />
                  <span>{t('station.h24')}</span>
                </div>
              )}
              {station.hw && (
                <div className="flex items-center gap-sm text-body-sm text-on-surface bg-secondary-container/40 border border-secondary/30 px-3 py-2 rounded-lg">
                  <Icon name="signpost" filled className="text-secondary" />
                  <span>{t('station.motorway')}</span>
                </div>
              )}
              {station.services?.map((svc) => (
                <div
                  key={svc}
                  className="flex items-center gap-sm text-body-sm text-on-surface bg-surface-container border border-surface-variant px-3 py-2 rounded-lg"
                >
                  <Icon name={getServiceIcon(svc)} className="text-on-surface-variant" />
                  <span className="truncate" title={svc}>{svc}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[1200] bg-inverse-surface text-inverse-on-surface px-4 py-2.5 rounded-full shadow-[0_8px_24px_rgba(0,0,0,0.25)] flex items-center gap-2 text-body-sm font-medium animate-[slideUp_220ms_ease-out]"
        >
          <Icon name="check_circle" filled size={18} />
          {toast}
        </div>
      )}
    </div>
  );
}
