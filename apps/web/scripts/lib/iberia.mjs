/**
 * Pure transformation of the Spanish (MINETUR) and Portuguese (DGEG) feeds
 * into the published { dept: Station[] } shape — plus the conversion of the
 * opt-in third-party Spanish CSV into the MINETUR shape. Network I/O lives in
 * process-data-iberia.mjs and lib/spain-sources.mjs; everything here is
 * deterministic and tested.
 *
 * Station ids are offset (ES +100M, PT +200M) so they can never collide with
 * French gouv.fr ids (8 digits max) — favorites and deeplinks keep working.
 */

import { UNREADABLE_KEY } from './config.mjs';
import { isPlausiblePrice } from './validate.mjs';

// Same MITECO REST service on two hosts (see lib/spain-sources.mjs for the
// order and the fallbacks): `energia.serviciosmin.gob.es` is the current one,
// `sedeaplicaciones.minetur.gob.es` the historical mirror (HTTP 503 since 01/12/2026).
export const ES_URL =
  'https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
export const ES_LEGACY_URL =
  'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
// Third party (CC BY 4.0), derived from the ministry's Geoportal and keyed by
// the ministry's IDEESS. Off by default: the app advertises official data.
export const ES_THIRD_PARTY_CSV_URL = 'https://preciosgasolina.es/datos/gasolineras-hoy.csv';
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

    // The code names a file: anything but one or two digits (« 1/2 ») is unreadable.
    const province = String(row['IDProvincia'] ?? '').trim();
    const dept = /^\d{1,2}$/.test(province) ? `ES-${province.padStart(2, '0')}` : UNREADABLE_KEY.ES;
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

// MINETUR timestamps are Madrid wall-clock time (CET/CEST), for the whole
// payload — Canarias included.
const MADRID = 'Europe/Madrid';
const madridOffsetFormat = new Intl.DateTimeFormat('en-US', { timeZone: MADRID, timeZoneName: 'longOffset' });
const madridWallFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: MADRID, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Madrid's UTC offset (ms) at `epochMs`: 3 600 000 in winter, 7 200 000 in summer. */
function madridOffsetMs(epochMs) {
  const name = madridOffsetFormat.formatToParts(new Date(epochMs)).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60_000 : 0;
}

/**
 * Snapshot instant of a MINETUR payload ("30/11/2026 1:14:59", Madrid time).
 * @returns {number} epoch ms, NaN when absent or unparsable
 */
export function spainSnapshotTime(payload) {
  const m = String(payload?.Fecha ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*$/);
  if (!m) return NaN;
  const [, dd, mm, yyyy, hh = '0', mi = '0', ss = '0'] = m;
  const wall = Date.UTC(+yyyy, +mm - 1, +dd, +hh, +mi, +ss);
  // Two passes settle the offset on the right side of a DST change.
  const first = wall - madridOffsetMs(wall);
  return wall - madridOffsetMs(first);
}

/** Epoch ms → MINETUR "dd/mm/yyyy HH:MM:SS" in Madrid time. */
export function formatMadridFecha(epochMs) {
  const p = Object.fromEntries(madridWallFormat.formatToParts(new Date(epochMs)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * RFC 4180 CSV → array of string records. Handles quoted fields with commas,
 * doubled quotes and line breaks, CRLF/LF, and a trailing newline.
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === ',') {
      record.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      record.push(field); field = '';
      records.push(record); record = [];
    } else field += ch;
  }
  if (quoted) throw new Error('CSV ends inside a quoted field (truncated body?)');
  if (field !== '' || record.length > 0) { record.push(field); records.push(record); }
  return records;
}

// preciosgasolina.es CSV column → MINETUR column, so the third-party feed goes
// through the very same buildSpainGroups (filters, motorway detection, guards).
const THIRD_PARTY_PRICE_COLUMNS = Object.freeze({
  gasoleo_a_eur_l: 'Precio Gasoleo A',
  gasolina_95_eur_l: 'Precio Gasolina 95 E5',
  gasolina_95_e10_eur_l: 'Precio Gasolina 95 E10',
  gasolina_98_eur_l: 'Precio Gasolina 98 E5',
  glp_eur_l: 'Precio Gases licuados del petróleo',
});
export const MAX_MALFORMED_ROW_RATIO = 0.01;
const THIRD_PARTY_REQUIRED = ['id_ministerio', 'latitud', 'longitud', 'codigo_ine_provincia', 'direccion', 'municipio', 'marca', 'abierta_24h', ...Object.keys(THIRD_PARTY_PRICE_COLUMNS)];

/**
 * preciosgasolina.es "gasolineras-hoy.csv" → MINETUR-shaped payload.
 * The file starts with `#` comment lines, one of which carries
 * "Actualizado: <ISO>"; it lists public-sale stations only, has no postcode
 * and no E85 column. `rotulo` is a station name ("Repsol Vitoria-Atube km. 6"),
 * so the brand comes from `marca`.
 * Throws on a missing column (format change) rather than publishing holes.
 * A row whose field count differs from the header (unescaped comma: every
 * column shifted) is dropped; above MAX_MALFORMED_ROW_RATIO the file is rejected.
 */
export function thirdPartyCsvToMinetur(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let updated;
  let start = 0;
  while (start < lines.length && lines[start].startsWith('#')) {
    const m = lines[start].match(/Actualizado:\s*(\S+)/);
    if (m) updated = new Date(m[1]);
    start++;
  }
  const [header, ...rows] = parseCsv(lines.slice(start).join('\n'));
  const missing = THIRD_PARTY_REQUIRED.filter((c) => !header?.includes(c));
  if (missing.length > 0) throw new Error(`third-party CSV lacks columns: ${missing.join(', ')}`);
  const col = Object.fromEntries(header.map((name, i) => [name, i]));

  // Written back in Madrid time, like MINETUR's own Fecha.
  const fecha = updated && Number.isFinite(updated.getTime()) ? formatMadridFecha(updated.getTime()) : undefined;

  const list = [];
  let malformed = 0;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') continue; // blank line
    if (r.length !== header.length) { malformed++; continue; }
    const get = (name) => r[col[name]] ?? '';
    const row = {
      IDEESS: get('id_ministerio'),
      Latitud: get('latitud'),
      'Longitud (WGS84)': get('longitud'),
      'Dirección': get('direccion'),
      Localidad: get('municipio'),
      'C.P.': '',
      IDProvincia: get('codigo_ine_provincia'),
      'Rótulo': get('marca'),
      // Only the "24H" marker of MINETUR's opening hours is used downstream.
      Horario: get('abierta_24h') === 'si' ? '24H' : '',
      'Tipo Venta': 'P',
    };
    for (const [csvColumn, mineturColumn] of Object.entries(THIRD_PARTY_PRICE_COLUMNS)) row[mineturColumn] = get(csvColumn);
    list.push(row);
  }
  const total = list.length + malformed;
  if (total > 0 && malformed / total > MAX_MALFORMED_ROW_RATIO) {
    throw new Error(`third-party CSV: ${malformed} of ${total} rows have the wrong number of fields`);
  }
  return fecha ? { Fecha: fecha, ListaEESSPrecio: list } : { ListaEESSPrecio: list };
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
          district: row.Distrito ?? '',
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
    const slug = slugify(String(district)); // empty for « ??? » as for « »
    (groups[slug ? `PT-${slug}` : UNREADABLE_KEY.PT] ??= []).push(entry);
  }
  return { groups, stats };
}
