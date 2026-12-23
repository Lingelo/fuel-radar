import { useCallback, useState } from 'react';
import { MESSAGES } from '../i18n/messages';
import { useI18n } from '../i18n';
import { stationCountry } from '../lib/freshness';
import { priceAge, priceAgeView, type PriceAgeView } from '../lib/priceAge';
import { deviceTimeZone, stationTimeZone } from '../lib/readingTime';
import { useSettings } from '../state/SettingsContext';
import type { FuelPrice, MetaData, Station } from '../types';
import { useMeta } from './useMeta';

/**
 * The freshness clock of a view: useMeta's `at` once meta.json is read, else
 * the time this component mounted. Without meta.json (offline first launch)
 * `at` stays 0 forever, and ages computed against 1970 would be absurd; the
 * mount time keeps « aujourd'hui / hier / il y a N j » right, and with no meta
 * there is no country alert to raise anyway.
 */
export function useFreshnessClock(): { meta: MetaData | null; now: number } {
  const { meta, at } = useMeta();
  const [mountedAt] = useState(() => Date.now());
  return { meta, now: at > 0 ? at : mountedAt };
}

/**
 * `(station, fuelPrice) → PriceAgeView` for a view (SPEC A4), on the station's
 * clock (its position tells the Canaries from Madrid). meta.json comes
 * from the shared useMeta(): no request per station. `countryShownElsewhere`:
 * the view already carries the country indicator (StaleReading,
 * PriceSourceLine), so the price only warns about its own age.
 */
export function usePriceAgeView({ countryShownElsewhere }: { countryShownElsewhere: boolean }): (station: Station, fuelPrice: FuelPrice | null | undefined) => PriceAgeView {
  const { meta, now } = useFreshnessClock();
  const { showStaleWarning } = useSettings();
  const { locale, localeTag } = useI18n();
  const device = deviceTimeZone();
  return useCallback(
    (station, fuelPrice) => {
      const age = priceAge(station.id, fuelPrice, meta, now, stationTimeZone(stationCountry(station.id), station.lat, station.lng));
      return priceAgeView(age, { showStaleWarning, countryShownElsewhere }, MESSAGES[locale], localeTag, undefined, device);
    },
    [meta, now, showStaleWarning, countryShownElsewhere, locale, localeTag, device],
  );
}
