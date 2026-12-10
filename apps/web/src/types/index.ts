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

// ─── Charging layer (data/ev/, written by scripts/process-ev.mjs) ──

export type EvConnector = 'ccs' | 't2' | 'chademo';

/** A price published as reliable by the pipeline (France only, never for Tesla). */
export interface EvPrice {
  v: number;
  u: 'kWh' | 'min';
  /** Date of the operator's declaration (YYYY-MM-DD). */
  d: string;
}

/**
 * One tier of a published tariff (France): `e` €/kWh, `m` €/min, `s` € per
 * session (at least `e` or `m`); `kw` = the powers it applies to, present
 * only when the station has several tiers (SPEC.md B16).
 */
export interface EvTariffTier {
  kw?: number[];
  e?: number;
  m?: number;
  s?: number;
}

/** Tariff with tiers and/or components; never sent together with `price`. */
export interface EvTariff {
  /** Date of the operator's newest declaration (YYYY-MM-DD). */
  d: string;
  t: EvTariffTier[];
  /** Powers (kW) of fast points with no declared price: shown as "not published". */
  x?: number[];
}

/** Points free / occupied / out of service / unknown, `t` = oldest reading kept (ISO). */
export interface EvAvailability {
  f: number;
  o: number;
  x: number;
  u: number;
  t: string;
}

/** Fast-charging station (≥ 50 kW). Optional fields are omitted when unknown. */
export interface EvStation {
  id: string;
  lat: number;
  lng: number;
  name?: string;
  op?: string;
  addr?: string;
  city?: string;
  kw: number;
  n: number;
  c?: EvConnector[];
  h?: string;
  acc?: 'free' | 'restricted';
  tesla?: boolean;
  price?: EvPrice;
  tar?: EvTariff;
  av?: EvAvailability;
}

export interface EvSource {
  name: string;
  url: string;
  licence: string;
  licenceUrl: string;
}

export interface EvCountryManifest {
  country: CountryCode;
  status: 'ok' | 'stale' | 'missing';
  lastUpdate: string | null;
  availabilityAt: string | null;
  source: EvSource;
  stats?: { stations?: number; withAvailability?: number; withPrice?: number };
  /** Tile key ("48_2") → [minLat, maxLat, minLng, maxLng]. */
  tiles: Record<string, [number, number, number, number]>;
}

/** public/data/ev/meta.json */
export interface EvMeta {
  version: 1;
  generatedAt: string;
  countries: Partial<Record<CountryCode, EvCountryManifest>>;
}

export type EvNetwork = 'all' | 'tesla' | 'others';
export type EvMinKw = 50 | 150 | 250;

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
