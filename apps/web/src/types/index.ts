export type FuelType = 'Gazole' | 'SP95' | 'SP98' | 'E10' | 'E85' | 'GPLc';

export const FUEL_TYPES: FuelType[] = ['Gazole', 'SP95', 'E10', 'SP98', 'E85', 'GPLc'];

/**
 * User-facing fuel names. E10 is sold as "SP95-E10" at French pumps: showing
 * the full name keeps it unambiguous next to plain SP95 in the UI. Internal
 * codes (storage, URLs, data files) stay unchanged.
 */
export const FUEL_LABELS: Record<FuelType, string> = {
  Gazole: 'Gazole',
  SP95: 'SP95',
  E10: 'SP95-E10',
  SP98: 'SP98',
  E85: 'E85',
  GPLc: 'GPLc',
};

export interface FuelPrice {
  /** Price in euros */
  p: number;
  /** Last update date (YYYY-MM-DD) */
  d: string;
}

export interface Station {
  id: number;
  lat: number;
  lng: number;
  addr: string;
  city: string;
  cp: string;
  brand?: string;
  /** Open 24/7 via automatic dispenser (from XML automate-24-24 attribute). */
  h24?: boolean;
  /**
   * Motorway service area: the station is reachable without leaving the
   * motorway. Derived per country by the data scripts — France from the XML
   * `pop="A"` road classification, Portugal from the DGEG `TipoPosto`
   * ("Auto-estrada"), Spain from the address, the only signal that feed gives.
   * Absent means "not a service area" (or unknown for a station whose address
   * is too vague), never `false`.
   */
  hw?: boolean;
  /** Free-form service labels straight from the gov XML (e.g. "Lavage automatique"). */
  services?: string[];
  fuels: Partial<Record<FuelType, FuelPrice>>;
}

export type CountryCode = 'FR' | 'ES' | 'PT';

export interface CountryMeta {
  lastUpdate: string | null;
  stations: number | null;
  /** 'ok' = refreshed by the last run; 'stale' = source down, last known prices kept. */
  status: 'ok' | 'stale' | 'unknown';
  /** Upstream source of the published prices (absent from metas before 09/12/2026). */
  feed?: { id: string; official: boolean } | null;
}

/** public/data/meta.json — written by scripts/finalize-meta.mjs. */
export interface MetaData {
  /** Oldest update among the countries: never claims more freshness than the data has. */
  lastUpdate: string;
  generatedAt?: string;
  /** Absent from metas published before 30/11/2026. */
  countries?: Partial<Record<CountryCode, CountryMeta>>;
}

/** Per-station price history: stationId -> fuel -> [epoch, price][] */
export type StationHistoryData = Record<string, Record<string, [number, number][]>>;

export type View =
  | { kind: 'map' }
  | { kind: 'favorites' }
  | { kind: 'trends' }
  | { kind: 'settings' }
  | { kind: 'details'; stationId: number };

export interface Coords {
  lat: number;
  lng: number;
}
