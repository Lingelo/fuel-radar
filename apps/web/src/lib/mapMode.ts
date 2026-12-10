// Map mode (« Carburants » | « Bornes ») and the persisted charging prefs.
// Type-only imports: node --test loads this file directly (type stripping).
import type { EvConnector, EvMinKw, EvNetwork } from '../types';

/**
 * The map shows fuel stations OR charging stations, never both: with both,
 * fuel prices cluttered the charging view (Angelo, 10/12/2026).
 */
export type MapMode = 'fuel' | 'ev';

export const EV_CONNECTORS: readonly EvConnector[] = ['ccs', 'chademo', 't2'];

export interface EvFilters {
  /** Charging mode on (persisted name kept from the v2 « layer » toggle). */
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

/**
 * Stored prefs → valid prefs. Anything unreadable falls back to the default
 * (fuel mode): a corrupt value must never hide the fuel prices.
 */
export function parseEvPrefs(raw: string | null): EvFilters {
  if (!raw) return EV_DEFAULTS;
  try {
    const p = JSON.parse(raw) as Partial<EvFilters> | null;
    if (!p || typeof p !== 'object') return EV_DEFAULTS;
    return {
      enabled: p.enabled === true,
      network: p.network === 'tesla' || p.network === 'others' ? p.network : 'all',
      minKw: p.minKw === 150 || p.minKw === 250 ? p.minKw : 50,
      operators: Array.isArray(p.operators) ? p.operators.filter((o): o is string => typeof o === 'string' && o.length > 0).slice(0, 50) : [],
      freeNow: p.freeNow === true,
      connectors: Array.isArray(p.connectors) ? EV_CONNECTORS.filter((c) => p.connectors!.includes(c)) : [],
    };
  } catch {
    return EV_DEFAULTS;
  }
}

export function modeOf(p: Pick<EvFilters, 'enabled'>): MapMode {
  return p.enabled ? 'ev' : 'fuel';
}

export function withMode<T extends Pick<EvFilters, 'enabled'>>(p: T, mode: MapMode): T {
  return { ...p, enabled: mode === 'ev' };
}

export function otherMode(mode: MapMode): MapMode {
  return mode === 'ev' ? 'fuel' : 'ev';
}

/** What the map and the filter sheet show in a mode. Exactly one pin family. */
export interface ModeView {
  fuelPins: boolean;
  evPins: boolean;
  /** Fuel type, sort, 24/7, brands. */
  fuelFilters: boolean;
  /** Network, power, connectors, free now, operators. */
  evFilters: boolean;
  /** Shared by both modes. */
  radius: true;
  /** « Partager la zone » builds a fuel link: fuel mode only. */
  shareZone: boolean;
}

export function modeView(mode: MapMode): ModeView {
  const ev = mode === 'ev';
  return { fuelPins: !ev, evPins: ev, fuelFilters: !ev, evFilters: ev, radius: true, shareZone: !ev };
}
