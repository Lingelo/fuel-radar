/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { EvConnector, EvMinKw, EvNetwork } from '../types';

/**
 * Charging layer state, kept apart from the fuel filters so the fuel map
 * code paths stay untouched. Off by default; persisted like the filters.
 */
const KEY = 'fuelradar-ev-v1';
const CONNECTORS: readonly EvConnector[] = ['ccs', 'chademo', 't2'];

export interface EvFilters {
  enabled: boolean;
  network: EvNetwork;
  minKw: EvMinKw;
  /** Normalized operator keys (lib/evNetworks.ts); empty = all. */
  operators: string[];
  /** Only stations with a free point in a recent reading. */
  freeNow: boolean;
  /** At least one of these connectors; empty = all. */
  connectors: EvConnector[];
}

export const EV_DEFAULTS: EvFilters = { enabled: false, network: 'all', minKw: 50, operators: [], freeNow: false, connectors: [] };

function load(): EvFilters {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EV_DEFAULTS;
    const p = JSON.parse(raw) as Partial<EvFilters>;
    return {
      enabled: p.enabled === true,
      network: p.network === 'tesla' || p.network === 'others' ? p.network : 'all',
      minKw: p.minKw === 150 || p.minKw === 250 ? p.minKw : 50,
      operators: Array.isArray(p.operators) ? p.operators.filter((o): o is string => typeof o === 'string' && o.length > 0).slice(0, 50) : [],
      freeNow: p.freeNow === true,
      connectors: Array.isArray(p.connectors) ? CONNECTORS.filter((c) => p.connectors!.includes(c)) : [],
    };
  } catch {
    return EV_DEFAULTS;
  }
}

export interface EvState extends EvFilters {
  setEnabled: (v: boolean) => void;
  /** Every filter at once (the filter sheet applies a draft). */
  setFilters: (f: Omit<EvFilters, 'enabled'>) => void;
}

const EvContext = createContext<EvState | null>(null);

export function EvProvider({ children }: { children: ReactNode }) {
  // Lazy: read localStorage once, not on every render.
  const [state, setState] = useState<EvFilters>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // ignore quota / sandboxed storage errors
    }
  }, [state]);

  const value = useMemo<EvState>(
    () => ({
      ...state,
      setEnabled: (enabled) => setState((s) => ({ ...s, enabled })),
      setFilters: (f) => setState((s) => ({ ...s, ...f })),
    }),
    [state],
  );
  return <EvContext.Provider value={value}>{children}</EvContext.Provider>;
}

export function useEv(): EvState {
  const ctx = useContext(EvContext);
  if (!ctx) throw new Error('useEv must be used inside <EvProvider>');
  return ctx;
}
