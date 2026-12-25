// Finding the station of a page (SPEC A13, R4): where it is, and whether the
// answer can be trusted. Reads are injected and runtime imports carry their
// .ts extension, so node --test loads this file.
import type { Station } from '../types';
import { findLoadedStation, type FileRead, type IndexRead, type LoadOutcome } from './viewportStations.ts';

export interface StationLookup {
  station: Station | null;
  /** Data-file key of the station (also the key of its history). */
  key: string | null;
  /** Stations of the same file: per-fuel colour references (SPEC R5). */
  neighbours: Station[];
  /** Without a station: 'failed' = not every file was read, so it may exist. */
  outcome: LoadOutcome;
}

interface Sources {
  /** Files already in memory. */
  loaded: Iterable<readonly [string, readonly Station[]]>;
  /** Files to search when none in memory holds the station. */
  zones: () => Promise<{ keys: readonly string[]; index: IndexRead }>;
  read: (key: string) => Promise<FileRead>;
}

const stationsOf = (r: FileRead): Station[] => (r.status === 'ok' ? r.stations : r.status === 'error' ? (r.cached ?? []) : []);

export async function lookupStation(id: number, { loaded, zones, read }: Sources): Promise<StationLookup> {
  // First the files already loaded: a pin of the visible area can be far from
  // the searched position (Gipuzkoa seen from Bayonne). Its file is read again
  // (fresh copy if it was refreshed meanwhile).
  const known = findLoadedStation(loaded, id);
  if (known) {
    const file = await read(known.key);
    const neighbours = stationsOf(file);
    return {
      station: neighbours.find((s) => s.id === id) ?? known.station,
      key: known.key,
      neighbours,
      outcome: file.status === 'error' ? 'stale' : 'ok',
    };
  }

  const { keys, index } = await zones();
  let everythingRead = index === 'ok';
  for (const key of keys) {
    const file = await read(key);
    const neighbours = stationsOf(file);
    const station = neighbours.find((s) => s.id === id);
    if (station) return { station, key, neighbours, outcome: file.status === 'error' ? 'stale' : 'ok' };
    // Not in an old copy proves nothing: the station can be newer than it.
    if (file.status === 'error') everythingRead = false;
  }
  return { station: null, key: null, neighbours: [], outcome: everythingRead ? 'ok' : 'failed' };
}
