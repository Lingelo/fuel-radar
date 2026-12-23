import type { FuelType, Station } from '../types';
import { FUEL_LABELS, FUEL_TYPES } from '../types';
import { formatDistance } from '../lib/distance';
import { formatPricePerLitre } from '../lib/format';
import { stationCountry } from '../lib/freshness';
import { publisherText, sourceOf } from '../lib/source';
import { fuelPriceColor } from '../lib/stationList';
import { useMeta } from '../hooks/useMeta';
import { usePriceAgeView } from '../hooks/usePriceAgeView';
import { useI18n } from '../i18n';
import { MESSAGES } from '../i18n/messages';
import { BrandAvatar } from './BrandAvatar';
import { Icon } from './Icon';
import { PriceAgeText } from './PriceAgeText';
import { StaleReading } from './StaleReading';

interface Props {
  station: Station;
  /** From the searched position; null without one (pin of the view, SPEC A6): no chip. */
  distanceKm: number | null;
  selectedFuel: FuelType;
  isFavorite: boolean;
  /** Reference prices (selected fuel, visible zone) so tiers match the map pins. */
  referencePrices?: number[];
  routeLoading?: boolean;
  onToggleFavorite: () => void;
  onOpenDetails: () => void;
  onRoute: () => void;
  onClose: () => void;
}

/**
 * Floating station card (spec §3) shown when a pin is selected.
 * Positioning is owned by the caller: bottom-left of the map area on
 * desktop, bottom card above the sheet on mobile.
 */
export function StationPopover({
  station,
  distanceKm,
  selectedFuel,
  isFavorite,
  referencePrices,
  routeLoading = false,
  onToggleFavorite,
  onOpenDetails,
  onRoute,
  onClose,
}: Props) {
  // The popover mounts StaleReading, its one country indicator (SPEC A4).
  const ageOf = usePriceAgeView({ countryShownElsewhere: true });
  const { meta } = useMeta();
  const { t, locale } = useI18n();

  const fuels = FUEL_TYPES.filter((f) => station.fuels[f]);
  const otherFuels = fuels.filter((f) => f !== selectedFuel);
  const main = station.fuels[selectedFuel];

  // Against the same fuel around (the list's prices); never against the
  // station's other fuels — neutral without references (SPEC R5).
  const mainColor = main ? fuelPriceColor(main.p, referencePrices ?? []) ?? undefined : undefined;
  // StaleReading below carries the country indicator: the chip only warns about the price's own age (SPEC A4).
  const age = ageOf(station, main);
  const stale = age.warn !== null;

  const chipClass =
    'inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline-variant text-[12px] font-semibold text-on-surface-variant whitespace-nowrap';

  return (
    <div
      role="dialog"
      aria-label={station.brand ?? t('station.fallbackNameId', { id: station.id })}
      className="bg-surface-container rounded-2xl border border-outline-variant shadow-[0_8px_24px_rgba(0,0,0,0.45)] px-4 pt-4 pb-5 w-full animate-[slideUp_220ms_ease-out]"
    >
      <div className="flex items-start gap-3">
        <BrandAvatar brand={station.brand} size={44} />
        <div className="min-w-0 flex-1">
          <h2 className="text-body-lg font-semibold text-on-surface truncate">
            {station.brand ?? t('station.fallbackNameId', { id: station.id })}
          </h2>
          <p className="text-body-sm text-on-surface-variant truncate">
            {station.addr ? `${station.addr}, ` : ''}
            {station.cp} {station.city}
          </p>
        </div>
        <div className="flex shrink-0 -mr-1 -mt-1">
          <button
            onClick={onToggleFavorite}
            className="p-2 rounded-full hover:bg-surface-container-high active:scale-95 transition-transform"
            aria-label={isFavorite ? t('station.removeFav') : t('station.addFav')}
          >
            <Icon
              name="star"
              filled={isFavorite}
              size={20}
              className={isFavorite ? 'text-primary' : 'text-on-surface-variant'}
            />
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-surface-container-high active:scale-95 transition-transform"
            aria-label={t('common.close')}
          >
            <Icon name="close" size={20} className="text-on-surface-variant" />
          </button>
        </div>
      </div>

      {/* Meta chips: selected price / distance / freshness / 24-7 */}
      <div className="flex flex-wrap gap-1.5 mt-3">
        {main && (
          <span className={chipClass}>
            <span className="text-on-surface-variant">{FUEL_LABELS[selectedFuel]}</span>
            <span className="font-bold tabular-nums" style={{ color: mainColor }}>
              {formatPricePerLitre(main.p)}
            </span>
          </span>
        )}
        {distanceKm !== null && (
          <span className={chipClass}>
            <Icon name="near_me" size={13} />
            {formatDistance(distanceKm)}
          </span>
        )}
        {main && (
          <span className={`${chipClass} ${stale ? 'text-error border-error/40' : ''}`}>
            <PriceAgeText view={age} icon="schedule" />
          </span>
        )}
        {station.h24 && (
          <span className={`${chipClass} text-primary border-primary/40`}>
            <Icon name="schedule" size={13} filled />
            {t('common.h24')}
          </span>
        )}
      </div>
      <StaleReading station={station} className="mt-2" />

      {/* Other fuels */}
      {otherFuels.length > 0 && (
        <div className="flex gap-1.5 mt-2 overflow-x-auto no-scrollbar">
          {otherFuels.map((fuel) => {
            const fp = station.fuels[fuel]!;
            return (
              <span
                key={fuel}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-container-high text-[11px] font-semibold text-on-surface-variant"
              >
                {FUEL_LABELS[fuel]}
                <span className="tabular-nums text-on-surface">{formatPricePerLitre(fp.p)}</span>
              </span>
            );
          })}
        </div>
      )}

      {/* Who publishes these prices, readable without opening the details (SPEC A6). May wrap, never cut. */}
      <p className="text-[11px] leading-4 text-on-surface-variant mt-2 break-words" data-popover="source">
        {publisherText(sourceOf(meta, stationCountry(station.id)), MESSAGES[locale])}
      </p>

      {/* CTA row */}
      <div className="flex gap-2 mt-4">
        <button
          onClick={onOpenDetails}
          className="flex-1 bg-secondary-container text-on-secondary-container py-2.5 rounded-full text-body-sm font-semibold flex items-center justify-center gap-1 active:scale-[0.97] transition-transform"
        >
          {t('station.moreDetails')}
        </button>
        <button
          onClick={onRoute}
          disabled={routeLoading}
          className="flex-1 bg-primary text-on-primary py-2.5 rounded-full text-body-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-transform disabled:opacity-70"
        >
          <Icon name={routeLoading ? 'progress_activity' : 'directions'} size={18} />
          {routeLoading ? t('route.loading') : t('common.directions')}
        </button>
      </div>
    </div>
  );
}
