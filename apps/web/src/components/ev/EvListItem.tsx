import { useI18n } from '../../i18n';
import { formatDistance } from '../../lib/distance';
import { EV_PILL_COLORS, evKwLabel, evNetworkColor, evPinBadge } from '../../lib/evPin';
import { evNetworkOf } from '../../lib/evNetworks';
import type { EvStation } from '../../types';
import { Icon } from '../Icon';

interface Props {
  station: EvStation;
  distanceKm: number;
  selected: boolean;
  /** Reference time for « N libres » (data load time). */
  now: number;
  onSelect: () => void;
  onLocate: () => void;
}

/**
 * Charging station row, same frame as StationListItem: network disc,
 * name, `distance • kW • availability`, operator and city. Used by the
 * desktop sidebar and the mobile sheet in « Bornes » mode.
 */
export function EvListItem({ station: s, distanceKm, selected, now, onSelect, onLocate }: Props) {
  const { t } = useI18n();
  const op = evNetworkOf(s.op) ? s.op : undefined;
  const name = s.name || op || t('ev.fallbackName');
  const badge = evPinBadge(s, now);
  const sub = [op && op !== name ? op : null, s.city].filter(Boolean).join(' · ');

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
      <button onClick={onSelect} className="absolute inset-0 rounded-[14px] z-0" aria-label={name} />
      <div
        className="relative z-10 pointer-events-none w-11 h-11 rounded-full shrink-0 flex items-center justify-center text-white border-2 border-white/90"
        style={{ background: evNetworkColor(s) }}
        aria-hidden="true"
      >
        <Icon name="bolt" filled size={22} />
      </div>
      <div className="min-w-0 flex-1 relative z-10 pointer-events-none">
        <h3 className="text-body-sm font-semibold text-on-surface truncate">{name}</h3>
        <p className="text-body-sm text-on-surface-variant flex items-center gap-1.5 truncate">
          <span className="shrink-0">{formatDistance(distanceKm)}</span>
          <span aria-hidden="true">•</span>
          <span className="font-semibold tabular-nums shrink-0 text-on-surface">{evKwLabel(s.kw)}</span>
          {badge && (
            <span
              className="shrink-0 text-[10px] font-bold px-1.5 py-px rounded-full tabular-nums"
              style={{ background: EV_PILL_COLORS[badge.kind].bg, color: EV_PILL_COLORS[badge.kind].fg }}
            >
              {badge.kind === 'free' ? t('ev.free', { n: badge.n }) : t('ev.full')}
            </span>
          )}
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
