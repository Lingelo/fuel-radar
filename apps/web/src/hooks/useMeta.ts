import { useEffect, useSyncExternalStore } from 'react';
import { readMeta } from '../lib/data';
import { dataOf } from '../lib/dataFile';
import type { MetaData } from '../types';
import { useForegroundRefresh } from './useForegroundRefresh';

export interface MetaSnapshot {
  /** Last meta.json read (kept when a later fetch fails); null until one succeeds. */
  meta: MetaData | null;
  /**
   * When `meta` was read (epoch ms): the "now" of the freshness decisions, so
   * components never call Date.now() while rendering. Refreshed with the app
   * (foreground return, every 30 min on screen — useForegroundRefresh).
   */
  at: number;
}

/*
 * One app-wide copy of meta.json, shared by the banner, every station card
 * and Settings: a list of 50 cards still makes ONE request per refresh.
 */
let snapshot: MetaSnapshot = { meta: null, at: 0 };
/** Latest refresh asked for, and the one whose meta.json was really read (SPEC R5: a failure is not). */
let wantedVersion = -1;
let readVersion = -1;
let pending: { version: number; done: Promise<void> } | null = null;
const listeners = new Set<() => void>();

async function readFor(version: number): Promise<void> {
  const read = await readMeta();
  if (version !== wantedVersion) return; // refreshed meanwhile: a newer read is on its way
  pending = null;
  if (read.status !== 'error') readVersion = version;
  const meta = dataOf(read);
  // No copy at all (offline first launch): no indicator rather than a guess.
  if (!meta) return;
  snapshot = { meta, at: Date.now() };
  listeners.forEach((l) => l());
}

/** Reads meta.json once per refresh; after a failure, the next screen that needs it asks again. */
export function loadMeta(version: number): Promise<void> {
  if (readVersion === version) return Promise.resolve();
  if (pending?.version === version) return pending.done;
  wantedVersion = version;
  const done = readFor(version);
  pending = { version, done };
  return done;
}

/** « Réessayer »: asks again only if the last read failed. */
export const retryMeta = (): Promise<void> => loadMeta(wantedVersion);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const currentMeta = (): MetaSnapshot => snapshot;

export function useMeta(): MetaSnapshot {
  const version = useForegroundRefresh();
  useEffect(() => {
    void loadMeta(version);
  }, [version]);
  return useSyncExternalStore(subscribe, currentMeta, currentMeta);
}
