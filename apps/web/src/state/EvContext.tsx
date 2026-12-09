/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { EvMinKw, EvNetwork } from '../types';

/**
 * Charging layer state, kept apart from the fuel filters so the fuel map
 * code paths stay untouched. Off by default; persisted like the filters.
 */
const KEY = 'fuelradar-ev-v1';

interface Persisted {
  enabled: boolean;
  network: EvNetwork;
  minKw: EvMinKw;
}

const DEFAULTS: Persisted = { enabled: false, network: 'all', minKw: 50 };

function load(): Persisted {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<Persisted>;
    return {
      enabled: p.enabled === true,
      network: p.network === 'tesla' || p.network === 'others' ? p.network : 'all',
      minKw: p.minKw === 150 || p.minKw === 250 ? p.minKw : 50,
    };
  } catch {
    return DEFAULTS;
  }
}

export interface EvState extends Persisted {
  setEnabled: (v: boolean) => void;
  setNetwork: (v: EvNetwork) => void;
  setMinKw: (v: EvMinKw) => void;
}

const EvContext = createContext<EvState | null>(null);

export function EvProvider({ children }: { children: ReactNode }) {
  // Lazy: read localStorage once, not on every render.
  const [initial] = useState(load);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [network, setNetwork] = useState<EvNetwork>(initial.network);
  const [minKw, setMinKw] = useState<EvMinKw>(initial.minKw);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ enabled, network, minKw }));
    } catch {
      // ignore quota / sandboxed storage errors
    }
  }, [enabled, network, minKw]);

  const value = useMemo<EvState>(
    () => ({ enabled, network, minKw, setEnabled, setNetwork, setMinKw }),
    [enabled, network, minKw],
  );
  return <EvContext.Provider value={value}>{children}</EvContext.Provider>;
}

export function useEv(): EvState {
  const ctx = useContext(EvContext);
  if (!ctx) throw new Error('useEv must be used inside <EvProvider>');
  return ctx;
}
