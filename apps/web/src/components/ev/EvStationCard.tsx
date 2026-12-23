import { useI18n, type MessageKey } from '../../i18n';
import { formatDistance } from '../../lib/distance';
import { EV_CONNECTOR_LABEL as CONNECTOR_LABEL, evAvailabilityFreshness, evCountryOf } from '../../lib/ev';
import { evTariffOf, tariffLines } from '../../lib/evTariff';
import { EvAvatar } from './EvAvatar';
import { evNetworkOf, evNetworkOfStation } from '../../lib/evNetworks';
import { agoInBrackets, deviceTimeZone, instantLabels, stationTimeZone, type ReadingContext } from '../../lib/readingTime';
import type { EvSource, EvStation } from '../../types';
import { Icon } from '../Icon';

interface Props {
  station: EvStation;
  distanceKm: number | null;
  source: EvSource | null;
  /** Reference time for the reading age (when the data was loaded). */
  now: number;
  routeLoading?: boolean;
  onRoute: () => void;
  onClose: () => void;
}

/**
 * Charging station card. Shows availability and price ONLY as published
 * (see SPEC.md B3/B4): otherwise an explicit "not published" line, never
 * an estimate.
 */
export function EvStationCard({ station: s, distanceKm, source, now, routeLoading = false, onRoute, onClose }: Props) {
  const { t, localeTag } = useI18n();
  // A bare number or an address in the operator field is not shown as an operator.
  const op = evNetworkOf(s.op) ? s.op : undefined;
  const title = s.name || op || t('ev.fallbackName');
  // Network in words, same resolution as the pin, the list and the filter.
  const network = s.tesla ? undefined : evNetworkOfStation(s)?.label;
  const chip =
    'inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline-variant text-[12px] font-semibold text-on-surface-variant whitespace-nowrap';
  // Same rule and same instant as the « libre maintenant » filter (SPEC R3).
  const freshness = evAvailabilityFreshness(s, now);
  const av = freshness !== 'none' ? s.av : undefined;
  // The exact time the source publishes, on the station's clock. It is the
  // OLDEST reading of its points: never fresher than the truth.
  const readAt = av ? Date.parse(av.t) : NaN;
  const clock: ReadingContext = { now, tr: t, localeTag, timeZone: stationTimeZone(evCountryOf(s), s.lat, s.lng) };
  const awayClock: ReadingContext = { ...clock, deviceTimeZone: deviceTimeZone() };
  const counts = av
    ? [
        t('ev.free', { n: av.f }),
        av.o > 0 ? t('ev.occupied', { n: av.o }) : null,
        av.x > 0 ? t('ev.outOfService', { n: av.x }) : null,
        av.u > 0 ? t('ev.unknown', { n: av.u }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const published = av ? av.f + av.o + av.x + av.u : 0;
  const address = [s.addr, s.city].filter(Boolean).join(', ');

  return (
    <div
      role="dialog"
      aria-label={title}
      className="bg-surface-container rounded-2xl border border-outline-variant shadow-[0_8px_24px_rgba(0,0,0,0.45)] px-4 pt-4 pb-4 w-full max-h-[70vh] overflow-y-auto animate-[slideUp_220ms_ease-out]"
    >
      <div className="flex items-start gap-3">
        <EvAvatar station={s} size={44} />
        <div className="min-w-0 flex-1">
          <h2 className="text-body-lg font-semibold text-on-surface truncate">{title}</h2>
          <p className="text-body-sm text-on-surface-variant truncate">
            {s.tesla && <span className="font-semibold text-[#ff6b6b]">Tesla · </span>}
            {network && !title.toLowerCase().includes(network.toLowerCase()) ? `${network} · ` : ''}
            {address}
          </p>
        </div>
        <button
          onClick={onClose}
          className="p-2 -mr-1 -mt-1 rounded-full hover:bg-surface-container-high active:scale-95 transition-transform shrink-0"
          aria-label={t('common.close')}
        >
          <Icon name="close" size={20} className="text-on-surface-variant" />
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5 mt-3">
        <span className={`${chip} text-on-surface`}>
          <Icon name="bolt" size={13} filled />
          {t('ev.maxPower', { kw: Math.round(s.kw) })}
        </span>
        <span className={chip}>
          <Icon name="ev_station" size={13} />
          {t('ev.points', { n: s.n })}
        </span>
        {distanceKm !== null && (
          <span className={chip}>
            <Icon name="near_me" size={13} />
            {formatDistance(distanceKm)}
          </span>
        )}
        {s.h && (
          <span className={chip} title={t('ev.hours')}>
            <Icon name="schedule" size={13} />
            <span className="max-w-[220px] truncate">{s.h === '24/7' ? t('common.h24') : s.h}</span>
          </span>
        )}
        {s.acc && (
          <span className={chip}>
            <Icon name={s.acc === 'free' ? 'lock_open' : 'lock'} size={13} />
            {t(s.acc === 'free' ? 'ev.accessFree' : 'ev.accessRestricted')}
          </span>
        )}
      </div>

      {s.c && s.c.length > 0 && (
        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
          <span className="text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">{t('ev.connectors')}</span>
          {s.c.map((c) => (
            <span key={c} className="px-2 py-0.5 rounded-md bg-surface-container-high text-[11px] font-semibold text-on-surface">
              {CONNECTOR_LABEL[c]}
            </span>
          ))}
        </div>
      )}

      <section className="mt-3 rounded-xl bg-surface-container-high/60 px-3 py-2.5" aria-label={t('ev.availability')}>
        <h3 className="text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold mb-1">{t('ev.availability')}</h3>
        {av && freshness === 'fresh' ? (
          <>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-body-sm font-semibold">
              <Count color="#22c55e" label={t('ev.free', { n: av.f })} />
              {av.o > 0 && <Count color="#f59e0b" label={t('ev.occupied', { n: av.o })} />}
              {av.x > 0 && <Count color="#ef4444" label={t('ev.outOfService', { n: av.x })} />}
              {av.u > 0 && <Count color="#9ca3af" label={t('ev.unknown', { n: av.u })} />}
            </div>
            <p className="text-[12px] mt-1 flex items-center gap-1 text-on-surface-variant">
              <Icon name="schedule" size={13} />
              {t('ev.readingAt', { reading: instantLabels(readAt, awayClock).sentence })}
              {published < s.n && ` · ${t('ev.partialReading', { n: published, total: s.n })}`}
            </p>
          </>
        ) : av ? (
          // Older than the shared bound: what was published, never as « now ».
          <>
            <p className="text-body-sm font-semibold text-error flex items-center gap-1">
              <Icon name="warning" size={15} />
              {t('ev.availabilityOld', { when: instantLabels(readAt, clock).whenInSentence, ago: agoInBrackets(readAt, awayClock) ?? '' })}
            </p>
            <p className="text-[12px] mt-1 text-on-surface-variant">
              {t('ev.availabilityThen', { counts })}
              {published < s.n && ` · ${t('ev.partialReading', { n: published, total: s.n })}`}
            </p>
          </>
        ) : (
          <p className="text-body-sm text-on-surface-variant">{t('ev.availabilityNotPublished')}</p>
        )}
      </section>

      <section className="mt-2 rounded-xl bg-surface-container-high/60 px-3 py-2.5" aria-label={t('ev.price')}>
        <h3 className="text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold mb-1">{t('ev.price')}</h3>
        <PriceBlock s={s} localeTag={localeTag} t={t} />
      </section>

      {source && (
        <p className="text-[11px] text-on-surface-variant mt-2">
          {t('ev.source')}{' '}
          <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">
            {source.name}
          </a>{' '}
          (
          <a href={source.licenceUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-primary">
            {source.licence}
          </a>
          )
        </p>
      )}

      <button
        onClick={onRoute}
        disabled={routeLoading}
        className="w-full mt-3 bg-primary text-on-primary py-2.5 rounded-full text-body-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-transform disabled:opacity-70"
      >
        <Icon name={routeLoading ? 'progress_activity' : 'directions'} size={18} />
        {routeLoading ? t('route.loading') : t('common.directions')}
      </button>
    </div>
  );
}

function Count({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-on-surface">
      <span className="w-2.5 h-2.5 rounded-full" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

function PriceBlock({ s, localeTag, t }: { s: EvStation; localeTag: string; t: (k: MessageKey, p?: Record<string, string | number>) => string }) {
  if (s.tesla) {
    return (
      <p className="text-body-sm text-on-surface flex items-center gap-1.5">
        <Icon name="smartphone" size={16} />
        {t('ev.priceTesla')}
      </p>
    );
  }
  const tariff = evTariffOf(s);
  if (!tariff) return <p className="text-body-sm text-on-surface-variant">{t('ev.priceNotPublished')}</p>;
  const day = new Date(`${tariff.d}T00:00:00Z`);
  const date = Number.isNaN(day.getTime()) ? tariff.d : day.toLocaleDateString(localeTag, { timeZone: 'UTC' });
  const lines = tariffLines(tariff, localeTag, {
    session: (v) => t('ev.priceSession', { v }),
    tier: (kw) => t('ev.priceTier', { kw }),
    notPublished: t('ev.priceTierNotPublished'),
  });
  const single = lines.length === 1 && !lines[0].label;
  return (
    <>
      {single ? (
        <p className={`${lines[0].amounts.length > 18 ? 'text-body-lg' : 'text-headline-md'} font-bold text-on-surface tabular-nums`}>{lines[0].amounts}</p>
      ) : (
        <ul className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-0.5 tabular-nums">
          {lines.map((l) => (
            <li key={l.label ?? l.amounts} className="contents">
              <span className="text-body-sm text-on-surface-variant whitespace-nowrap">{l.label}</span>
              <span className={l.missing ? 'text-body-sm text-on-surface-variant' : 'text-body-lg font-bold text-on-surface'}>{l.amounts}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[12px] text-on-surface-variant mt-0.5">{t('ev.priceDeclared', { date })}</p>
      <p className="text-[11px] text-on-surface-variant mt-0.5">{t('ev.priceExtra')}</p>
    </>
  );
}

export default EvStationCard;
