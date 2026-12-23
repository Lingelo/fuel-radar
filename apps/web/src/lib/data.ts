import { activeLocaleTag, translate } from '../i18n';
import type { MetaData, Station, StationHistoryData } from '../types';
import { calendarDaysAgo } from './dayLabel';
import { formatDayAge, formatInstantAge } from './priceAge';
import type { FileRead } from './viewportStations';

const BASE = import.meta.env.BASE_URL;

/*
 * In-memory caches are tagged with a generation. Invalidating bumps the
 * generation instead of clearing: the next read goes back to the network
 * (the service worker is NetworkFirst, so it only falls back to its cache
 * when offline), and if that fails we keep serving the last good copy
 * rather than blanking the screen.
 *
 * `cache: 'no-cache'` makes the browser revalidate with GitHub Pages
 * (cheap 304) instead of trusting its HTTP cache for up to 10 minutes.
 */
interface Entry<T> {
  gen: number;
  data: T;
}
let stationGen = 0;
let historyGen = 0;
const deptCache = new Map<string, Entry<Station[]>>();
const historyCache = new Map<string, Entry<StationHistoryData>>();
let metaPromise: Promise<MetaData | null> | null = null;
let lastMeta: MetaData | null = null;

const NO_CACHE: RequestInit = { cache: 'no-cache' };

/** Mark station data stale so the next read re-fetches it. */
export function invalidateStations(): void {
  stationGen += 1;
  metaPromise = null;
}

/** Mark history data stale so the next read re-fetches it. */
export function invalidateHistory(): void {
  historyGen += 1;
  nationalPromise = null;
  countriesPromise = null;
}

/**
 * Fetch a JSON data file. Returns `null` when the file legitimately does
 * not exist (404, or an HTML error page), throws on network failure so
 * callers can fall back to what they already have.
 */
async function fetchJson<T>(path: string): Promise<T | null> {
  const res = await fetch(`${BASE}data/${path}`, NO_CACHE);
  if (!res.ok) return null;
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('json')) return null;
  return (await res.json()) as T;
}

/**
 * One station file, saying what happened (SPEC A9): read, absent (404: a zone
 * without station), or failed — with the last good copy when there is one.
 * Same cache as fetchDepartment: the radius and the view share their files.
 */
export async function readDepartment(dept: string): Promise<FileRead> {
  const hit = deptCache.get(dept);
  if (hit && hit.gen === stationGen) return { status: 'ok', stations: hit.data };
  try {
    const data = await fetchJson<Station[]>(`departments/${dept}.json`);
    deptCache.set(dept, { gen: stationGen, data: data ?? [] });
    return data ? { status: 'ok', stations: data } : { status: 'absent' };
  } catch {
    // Offline / flaky network: keep the previous copy, retry on next read.
    return { status: 'error', cached: hit?.data ?? null };
  }
}

/** A station file; `[]` when absent or unreachable without a copy (callers that need the difference use readDepartment). */
export async function fetchDepartment(dept: string): Promise<Station[]> {
  const r = await readDepartment(dept);
  return r.status === 'ok' ? r.stations : r.status === 'error' ? (r.cached ?? []) : [];
}

/** Station files already in memory, whatever their age (SPEC A13: a pin's page opens without a new lookup). */
export function loadedDepartments(): [string, Station[]][] {
  return [...deptCache].map(([key, e]) => [key, e.data]);
}

export async function fetchDepartments(depts: string[]): Promise<Station[]> {
  const results = await Promise.all(depts.map(fetchDepartment));
  return results.flat();
}

export async function fetchMeta(): Promise<MetaData | null> {
  if (!metaPromise) {
    metaPromise = fetchJson<MetaData>('meta.json')
      .then((m) => (lastMeta = m ?? lastMeta))
      .catch(() => {
        metaPromise = null;
        return lastMeta;
      });
  }
  return metaPromise;
}

export interface NationalHistory {
  fuels: Record<string, [number, number][]>;
  updated?: string;
}

let nationalPromise: Promise<NationalHistory | null> | null = null;
let lastNational: NationalHistory | null = null;
export async function fetchNationalHistory(): Promise<NationalHistory | null> {
  if (!nationalPromise) {
    nationalPromise = fetchJson<NationalHistory>('history.json')
      .then((d) => (lastNational = d ?? lastNational))
      .catch(() => {
        nationalPromise = null;
        return lastNational;
      });
  }
  return nationalPromise;
}

export type TrendScope = 'ALL' | 'FR' | 'ES' | 'PT';

/**
 * Daily national averages accumulated per country ('ALL' = the three
 * countries together) by scripts/generate-history-countries.mjs. Unlike the
 * French history.json there is no yearly archive behind it, so young series
 * may only hold a handful of points.
 */
export interface CountriesHistory {
  countries: Partial<Record<TrendScope, Record<string, [number, number][]>>>;
  updated?: string;
}

let countriesPromise: Promise<CountriesHistory | null> | null = null;
let lastCountries: CountriesHistory | null = null;
export async function fetchCountriesHistory(): Promise<CountriesHistory | null> {
  if (!countriesPromise) {
    countriesPromise = fetchJson<CountriesHistory>('history-countries.json')
      .then((d) => (lastCountries = d ?? lastCountries))
      .catch(() => {
        countriesPromise = null;
        return lastCountries;
      });
  }
  return countriesPromise;
}

/** Fetch per-station price history for a whole department. Returns {} if missing or non-JSON. */
export async function fetchDeptHistory(dept: string): Promise<StationHistoryData> {
  const hit = historyCache.get(dept);
  if (hit && hit.gen === historyGen) return hit.data;
  try {
    const data = (await fetchJson<StationHistoryData>(`history/${dept}.json`)) ?? {};
    historyCache.set(dept, { gen: historyGen, data });
    return data;
  } catch {
    return hit?.data ?? {};
  }
}

/**
 * Age of a reading (Settings, Trends). Same rules as the station prices
 * (lib/priceAge.ts): a bare day says which day, never hours since a made-up
 * midnight; an instant reads in hours up to 48 h (« il y a 32 h », not « 1 j »).
 */
export function timeAgo(isoOrYmd: string): string {
  const calendarDays = calendarDaysAgo(isoOrYmd, new Date());
  if (calendarDays !== null) return formatDayAge(isoOrYmd, calendarDays, translate, activeLocaleTag());
  const t = new Date(isoOrYmd).getTime();
  if (Number.isNaN(t)) return isoOrYmd;
  return formatInstantAge(Date.now() - t, t, translate, activeLocaleTag());
}
