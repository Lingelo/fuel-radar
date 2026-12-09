/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EV_DEFAULTS, modeOf, parseEvPrefs, withMode, type EvFilters, type MapMode } from '../lib/mapMode';

/**
 * Map mode (« Carburants » | « Bornes ») and the charging filters, kept apart
 * from the fuel filters so the fuel code paths stay untouched. Fuel mode by
 * default; persisted like the filters (parsing in lib/mapMode.ts, tested).
 */
const KEY = 'fuelradar-ev-v1';

export { EV_DEFAULTS, type EvFilters, type MapMode };

function load(): EvFilters {
  try {
    return parseEvPrefs(localStorage.getItem(KEY));
  } catch {
    return EV_DEFAULTS;
  }
}

export interface EvState extends EvFilters {
  mode: MapMode;
  setMode: (m: MapMode) => void;
  /** Some or all filters (the filter sheet applies a whole draft, chips one value). */
  setFilters: (f: Partial<Omit<EvFilters, 'enabled'>>) => void;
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
      mode: modeOf(state),
      setMode: (m) => setState((s) => withMode(s, m)),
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
