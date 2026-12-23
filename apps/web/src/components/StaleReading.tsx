import { useMeta } from '../hooks/useMeta';
import { useI18n } from '../i18n';
import { formatReading, stationReading } from '../lib/freshness';
import { Icon } from './Icon';

const COUNTRY_KEYS = { FR: 'trends.countryFR', ES: 'trends.countryES', PT: 'trends.countryPT' } as const;

/**
 * « Relevé Espagne du 21/12/2026 02:30 » on a station whose COUNTRY reading is
 * older than 48 h — in addition to the station's own timestamp, and whatever
 * showStaleWarning says (it is about the source, not a preference). Nothing
 * otherwise. meta.json comes from the shared useMeta(): no request per station.
 */
export function StaleReading({ stationId, className = '' }: { stationId: number; className?: string }) {
  const { t, localeTag } = useI18n();
  const { meta, at } = useMeta();
  const reading = stationReading(meta, stationId, at);
  if (!reading) return null;
  return (
    <p className={`text-body-sm text-error flex items-start gap-1 ${className}`} title={t('stale.country')}>
      <Icon name="warning" size={14} filled className="shrink-0 mt-0.5" />
      <span>
        {t('stale.reading', { country: t(COUNTRY_KEYS[reading.country]), date: formatReading(reading.lastUpdate, localeTag) })}
        <span className="sr-only"> — {t('stale.country')}</span>
      </span>
    </p>
  );
}
