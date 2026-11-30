/**
 * Pure transformation of the Spanish (MINETUR) and Portuguese (DGEG) feeds
 * into the published { dept: Station[] } shape. Network I/O lives in
 * process-data-iberia.mjs; everything here is deterministic and tested.
 *
 * Station ids are offset (ES +100M, PT +200M) so they can never collide with
 * French gouv.fr ids (8 digits max) — favorites and deeplinks keep working.
 */

import { isPlausiblePrice } from './validate.mjs';

export const ES_URL =
  'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
export const PT_URL = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb/PesquisarPostos';

export const ES_ID_OFFSET = 100_000_000;
export const PT_ID_OFFSET = 200_000_000;

// Spanish price columns → app fuel names (same semantics as the French set).
export const ES_FUEL_COLUMNS = Object.freeze({
  'Precio Gasoleo A': 'Gazole',
  'Precio Gasolina 95 E5': 'SP95',
  'Precio Gasolina 95 E10': 'E10',
  'Precio Gasolina 98 E5': 'SP98',
  'Precio Gasolina 95 E85': 'E85',
  'Precio Gases licuados del petróleo': 'GPLc',
});

// DGEG fuel type ids → app fuel names (see GetTiposCombustiveis endpoint).
export const PT_FUELS = Object.freeze([
  { id: 2101, fuel: 'Gazole' }, // Gasóleo simples
  { id: 3201, fuel: 'SP95' }, // Gasolina simples 95
  { id: 3400, fuel: 'SP98' }, // Gasolina 98
  { id: 1120, fuel: 'GPLc' }, // GPL Auto
]);

export function ptFuelUrl(id) {
  const url = new URL(PT_URL);
  url.searchParams.set('idsTiposComb', String(id));
  url.searchParams.set('qtdPorPagina', '50000');
  url.searchParams.set('pagina', '1');
  return url.href;
}

// Display names for the most common Iberian brands (source data is ALL CAPS).
const BRAND_NORMALIZE = {
  REPSOL: 'Repsol',
  CEPSA: 'Cepsa',
  MOEVE: 'Moeve',
  GALP: 'Galp',
  BALLENOIL: 'Ballenoil',
  PLENERGY: 'Plenergy',
  PLENOIL: 'Plenoil',
  SHELL: 'Shell',
  PETROPRIX: 'Petroprix',
  PETRONOR: 'Petronor',
  CARREFOUR: 'Carrefour',
  BP: 'BP',
  AVIA: 'Avia',
  Q8: 'Q8',
  CAMPSA: 'Campsa',
  ALCAMPO: 'Alcampo',
  ENI: 'Eni',
  EROSKI: 'Eroski',
  ESSO: 'Esso',
  TOTAL: 'TotalEnergies',
  TOTALENERGIES: 'TotalEnergies',
  'INTERMARCHÉ': 'Intermarché',
  INTERMARCHE: 'Intermarché',
  'ALVES BANDEIRA': 'Alves Bandeira',
  PRIO: 'Prio',
  'PINGO DOCE': 'Pingo Doce',
  AUCHAN: 'Auchan',
  LECLERC: 'Leclerc',
  'E.LECLERC': 'Leclerc',
  'OZ ENERGIA': 'OZ Energia',
  'REDE ENERGIA': 'Rede Energia',
  TFUEL: 'TFuel',
  GASPE: 'Gaspe',
  FREITAS: 'Freitas',
  BONAREA: 'BonÀrea',
  MEROIL: 'Meroil',
  BEROIL: 'Beroil',
  GASEXPRESS: 'GasExpress',
  VALCARCE: 'Valcarce',
  ESCLATOIL: 'EsclatOil',
  DISA: 'Disa',
};

export function normalizeBrand(raw) {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return undefined;
  // Unbranded / station-number labels are worse than no brand at all.
  if (/^gen[ée]rico$/i.test(trimmed)) return undefined;
  if (/^n[ºo°.]?\s*[\d.,-]+$/i.test(trimmed)) return undefined;
  const known = BRAND_NORMALIZE[trimmed.toUpperCase()];
  if (known) return known;
  // Fallback: Title Case each word of the ALL-CAPS source label.
  return trimmed
    .toLowerCase()
    .replace(/(^|[\s\-.'])\p{L}/gu, (m) => m.toUpperCase());
}

// Motorway service areas ("hw") for Spain. Portugal ships an explicit station
// type and France a road classification, but the MINETUR feed has neither — the
// address is the only signal. It is written road-type first ("CARRETERA A-2
// KM. 333,8"), so the LEADING token decides: an urban address stays urban even
// when it mentions a motorway later ("POLIGONO ... PARCELA A-1", "CALLE A2").
// That ordering is what keeps out the near-miss addresses — an industrial plot
// numbered A-1, or a station merely reachable from the motorway.
const ES_MOTORWAY_TYPE = /^\s*(?:AUTO\s?V[IÍ]A|AUTO\s?PISTA|AUTV|AU|AT)\b/i;
const ES_ROAD_TYPE = /^\s*(?:CARRETERAS?|CARRERA|CTRA|CRTA|CR|(?:AP|A)[-\s]?\d)/i;
// A-1..A-99 and AP-1..AP-99 are autovías/autopistas; the three- and four-digit
// codes (A-333, A-8079) are conventional regional roads and must not match.
// A dot is not a separator here: "PARC.A1" is a plot number, not the A-1.
const ES_MOTORWAY_CODE = /(?:^|[\s,;(/])(?:AP|A)[-\s]?\d{1,2}(?![\d])/i;
// ...except right after the leading road-type token, where the feed abbreviates
// without a space ("CRTA.A-68 km 231,170") and the code really is the road.
const ES_ROAD_TYPE_CODE =
  /^\s*(?:CARRETERAS?|CARRERA|CTRA|CRTA|CR)\.?\s*(?:AP|A)[-\s]?\d{1,2}(?![\d])/i;
// "JUNTO A LA A-92" means beside the motorway, not on it.
const ES_NEARBY = /\bJUNTO\b/i;

/** True when a Spanish address places the station on an autovía/autopista. */
export function isSpanishMotorway(addr) {
  if (!addr || ES_NEARBY.test(addr)) return false;
  if (ES_MOTORWAY_TYPE.test(addr) || ES_ROAD_TYPE_CODE.test(addr)) return true;
  return ES_ROAD_TYPE.test(addr) && ES_MOTORWAY_CODE.test(addr);
}

/** "1,499" / "1,659 €" → 1.499 (undefined when empty, unparsable or implausible). */
export function parsePrice(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = parseFloat(String(raw).replace(/[^\d,.-]/g, '').replace(',', '.'));
  if (!isPlausiblePrice(n)) return undefined;
  return Math.round(n * 1000) / 1000;
}

export function parseCoord(raw) {
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '').replace(',', '.'));
  return Number.isFinite(n) && n !== 0 ? n : undefined;
}

/** "Viana do Castelo" → "viana-do-castelo", "Évora" → "evora". */
export function slugify(str) {
  return str
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const isoDay = (d) => d.toISOString().split('T')[0];

// ─── Spain ───────────────────────────────────────────────

/**
 * @param {any} payload MINETUR JSON
 * @returns {{ groups: Record<string, object[]>, stats: object }}
 */
export function buildSpainGroups(payload, { now = new Date() } = {}) {
  const list = payload?.ListaEESSPrecio;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('MINETUR payload has no ListaEESSPrecio');
  }

  // Single snapshot timestamp for the whole payload: "14/07/2026 14:43:33".
  let snapshotDate = isoDay(now);
  const m = String(payload.Fecha ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) snapshotDate = `${m[3]}-${m[2]}-${m[1]}`;

  const stats = { rows: list.length, restricted: 0, badCoordinates: 0, withoutPrice: 0, rejectedPrices: 0, badId: 0 };
  const groups = {};
  for (const row of list) {
    // 'P' = public sale; anything else is restricted (fleets, cooperatives).
    if (row['Tipo Venta'] && row['Tipo Venta'] !== 'P') { stats.restricted++; continue; }

    const lat = parseCoord(row['Latitud']);
    const lng = parseCoord(row['Longitud (WGS84)']);
    // Mainland + Baleares + Canarias sanity window.
    if (lat === undefined || lng === undefined || lat < 27 || lat > 44.5 || lng < -18.5 || lng > 5) {
      stats.badCoordinates++;
      continue;
    }

    const fuels = {};
    for (const [column, fuel] of Object.entries(ES_FUEL_COLUMNS)) {
      const raw = row[column];
      const p = parsePrice(raw);
      if (p !== undefined) fuels[fuel] = { p, d: snapshotDate };
      else if (raw) stats.rejectedPrices++;
    }
    if (Object.keys(fuels).length === 0) { stats.withoutPrice++; continue; }

    const rawId = parseInt(row['IDEESS'], 10);
    if (!Number.isFinite(rawId)) { stats.badId++; continue; }

    const province = String(row['IDProvincia'] ?? '').padStart(2, '0');
    const dept = `ES-${province}`;
    const entry = {
      id: ES_ID_OFFSET + rawId,
      lat,
      lng,
      addr: row['Dirección']?.trim() ?? '',
      city: row['Localidad']?.trim() ?? '',
      cp: row['C.P.']?.trim() ?? '',
      fuels,
    };
    const brand = normalizeBrand(row['Rótulo']);
    if (brand) entry.brand = brand;
    if (/24\s*H/i.test(row['Horario'] ?? '')) entry.h24 = true;
    if (isSpanishMotorway(entry.addr)) entry.hw = true;
    (groups[dept] ??= []).push(entry);
  }
  return { groups, stats };
}

// ─── Portugal ────────────────────────────────────────────

/**
 * @param {{ fuel: string, payload: any }[]} perFuel one DGEG payload per fuel of PT_FUELS
 * @returns {{ groups: Record<string, object[]>, stats: object }}
 * Throws when a fuel's payload has no `resultado` array: publishing the other
 * fuels alone would silently truncate every station.
 */
export function buildPortugalGroups(perFuel, { now = new Date() } = {}) {
  const stations = new Map();
  const stats = { rows: 0, badCoordinates: 0, rejectedPrices: 0 };

  for (const { fuel, payload } of perFuel) {
    const rows = payload?.resultado;
    if (!Array.isArray(rows)) {
      throw new Error(`DGEG returned no result list for ${fuel}${payload?.mensagem ? ` (${payload.mensagem})` : ''}`);
    }
    stats.rows += rows.length;
    for (const row of rows) {
      const lat = parseCoord(row.Latitude);
      const lng = parseCoord(row.Longitude);
      // Mainland + Açores/Madeira sanity window.
      if (lat === undefined || lng === undefined || lat < 29 || lat > 43 || lng < -32 || lng > -6) {
        stats.badCoordinates++;
        continue;
      }
      const p = parsePrice(row.Preco);
      if (p === undefined) { stats.rejectedPrices++; continue; }
      if (!Number.isFinite(row.Id)) continue;

      const stationId = PT_ID_OFFSET + row.Id;
      let station = stations.get(stationId);
      if (!station) {
        station = {
          id: stationId,
          lat,
          lng,
          addr: row.Morada?.trim() ?? '',
          city: row.Localidade?.trim() || row.Municipio?.trim() || '',
          cp: row.CodPostal?.trim() ?? '',
          fuels: {},
          district: row.Distrito?.trim() || 'outros',
        };
        const brand = normalizeBrand(row.Marca);
        if (brand) station.brand = brand;
        // DGEG classifies each station ("Auto-estrada" / "Área comercial" /
        // "Outro"), so no address guessing is needed — and the feed shows why
        // that matters: "Ligação à A8" names the junction, not the motorway.
        if (row.TipoPosto === 'Auto-estrada') station.hw = true;
        stations.set(stationId, station);
      }
      // "2026-07-06 17:25" → "2026-07-06"
      const d = String(row.DataAtualizacao ?? '').split(' ')[0] || isoDay(now);
      station.fuels[fuel] = { p, d };
    }
  }

  if (stations.size === 0) throw new Error('DGEG returned no stations at all');

  const groups = {};
  for (const station of stations.values()) {
    const { district, ...entry } = station;
    (groups[`PT-${slugify(district)}`] ??= []).push(entry);
  }
  return { groups, stats };
}
