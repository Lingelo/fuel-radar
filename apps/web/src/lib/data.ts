import { activeLocaleTag, translate } from '../i18n';
import type { MetaData, Station, StationHistoryData } from '../types';
import { createDataStore, dataOf, isList, isRecord, type DataRead } from './dataFile';
import { calendarDaysAgo } from './dayLabel';
import { formatDayAge, formatInstantAge } from './priceAge';
import type { FileRead } from './viewportStations';

const DATA = `${import.meta.env.BASE_URL}data/`;

/*
 * What a read says (read, absent, failed with the last good copy) and how
 * copies are kept is one rule for every file: lib/dataFile.ts.
 *
 * `cache: 'no-cache'` makes the browser revalidate with GitHub Pages
 * (cheap 304) instead of trusting its HTTP cache for up to 10 minutes.
 */
const init: RequestInit = { cache: 'no-cache' };
const stationFiles = createDataStore<Station[]>({ url: (dept) => `${DATA}departments/${dept}.json`, isValid: isList, init });
const deptHistories = createDataStore<StationHistoryData>({ url: (dept) => `${DATA}history/${dept}.json`, isValid: isRecord, init });

/** A single file at the root of data/. */
function rootFile<T>(name: string) {
  const store = createDataStore<T>({ url: (key) => DATA + key, isValid: isRecord, init });
  return { read: () => store.read(name), invalidate: store.invalidate };
}
const metaFile = rootFile<MetaData>('meta.json');
const nationalFile = rootFile<NationalHistory>('history.json');
const countriesFile = rootFile<CountriesHistory>('history-countries.json');

/** Mark station data stale so the next read re-fetches it. */
export function invalidateStations(): void {
  stationFiles.invalidate();
  metaFile.invalidate();
}

/** Mark history data stale so the next read re-fetches it. */
export function invalidateHistory(): void {
  deptHistories.invalidate();
  nationalFile.invalidate();
  countriesFile.invalidate();
}

/**
 * One station file, saying what happened (SPEC A9): read, absent (404: a zone
 * without station), or failed — with the last good copy when there is one.
 * The radius and the view share their files.
 */
export async function readDepartment(dept: string): Promise<FileRead> {
  const r = await stationFiles.read(dept);
  return r.status === 'ok' ? { status: 'ok', stations: r.data } : r;
}

/** A station file; `[]` when absent or unreachable without a copy (callers that need the difference use readDepartment). */
export async function fetchDepartment(dept: string): Promise<Station[]> {
  return dataOf(await stationFiles.read(dept)) ?? [];
}

/** Station files already in memory, whatever their age (SPEC A13: a pin's page opens without a new lookup). */
export function loadedDepartments(): [string, Station[]][] {
  return stationFiles.loaded();
}

export async function fetchDepartments(depts: string[]): Promise<Station[]> {
  const results = await Promise.all(depts.map(fetchDepartment));
  return results.flat();
}

export const readMeta = (): Promise<DataRead<MetaData>> => metaFile.read();

export async function fetchMeta(): Promise<MetaData | null> {
  return dataOf(await readMeta());
}

export interface NationalHistory {
  fuels: Record<string, [number, number][]>;
  updated?: string;
}

export const readNationalHistory = (): Promise<DataRead<NationalHistory>> => nationalFile.read();

export async function fetchNationalHistory(): Promise<NationalHistory | null> {
  return dataOf(await readNationalHistory());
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

export const readCountriesHistory = (): Promise<DataRead<CountriesHistory>> => countriesFile.read();

export async function fetchCountriesHistory(): Promise<CountriesHistory | null> {
  return dataOf(await readCountriesHistory());
}

/** Per-station price history of a whole department; absent for Spain and Portugal (no such file). */
export const readDeptHistory = (dept: string): Promise<DataRead<StationHistoryData>> => deptHistories.read(dept);

/** Same, `{}` when absent or unreachable without a copy. */
export async function fetchDeptHistory(dept: string): Promise<StationHistoryData> {
  return dataOf(await readDeptHistory(dept)) ?? {};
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
