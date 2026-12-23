import { useEffect, useSyncExternalStore } from 'react';
import { fetchMeta } from '../lib/data';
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
 * and Settings: a list of 50 cards still makes ONE request per refresh
 * (fetchMeta also shares its in-flight promise).
 */
let snapshot: MetaSnapshot = { meta: null, at: 0 };
let loadedVersion = -1;
const listeners = new Set<() => void>();

function load(version: number) {
  if (loadedVersion === version) return;
  loadedVersion = version;
  fetchMeta().then((meta) => {
    // No copy at all (offline first launch): no indicator rather than a guess.
    if (!meta) return;
    snapshot = { meta, at: Date.now() };
    listeners.forEach((l) => l());
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function useMeta(): MetaSnapshot {
  const version = useForegroundRefresh();
  useEffect(() => load(version), [version]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
