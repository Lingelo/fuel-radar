import { useEffect, useMemo, useState } from 'react';
import { useForegroundRefresh } from '../hooks/useForegroundRefresh';
import { retryMeta } from '../hooks/useMeta';
import {
  readCountriesHistory,
  readNationalHistory,
  timeAgo,
  type CountriesHistory,
  type NationalHistory,
  type TrendScope,
} from '../lib/data';
import { dataOf, type DataRead } from '../lib/dataFile';
import { trendsNotice } from '../lib/loadNotices';
import { FUEL_LABELS, FUEL_TYPES, type FuelType } from '../types';
import { useI18n } from '../i18n';
import { Icon } from '../components/Icon';
import { LoadNotice } from '../components/LoadNotice';
import { PriceChart } from '../components/PriceChart';
import { ScreenHeader } from '../components/ScreenHeader';
import { formatPrice, formatPercent } from '../lib/format';

/** Series colors lifted for readability on the dark background. */
const FUEL_COLORS: Record<FuelType, string> = {
  Gazole: '#FB923C',
  E10: '#2DD4BF',
  SP95: '#4ADE80',
  SP98: '#60A5FA',
  E85: '#A78BFA',
  GPLc: '#A3A3A3',
};

export function TrendsScreen() {
  const { t } = useI18n();
  const RANGES = [
    { label: t('trends.range30'), days: 30 },
    { label: t('trends.range90'), days: 90 },
    { label: t('trends.range365'), days: 365 },
  ] as const;
  const [national, setNational] = useState<DataRead<NationalHistory> | null>(null);
  const [countries, setCountries] = useState<DataRead<CountriesHistory> | null>(null);
  const data = national && dataOf(national);
  const countriesData = countries && dataOf(countries);
  const [scope, setScope] = useState<TrendScope>('FR');
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState<30 | 90 | 365>(90);
  const [activeFuels, setActiveFuels] = useState<Set<FuelType>>(
    new Set<FuelType>(['Gazole', 'SP95', 'E10', 'SP98']),
  );
  const [fullscreen, setFullscreen] = useState(false);

  // Re-read when the app resumes after a while (installed PWA).
  const refreshVersion = useForegroundRefresh();
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.all([readNationalHistory(), readCountriesHistory()]).then(([nationalRead, countriesRead]) => {
      if (cancelled) return;
      setNational(nationalRead);
      setCountries(countriesRead);
      setLoading(false);
      setRetrying(false);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshVersion, attempt]);
  const retry = () => {
    setRetrying(true);
    setAttempt((n) => n + 1);
    void retryMeta();
  };
  const notice = trendsNotice(scope, national, countries);

  // France keeps its deep series rebuilt from the official yearly archive;
  // the other scopes only exist in the day-by-day accumulator file.
  const fuelSeries: Record<string, [number, number][]> = useMemo(() => {
    if (scope === 'FR') return data?.fuels ?? countriesData?.countries?.FR ?? {};
    return countriesData?.countries?.[scope] ?? {};
  }, [scope, data, countriesData]);

  const updatedAt = scope === 'FR' ? data?.updated : countriesData?.updated;

  // Lock body scroll while in fullscreen.
  useEffect(() => {
    if (!fullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [fullscreen]);

  // Allow Escape to close fullscreen.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const series = useMemo(() => {
    const cutoff = Date.now() - days * 86400_000;
    return FUEL_TYPES.filter((f) => activeFuels.has(f))
      .map((f) => {
        const arr = (fuelSeries[f] ?? []).filter(([t]) => t >= cutoff);
        return { fuel: f, points: arr };
      })
      .filter((s) => s.points.length > 0);
  }, [fuelSeries, days, activeFuels]);

  const latest = (fuel: FuelType): { price: number; date: number } | null => {
    const arr = fuelSeries[fuel] ?? [];
    if (arr.length === 0) return null;
    const [t, p] = arr[arr.length - 1];
    return { price: p, date: t };
  };

  const yearChange = (fuel: FuelType): number | null => {
    const arr = fuelSeries[fuel] ?? [];
    if (arr.length < 2) return null;
    const cutoff = Date.now() - 365 * 86400_000;
    const past = arr.find(([t]) => t >= cutoff)?.[1] ?? arr[0][1];
    const last = arr[arr.length - 1][1];
    return ((last - past) / past) * 100;
  };

  const toggleFuel = (f: FuelType) => {
    setActiveFuels((s) => {
      const next = new Set(s);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  };

  const SCOPES: { id: TrendScope; label: string }[] = [
    { id: 'FR', label: t('trends.countryFR') },
    { id: 'ES', label: t('trends.countryES') },
    { id: 'PT', label: t('trends.countryPT') },
    { id: 'ALL', label: t('trends.scopeAll') },
  ];
  const scopeLabel = SCOPES.find((s) => s.id === scope)!.label;

  // ES/PT/global series grow one point per day since they cannot be
  // backfilled — tell the user why the chart looks so empty at first.
  const maxPoints = Math.max(0, ...FUEL_TYPES.map((f) => (fuelSeries[f] ?? []).length));
  // Never after a failure: the series is not young, it could not be read.
  const shortHistory = !loading && notice !== 'error' && maxPoints < 7;

  const ScopeSwitch = (
    <div className="flex gap-2 overflow-x-auto no-scrollbar">
      {SCOPES.map((s) => (
        <button
          key={s.id}
          onClick={() => setScope(s.id)}
          className={[
            'shrink-0 px-3 py-1.5 rounded-full text-label-caps font-bold tracking-wider whitespace-nowrap transition-colors',
            scope === s.id
              ? 'bg-secondary text-on-secondary shadow-sm'
              : 'bg-surface-container-lowest text-on-surface border border-outline-variant hover:border-secondary',
          ].join(' ')}
        >
          {s.label}
        </button>
      ))}
    </div>
  );

  const RangeSwitch = (
    <div className="flex gap-1 bg-surface-container-lowest rounded-lg p-1 border border-surface-variant">
      {RANGES.map((r) => (
        <button
          key={r.days}
          onClick={() => setDays(r.days as 30 | 90 | 365)}
          className={[
            'px-3 py-1 rounded text-body-sm transition-colors',
            days === r.days
              ? 'bg-secondary text-on-secondary font-medium'
              : 'text-on-surface hover:bg-surface-container',
          ].join(' ')}
        >
          {r.label}
        </button>
      ))}
    </div>
  );

  const Legend = (
    <div className="flex flex-wrap gap-3">
      {series.map((s) => (
        <span key={s.fuel} className="flex items-center gap-1 text-body-sm text-on-surface">
          <span
            className="w-3 h-3 rounded-full inline-block"
            style={{ background: FUEL_COLORS[s.fuel] }}
          />
          {FUEL_LABELS[s.fuel]}
        </span>
      ))}
    </div>
  );

  return (
    <>
      <div className="h-full overflow-y-auto">
        <ScreenHeader title={t('trends.title')} />
        <main className="max-w-5xl mx-auto px-md py-lg space-y-lg">
          <header className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-body-sm text-on-surface-variant flex-1 min-w-[200px]">
              {t('trends.subtitle', { scope: scopeLabel })}{' '}
              {updatedAt && `${t('time.updated', { time: timeAgo(updatedAt) })}.`}
            </p>
            {RangeSwitch}
          </header>

          {ScopeSwitch}

          {notice && (
            <LoadNotice
              kind={notice}
              text={t(notice === 'error' ? 'load.historyError' : 'load.stale')}
              retryLabel={t('common.retry')}
              onRetry={retry}
              busy={retrying}
            />
          )}

          {shortHistory && (
            <p className="text-body-sm text-on-surface-variant bg-surface-container-lowest border border-outline-variant rounded-xl px-md py-sm flex items-start gap-2">
              <Icon name="info" size={16} className="shrink-0 mt-0.5" />
              <span>{t('trends.shortHistory')}</span>
            </p>
          )}

          {/* KPI cards */}
          <section className="grid grid-cols-2 md:grid-cols-3 gap-gutter">
            {FUEL_TYPES.filter((f) => latest(f) !== null).map((f) => {
              const lat = latest(f)!;
              const yc = yearChange(f);
              return (
                <button
                  key={f}
                  onClick={() => toggleFuel(f)}
                  className={[
                    'bg-surface-container-lowest rounded-xl p-md text-left border transition-colors',
                    activeFuels.has(f) ? 'border-secondary' : 'border-surface-variant opacity-60',
                  ].join(' ')}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className="w-3 h-3 rounded-full inline-block"
                      style={{ background: FUEL_COLORS[f] }}
                    />
                    <span className="text-label-caps font-bold tracking-wider text-on-surface">{FUEL_LABELS[f]}</span>
                  </div>
                  <div className="text-headline-lg font-bold text-on-surface whitespace-nowrap">
                    {formatPrice(lat.price)} €
                  </div>
                  {yc !== null && (
                    <div
                      className={[
                        'text-body-sm flex items-center gap-1 mt-1',
                        yc < 0 ? 'text-tertiary' : 'text-error',
                      ].join(' ')}
                    >
                      <Icon name={yc < 0 ? 'trending_down' : 'trending_up'} size={14} />
                      {t('trends.yearChange', { pct: formatPercent(yc) })}
                    </div>
                  )}
                </button>
              );
            })}
          </section>

          {/* Chart */}
          <section className="bg-surface-container-lowest p-md rounded-xl shadow-[0_4px_6px_-1px_rgba(0,0,0,0.05)] border border-surface-container-highest">
            <div className="flex items-center justify-between mb-sm">
              <h2 className="text-headline-md font-semibold text-on-surface flex items-center gap-2">
                <Icon name="insights" className="text-secondary" />
                {t('trends.evolution')}
              </h2>
              <button
                onClick={() => setFullscreen(true)}
                className="text-body-sm text-primary px-2.5 py-1 rounded-lg hover:bg-surface-container active:scale-95 transition-transform flex items-center gap-1"
                aria-label={t('trends.fullscreenShow')}
                title={t('trends.fullscreen')}
              >
                <Icon name="fullscreen" size={18} /> {t('trends.fullscreen')}
              </button>
            </div>
            {loading ? (
              <p className="text-body-sm text-on-surface-variant py-lg text-center">{t('common.loading')}</p>
            ) : notice === 'error' && maxPoints === 0 ? null : ( // the notice above says why there is no curve
              <PriceChart series={series} fuelColors={FUEL_COLORS} />
            )}
            <div className="mt-sm">{Legend}</div>
            <p className="text-body-sm text-on-surface-variant mt-2">
              {t('trends.tapHint')}
            </p>
          </section>
        </main>
      </div>

      {/* Fullscreen overlay */}
      {fullscreen && (
        <div className="fixed inset-0 z-[1300] bg-background flex flex-col">
          <header className="flex items-center justify-between gap-2 px-4 h-14 border-b border-outline-variant bg-surface-container-lowest shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Icon name="insights" className="text-secondary" />
              <h2 className="text-headline-md font-semibold text-on-surface truncate">
                {t('trends.evolutionNational', { scope: scopeLabel })}
              </h2>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {RangeSwitch}
              <button
                onClick={() => setFullscreen(false)}
                className="p-2 rounded-full hover:bg-surface-container active:scale-95 transition-transform"
                aria-label={t('trends.fullscreenExit')}
                title={t('trends.closeEsc')}
              >
                <Icon name="close" />
              </button>
            </div>
          </header>
          <div className="flex-1 min-h-0 px-4 py-4 flex flex-col gap-3">
            <div className="flex flex-wrap gap-2 shrink-0">
              {FUEL_TYPES.filter((f) => latest(f) !== null).map((f) => (
                <button
                  key={f}
                  onClick={() => toggleFuel(f)}
                  className={[
                    'px-3 py-1.5 rounded-full text-label-caps font-bold tracking-wider transition-colors flex items-center gap-1.5',
                    activeFuels.has(f)
                      ? 'bg-secondary text-on-secondary'
                      : 'bg-surface-container border border-outline-variant text-on-surface-variant',
                  ].join(' ')}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: FUEL_COLORS[f] }}
                  />
                  {FUEL_LABELS[f]}
                </button>
              ))}
            </div>
            <div className="bg-surface-container-lowest rounded-xl p-3 border border-surface-variant flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0">
                <PriceChart series={series} fuelColors={FUEL_COLORS} size="fullscreen" />
              </div>
              <p className="text-body-sm text-on-surface-variant text-center mt-2 shrink-0">
                {t('trends.dragHint')}
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
