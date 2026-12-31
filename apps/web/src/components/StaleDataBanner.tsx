import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useMeta } from '../hooks/useMeta';
import { useI18n } from '../i18n';
import { MESSAGES } from '../i18n/messages';
import { dismissReadings, isBannerVisible, staleCountries, type CountryReading } from '../lib/freshness';
import { staleCountryText } from '../lib/priceAge';
import { countryTimeZone, deviceTimeZone } from '../lib/readingTime';
import type { CountryCode } from '../types';
import { Icon } from './Icon';

const STORAGE_KEY = 'stale-banner-dismissed';

/*
 * Dismissal is per session and per country reading (dismissReadings): shared by
 * the two instances (desktop sidebar, mobile map overlay) so hiding one hides
 * both, and back as soon as another late country is in view.
 */
function readDismissed(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage unavailable (private mode): dismissal lasts until reload
  }
}
let dismissed = readDismissed();
const listeners = new Set<() => void>();

function dismiss(list: readonly CountryReading[]) {
  dismissed = dismissReadings(dismissed, list);
  try {
    sessionStorage.setItem(STORAGE_KEY, dismissed);
  } catch {
    // ignore: the in-memory value still hides it
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const getDismissed = () => dismissed;

interface Props {
  /** Countries on screen (useViewportStations): the others have nothing to warn about here. */
  countries: readonly CountryCode[];
  className?: string;
  /** Rendered height in px (0 when hidden), so overlays below it can move down. */
  onHeightChange?: (px: number) => void;
}

/**
 * « Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h) »
 * for each country on screen not refreshed (isCountryLate: `stale` for more than
 * 6 h, or a reading older than 48 h). On the country's clock, like its stations' prices.
 */
export function StaleDataBanner({ countries, className = '', onHeightChange }: Props) {
  const { t, locale, localeTag } = useI18n();
  const { meta, at } = useMeta();
  const dismissedKey = useSyncExternalStore(subscribe, getDismissed, getDismissed);
  const list = staleCountries(meta, at).filter((r) => countries.includes(r.country) && isBannerVisible([r], dismissedKey));
  const visible = list.length > 0;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!onHeightChange) return;
    const el = ref.current;
    if (!visible || !el) {
      onHeightChange(0);
      return;
    }
    const ro = new ResizeObserver(() => onHeightChange(el.offsetHeight));
    ro.observe(el);
    return () => {
      ro.disconnect();
      onHeightChange(0);
    };
  }, [visible, onHeightChange]);

  if (!visible) return null;
  return (
    <div
      ref={ref}
      role="status"
      className={`bg-surface-container text-on-surface border border-error rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.45)] px-3 py-2 flex items-start gap-2 text-body-sm ${className}`}
    >
      <Icon name="warning" size={18} filled className="text-error shrink-0 mt-px" />
      <div className="min-w-0 flex-1" title={t('stale.country')}>
        {list.map((r) => (
          <p key={r.country} className="leading-5">
            {staleCountryText('stale.banner', r, MESSAGES[locale], localeTag, at, countryTimeZone(r.country), deviceTimeZone())}
          </p>
        ))}
        <span className="sr-only">{t('stale.country')}</span>
      </div>
      <button
        type="button"
        onClick={() => dismiss(list)}
        className="shrink-0 -my-1 -mr-1 px-2 py-1 rounded-lg text-body-sm font-semibold text-primary hover:bg-surface-container-high active:scale-95 transition-transform"
      >
        {t('stale.dismiss')}
      </button>
    </div>
  );
}
