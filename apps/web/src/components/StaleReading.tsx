import { useMeta } from '../hooks/useMeta';
import { useI18n } from '../i18n';
import { MESSAGES } from '../i18n/messages';
import { stationReading } from '../lib/freshness';
import { staleCountryText } from '../lib/priceAge';
import { deviceTimeZone, stationTimeZone } from '../lib/readingTime';
import type { Station } from '../types';
import { Icon } from './Icon';

/**
 * « Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h) » on
 * a station whose country is not refreshed (isCountryLate: `stale` for more
 * than 6 h, or a reading older than 48 h) — in addition to the station's own
 * timestamp, and whatever showStaleWarning says (it is about the source, not a
 * preference). Nothing otherwise. It is the country indicator of the station
 * card and the popover (SPEC A4). meta.json comes from the shared useMeta(): no
 * request per station. The time is the station's (SPEC A2), like its price's.
 */
export function StaleReading({ station, className = '' }: { station: Station; className?: string }) {
  const { t, locale, localeTag } = useI18n();
  const { meta, at } = useMeta();
  const reading = stationReading(meta, station.id, at);
  if (!reading) return null;
  const timeZone = stationTimeZone(reading.country, station.lat, station.lng);
  return (
    <p className={`text-body-sm text-error flex items-start gap-1 ${className}`} title={t('stale.country')}>
      <span aria-hidden="true" className="shrink-0 inline-flex mt-0.5">
        <Icon name="warning" size={14} filled />
      </span>
      <span>
        {staleCountryText('stale.reading', reading, MESSAGES[locale], localeTag, at, timeZone, deviceTimeZone())}
        <span className="sr-only"> — {t('stale.country')}</span>
      </span>
    </p>
  );
}
