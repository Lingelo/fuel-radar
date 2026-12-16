import { useI18n } from '../../i18n';
import { formatDistance } from '../../lib/distance';
import { evBrandOf } from '../../lib/evBrands';
import { evKwLabel } from '../../lib/evPin';
import { evNetworkOf, evNetworkOfStation } from '../../lib/evNetworks';
import type { EvStation } from '../../types';
import { Icon } from '../Icon';
import { EvAvatar } from './EvAvatar';

interface Props {
  station: EvStation;
  distanceKm: number;
  selected: boolean;
  onSelect: () => void;
  onLocate: () => void;
}

/**
 * Charging station row, same frame as StationListItem: network logo,
 * name, `distance • kW`, network and city. Availability is in the card only.
 * Used by the desktop sidebar and the mobile sheet in « Bornes » mode.
 */
export function EvListItem({ station: s, distanceKm, selected, onSelect, onLocate }: Props) {
  const { t } = useI18n();
  const op = evNetworkOf(s.op) ? s.op : undefined;
  const name = s.name || op || t('ev.fallbackName');
  // Network in words (a logo is not text): brand label, else the raw operator.
  const network = evBrandOf(s)?.label ?? evNetworkOfStation(s)?.label;
  const sub = [network && !name.toLowerCase().includes(network.toLowerCase()) ? network : null, s.city].filter(Boolean).join(' · ');

  return (
    <div
      data-ev-station={s.id}
      className={[
        'relative flex items-center gap-3 p-3 rounded-[14px] transition-colors w-full',
        selected
          ? 'bg-primary/8 border-[1.5px] border-primary'
          : 'bg-surface-container border border-outline-variant hover:border-outline-strong',
      ].join(' ')}
    >
      <button onClick={onSelect} className="absolute inset-0 rounded-[14px] z-0" aria-label={sub ? `${name} · ${sub}` : name} />
      <EvAvatar station={s} size={44} className="relative z-10 pointer-events-none" />
      <div className="min-w-0 flex-1 relative z-10 pointer-events-none">
        <h3 className="text-body-sm font-semibold text-on-surface truncate">{name}</h3>
        <p className="text-body-sm text-on-surface-variant flex items-center gap-1.5 truncate">
          <span className="shrink-0">{formatDistance(distanceKm)}</span>
          <span aria-hidden="true">•</span>
          <span className="font-semibold tabular-nums shrink-0 text-on-surface flex items-center gap-0.5">
            <Icon name="bolt" size={14} filled className="text-[#2dd4bf]" />
            {evKwLabel(s.kw)}
          </span>
        </p>
        {sub && <p className="text-[11px] text-outline truncate">{sub}</p>}
      </div>
      <div className="flex flex-col items-center shrink-0 relative z-10">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onLocate();
          }}
          className="p-1.5 rounded-full hover:bg-surface-container-high active:scale-90 transition-transform"
          aria-label={t('map.center')}
        >
          <Icon name="my_location" size={18} className="text-on-surface-variant" />
        </button>
      </div>
    </div>
  );
}
