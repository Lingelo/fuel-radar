/**
 * Spain: the ministry's (MITECO) hourly Excel download from the Geoportal,
 * converted to the MINETUR REST shape so it goes through the very same
 * buildSpainGroups (filters, motorway detection, price guards).
 *
 * File layout (preciosEESS_es.xls, BIFF8 in an OLE2 container, one sheet
 * "Page 1", every cell a string — checked on the 02/09/2026 copy and by the CI
 * run of 09/12/2026, magic d0cf11e0a1b11ae1):
 *   row 1  "Fecha:" | "02/09/2026 05:00"   (Madrid wall-clock time, like REST Fecha)
 *   row 2  "Descripción:" | ...             row 3  "Siglas:" | ...
 *   row 4  header: Provincia, Municipio, Localidad, Código postal, Dirección,
 *          Margen, Longitud, Latitud, Toma de datos, Precio ... (29 products),
 *          Rótulo, Tipo venta, Rem., Horario, Tipo servicio
 *   row 5+ one station per row; decimals with a comma ("1,649", "-1,539167").
 *
 * The file has NO station id (no IDEESS) and no province code. Ids are taken
 * from a reference publication (the last published ES files, keyed by
 * IDEESS) by position — see matchStationIds. A row that cannot be identified
 * safely is left without an id: buildSpainGroups drops it and counts it in
 * `badId`. An id is never invented.
 *
 * The other way round, two questions about the published stations:
 *  - does the workbook still contain them (checkIdCoverage)? If not, the file
 *    is partial or the reference is wrong, and the source is refused;
 *  - what becomes of the few it lacks (keepMissingStations)? Kept for a few
 *    days with the real instant of their reading, never dated again.
 *
 * SheetJS (Apache-2.0) is loaded lazily, only when this source is reached; it
 * is a devDependency of the data scripts, never imported by the web app.
 */

import { ES_FUEL_COLUMNS, ES_ID_OFFSET, formatMadridFecha, normalizeBrand, parseCoord, parsePrice } from './iberia.mjs';
import { acceptCountChangeHint } from './validate.mjs';

export const GEOPORTAL_XLS_URL = 'https://geoportalgasolineras.es/resources/files/preciosEESS_es.xls';

/** OLE2 compound document signature (legacy .xls). */
export const OLE2_MAGIC = Buffer.from('d0cf11e0a1b11ae1', 'hex');

/** A real station is at most this far from its reference position (5-decimal rounding ≈ 0.6 m). */
export const MATCH_RADIUS_M = 2;
/** Same postcode + address: accepted up to this distance (coordinates corrected upstream). */
export const ADDRESS_MATCH_MAX_M = 500;
/**
 * Min share of the PUBLISHED stations the workbook must contain, by position.
 * Measured on 24/12/2026 with the workbook of that day:
 *   99.84 %  (9 904 of 9 920)    live reference, 3 days old → must pass, with
 *                                room for six times that loss;
 *   98.34 %  (11 166 of 11 355)  checkout files, 5 months old → must be refused
 *                                (98 % would have let them in);
 *   0 %                          same live reference shifted by 11 m.
 * Rows we do not know are NOT part of it: 1 486 of them that day, all stations
 * missing from the publication, none of them a loss.
 */
export const MIN_COVERAGE = 0.99;
/**
 * Same, for ONE manual run with accept_count_change=ES: a real fall (closures)
 * checked by a human. Without it, 1.2 % of closures would freeze Spain for
 * good. Below 95 %, nothing lifts the refusal: that is a partial workbook or a
 * wrong reference, not closures.
 */
export const MIN_COVERAGE_ACCEPTED = 0.95;

// INE province codes = MINETUR IDProvincia. Names as written in both the XLS
// and the REST feed (all 52 checked against the REST payload of 03/09/2026).
const PROVINCES = {
  'ARABA/ÁLAVA': '01', ALBACETE: '02', ALICANTE: '03', 'ALMERÍA': '04', 'ÁVILA': '05', BADAJOZ: '06',
  'BALEARS (ILLES)': '07', BARCELONA: '08', BURGOS: '09', 'CÁCERES': '10', 'CÁDIZ': '11',
  'CASTELLÓN / CASTELLÓ': '12', 'CIUDAD REAL': '13', 'CÓRDOBA': '14', 'CORUÑA (A)': '15', CUENCA: '16',
  GIRONA: '17', GRANADA: '18', GUADALAJARA: '19', GIPUZKOA: '20', HUELVA: '21', HUESCA: '22', 'JAÉN': '23',
  'LEÓN': '24', LLEIDA: '25', 'RIOJA (LA)': '26', LUGO: '27', MADRID: '28', 'MÁLAGA': '29', MURCIA: '30',
  NAVARRA: '31', OURENSE: '32', ASTURIAS: '33', PALENCIA: '34', 'PALMAS (LAS)': '35', PONTEVEDRA: '36',
  SALAMANCA: '37', 'SANTA CRUZ DE TENERIFE': '38', CANTABRIA: '39', SEGOVIA: '40', SEVILLA: '41', SORIA: '42',
  TARRAGONA: '43', TERUEL: '44', TOLEDO: '45', 'VALENCIA / VALÈNCIA': '46', VALLADOLID: '47', BIZKAIA: '48',
  ZAMORA: '49', ZARAGOZA: '50', CEUTA: '51', MELILLA: '52',
};

/** The 52 IDProvincia codes ('01'…'52'), e.g. for the per-province REST endpoint. */
export const ES_PROVINCE_CODES = Object.freeze([...new Set(Object.values(PROVINCES))].sort());

/** Lower case, no accents, single spaces: the header has tabs and double spaces ("Precio  amoniaco\t"). */
export function normalizeLabel(raw) {
  return String(raw ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const PROVINCE_CODES = new Map(Object.entries(PROVINCES).map(([name, code]) => [normalizeLabel(name), code]));

/**
 * IDProvincia of a row: the province name, else the postcode's first two
 * digits (= INE province code; 0 mismatch over the 11 475 REST rows of 03/09/2026).
 * @returns {string|undefined}
 */
export function provinceCode(name, cp) {
  const byName = PROVINCE_CODES.get(normalizeLabel(name));
  if (byName) return byName;
  const m = /^(\d{2})\d{3}$/.exec(cp);
  return m && +m[1] >= 1 && +m[1] <= 52 ? m[1] : undefined;
}

// XLS column (normalized) → MINETUR field. Prices: the six fuels the app shows.
const XLS_COLUMNS = Object.freeze({
  provincia: 'Provincia',
  'codigo postal': 'C.P.',
  direccion: 'Dirección',
  localidad: 'Localidad',
  latitud: 'Latitud',
  longitud: 'Longitud (WGS84)',
  rotulo: 'Rótulo',
  'tipo venta': 'Tipo Venta',
  horario: 'Horario',
  'precio gasoleo a': 'Precio Gasoleo A',
  'precio gasolina 95 e5': 'Precio Gasolina 95 E5',
  'precio gasolina 95 e10': 'Precio Gasolina 95 E10',
  'precio gasolina 98 e5': 'Precio Gasolina 98 E5',
  'precio gasolina 95 e85': 'Precio Gasolina 95 E85',
  'precio gases licuados del petroleo': 'Precio Gases licuados del petróleo',
});

/** How far down the header row may be (it is row 4 today). */
const MAX_HEADER_ROW = 20;

function cellText(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? String(v) : String(v).trim();
}

/** A numeric postcode cell would lose its leading zero ("2250" for 02250). */
function postcode(v) {
  const s = cellText(v);
  return /^\d{4}$/.test(s) ? `0${s}` : s;
}

/**
 * Parse the Geoportal workbook into MINETUR-shaped rows WITHOUT ids.
 * Throws on anything that is not the expected layout: wrong container (HTML
 * maintenance page served with 200, xlsx), no header row, missing column.
 * A missing or unreadable "Fecha:" is NOT thrown here: the payload simply has
 * no Fecha and the source chain refuses it ("no snapshot date").
 * @param {Buffer} buffer
 * @returns {Promise<{ Fecha?: string, rows: object[] }>}
 */
export async function parseGeoportalXls(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < OLE2_MAGIC.length || !buffer.subarray(0, OLE2_MAGIC.length).equals(OLE2_MAGIC)) {
    const head = Buffer.isBuffer(buffer) ? buffer.subarray(0, 8).toString('hex') : typeof buffer;
    throw new Error(`not a legacy .xls file (first bytes ${head || 'none'}, expected ${OLE2_MAGIC.toString('hex')})`);
  }
  const XLSX = await import('xlsx');
  let wb;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', dense: true, cellFormula: false, cellHTML: false, cellStyles: false });
  } catch (err) {
    throw new Error(`unreadable .xls (${err.message})`);
  }
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) throw new Error('.xls has no sheet');
  const table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });

  const headerIndex = table.slice(0, MAX_HEADER_ROW).findIndex((r) => {
    const labels = r.map(normalizeLabel);
    return labels.includes('provincia') && labels.includes('latitud');
  });
  if (headerIndex < 0) throw new Error(`.xls has no header row (Provincia, Latitud) in its first ${MAX_HEADER_ROW} rows`);
  const header = table[headerIndex].map(normalizeLabel);
  const missing = Object.keys(XLS_COLUMNS).filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`.xls lacks columns: ${missing.join(', ')}`);
  const col = Object.fromEntries(Object.keys(XLS_COLUMNS).map((c) => [c, header.indexOf(c)]));

  // "Fecha:" label, value in the next non-empty cell of the same row.
  let fecha;
  for (const r of table.slice(0, headerIndex)) {
    const i = r.findIndex((c) => normalizeLabel(c) === 'fecha:');
    if (i >= 0) { fecha = r.slice(i + 1).map(cellText).find((c) => c !== ''); break; }
  }

  const rows = [];
  for (const r of table.slice(headerIndex + 1)) {
    const row = {};
    for (const [xlsColumn, mineturField] of Object.entries(XLS_COLUMNS)) {
      const v = r[col[xlsColumn]];
      row[mineturField] = xlsColumn === 'codigo postal' ? postcode(v) : cellText(v);
    }
    if (Object.values(row).every((v) => v === '')) continue;
    rows.push(row);
  }
  return fecha ? { Fecha: fecha, rows } : { rows };
}

// ─── Station ids from a reference publication ─────────────

const normAddress = (s) => normalizeLabel(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const addressKey = (cp, addr) => (cp && addr ? `${cp}|${normAddress(addr)}` : '');

/** Equirectangular distance in metres — exact enough below a few km. */
export function distanceM(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6_371_000;
}

// 0.001° cells (≈ 111 m × 80 m): a 2 m radius only ever needs the 3×3 block.
const cellOf = (lat, lng) => `${Math.floor(lat * 1000)}|${Math.floor(lng * 1000)}`;

function gridOf(points) {
  const grid = new Map();
  for (const p of points) {
    const cell = cellOf(p.lat, p.lng);
    if (grid.has(cell)) grid.get(cell).push(p);
    else grid.set(cell, [p]);
  }
  return grid;
}

/** Reference stations with an official id and a position, each id once. */
function usableStations(reference) {
  const seen = new Set();
  return (reference ?? []).filter((s) => {
    const ideess = Number(s?.id) - ES_ID_OFFSET;
    if (!Number.isInteger(ideess) || ideess <= 0 || ideess >= ES_ID_OFFSET || seen.has(ideess)) return false;
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return false;
    seen.add(ideess);
    return true;
  });
}

function within(index, p, radius) {
  const a = Math.floor(p.lat * 1000), b = Math.floor(p.lng * 1000);
  const out = [];
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      for (const s of index.get(`${a + i}|${b + j}`) ?? []) if (distanceM(p, s) <= radius) out.push(s);
    }
  }
  return out;
}

/**
 * True when buildSpainGroups could publish the row (public sale, at least one
 * of the app's fuels priced): only those take part in id matching, so a
 * GNV-only installation sharing a site cannot take its neighbour's id.
 */
function isPublishable(row) {
  if (row['Tipo Venta'] && row['Tipo Venta'] !== 'P') return false;
  return Object.keys(ES_FUEL_COLUMNS).some((c) => parsePrice(row[c]) !== undefined);
}

/**
 * True when both postcode AND address are known on both sides and both differ:
 * two different stations, whatever the distance. One of the two may change
 * (street renamed, postcode corrected); 0 contradiction over the 9 904
 * stations matched on 24/12/2026.
 */
function contradicts(row, ref) {
  return Boolean(row.cp && ref.cp && row.addr && ref.addr) && row.cp !== ref.cp && row.addr !== ref.addr;
}

/** Among `items`, those agreeing with `target` on address, else on brand; unchanged if none. */
function narrow(items, target, keyOf, brandOf) {
  if (items.length < 2) return items;
  if (target.key) {
    const same = items.filter((x) => keyOf(x) === target.key);
    if (same.length > 0) items = same;
  }
  if (items.length > 1 && target.brand) {
    const same = items.filter((x) => brandOf(x) === target.brand);
    if (same.length > 0) items = same;
  }
  return items;
}

/**
 * Assign each XLS row the IDEESS of a reference station (a published ES
 * station: `id` = ES_ID_OFFSET + IDEESS, `lat`, `lng`, optional `cp`, `addr`,
 * `brand`), or '' when it cannot be done safely. Only publishable rows are
 * matched (see isPublishable); the others get '' and are dropped downstream
 * for their own reason.
 *
 *   1. position: the only reference station within MATCH_RADIUS_M; when there
 *      are several (two stations on one site), the one with the same postcode +
 *      address, else the same brand — still several → no id (ambiguous).
 *      Stations whose postcode AND address both differ from the row's are not
 *      candidates; when nothing else is there → no id (contradicted): this is
 *      what a reference with slipped coordinates looks like;
 *   2. else postcode + address, unique on both sides, within ADDRESS_MATCH_MAX_M
 *      (only when the reference has postcodes: the third-party CSV has none);
 *   3. one-to-one: an id claimed by several rows goes to the only claimant with
 *      the same address, else the same brand; otherwise to none (conflict).
 *
 * @returns {{ ids: string[], stats: { reference: number, matched: number, byPosition: number, byAddress: number, contradicted: number, ambiguous: number, conflicts: number, unmatched: number } }}
 */
export function matchStationIds(rows, reference) {
  const refs = usableStations(reference).map((s) => ({
    ideess: String(s.id - ES_ID_OFFSET), lat: s.lat, lng: s.lng, cp: s.cp, addr: normAddress(s.addr), key: addressKey(s.cp, s.addr), brand: s.brand,
  }));
  const grid = gridOf(refs);
  const refByKey = new Map();
  for (const r of refs) if (r.key) refByKey.set(r.key, refByKey.has(r.key) ? null : r);
  const items = rows.map((row) => {
    const lat = parseCoord(row['Latitud']);
    const lng = parseCoord(row['Longitud (WGS84)']);
    // Bad coordinates or nothing to publish: dropped later for that reason.
    if (lat === undefined || lng === undefined || !isPublishable(row)) return null;
    return { lat, lng, cp: row['C.P.'], addr: normAddress(row['Dirección']), key: addressKey(row['C.P.'], row['Dirección']), brand: normalizeBrand(row['Rótulo']) };
  });
  const rowKeyCount = new Map();
  for (const it of items) if (it?.key) rowKeyCount.set(it.key, (rowKeyCount.get(it.key) ?? 0) + 1);

  const stats = { reference: refs.length, matched: 0, byPosition: 0, byAddress: 0, contradicted: 0, ambiguous: 0, conflicts: 0, unmatched: 0 };
  const proposals = items.map((it) => {
    if (!it) return null;
    const nearby = within(grid, it, MATCH_RADIUS_M);
    const compatible = nearby.filter((c) => !contradicts(it, c));
    if (nearby.length > 0 && compatible.length === 0) { stats.contradicted++; return null; }
    const candidates = narrow(compatible, it, (c) => c.key, (c) => c.brand);
    if (candidates.length === 1) return { ref: candidates[0], how: 'byPosition', item: it };
    if (candidates.length > 1) { stats.ambiguous++; return null; }
    const byKey = it.key && rowKeyCount.get(it.key) === 1 ? refByKey.get(it.key) : undefined;
    if (byKey && distanceM(it, byKey) <= ADDRESS_MATCH_MAX_M) return { ref: byKey, how: 'byAddress', item: it };
    stats.unmatched++;
    return null;
  });

  const claimants = new Map();
  for (const p of proposals) if (p) (claimants.get(p.ref.ideess) ?? claimants.set(p.ref.ideess, []).get(p.ref.ideess)).push(p);
  const ids = proposals.map((p) => {
    if (!p) return '';
    const rivals = claimants.get(p.ref.ideess);
    if (rivals.length > 1) {
      const winners = narrow(rivals, p.ref, (x) => x.item.key, (x) => x.item.brand);
      if (winners.length !== 1 || winners[0] !== p) { stats.conflicts++; return ''; }
    }
    stats[p.how]++;
    stats.matched++;
    return p.ref.ideess;
  });
  return { ids, stats };
}

/**
 * Parsed Geoportal rows + reference stations → MINETUR-shaped payload, with
 * IDEESS and IDProvincia filled in. Rows whose province cannot be told are
 * dropped here (they would land in a bogus "ES-" department).
 * @param {{ Fecha?: string, rows: object[] }} parsed from parseGeoportalXls
 * @returns {{ payload: { Fecha?: string, ListaEESSPrecio: object[] }, xlsStats: object }}
 */
export function geoportalRowsToMinetur({ Fecha, rows }, reference) {
  const kept = [];
  let badProvince = 0;
  for (const row of rows) {
    const code = provinceCode(row.Provincia, row['C.P.']);
    if (!code) { badProvince++; continue; }
    kept.push({ ...row, IDProvincia: code });
  }
  const { ids, stats } = matchStationIds(kept, reference);
  const list = kept.map((row, i) => ({ ...row, IDEESS: ids[i] }));
  const payload = Fecha ? { Fecha, ListaEESSPrecio: list } : { ListaEESSPrecio: list };
  return { payload, xlsStats: { rows: rows.length, badProvince, ids: stats } };
}

/** parseGeoportalXls + geoportalRowsToMinetur. */
export async function geoportalXlsToMinetur(buffer, reference) {
  return geoportalRowsToMinetur(await parseGeoportalXls(buffer), reference);
}

// ─── Published stations the workbook lacks ────────────────

/**
 * How long a published station missing from the workbook stays online. Long
 * enough for a passing absence (once retired, only the API can give its id
 * back), short enough not to keep a closed station: the app already flags a
 * price older than 72 h.
 */
export const KEEP_MISSING_MS = 7 * 24 * 3600_000;

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[\d:.]*Z$/;
const madridDay = (epochMs) => formatMadridFecha(epochMs).slice(0, 10).split('/').reverse().join('-');

/**
 * The instant a published price was read, as `…Z`, or null when it cannot be
 * told: `d` itself when it already is one, else the previous publication's
 * instant when it falls on the day `d` in Madrid.
 */
function readingInstant(d, previousLastUpdate) {
  if (typeof d !== 'string') return null;
  if (UTC_INSTANT.test(d)) return Number.isFinite(Date.parse(d)) ? d : null;
  const previous = Date.parse(previousLastUpdate ?? '');
  return Number.isFinite(previous) && madridDay(previous) === d ? new Date(previous).toISOString() : null;
}

/** True when the ministry lists the station but gives no price to the public any more (a misprint is not that). */
function isWithdrawn(row) {
  if (row['Tipo Venta'] && row['Tipo Venta'] !== 'P') return true;
  return Object.keys(ES_FUEL_COLUMNS).every((c) => !row[c]);
}

/**
 * What becomes of the published stations absent from the fresh groups: kept
 * with their old price and the REAL instant of its reading, or retired.
 *
 * The instant must be a full one: a bare day equal to the country's day would
 * be displayed with the country's new hour (src/lib/priceAge.ts), i.e. an old
 * price would look fresh. Unknown instant → retired. Also retired: older than
 * KEEP_MISSING_MS before `snapshot`; listed by the workbook without a public
 * price; province unknown, or without any fresh station (keeping the old ones
 * would hide a lost province from the missing-department guard).
 *
 * Pure: neither the reference nor `groups` is modified.
 * @param {{ stations: object[], provinces?: Map<number, string> }} reference
 *   `provinces`: station id → key of its published file; else the postcode tells.
 * @param {{ rows: object[], groups: Record<string, object[]>, snapshot: number, previousLastUpdate?: string|null, keep?: boolean }} context
 *   `rows`: MINETUR-shaped workbook rows; `snapshot`: their instant (epoch ms);
 *   `keep: false` retires every absent station.
 * @returns {{ groups: Record<string, object[]>, kept: number, keptOldest: string|null, retired: number }}
 *   `groups`: the kept stations only.
 */
export function keepMissingStations({ stations, provinces }, { rows, groups, snapshot, previousLastUpdate, keep = true }) {
  const fresh = new Set(Object.values(groups).flat().map((s) => s.id));
  const withdrawn = gridOf(rows.filter(isWithdrawn).flatMap((row) => {
    const lat = parseCoord(row['Latitud']);
    const lng = parseCoord(row['Longitud (WGS84)']);
    return lat === undefined || lng === undefined ? [] : [{ lat, lng, key: addressKey(row['C.P.'], row['Dirección']) }];
  }));

  const out = { groups: {}, kept: 0, keptOldest: null, retired: 0 };
  for (const s of usableStations(stations)) {
    if (fresh.has(s.id)) continue;
    const code = provinceCode('', s.cp);
    const province = provinces?.get(s.id) ?? (code && `ES-${code}`);
    const key = addressKey(s.cp, s.addr);
    const fuels = Object.entries(s.fuels ?? {}).map(([fuel, f]) => [fuel, { ...f, d: readingInstant(f?.d, previousLastUpdate) }]);
    const oldest = fuels.map(([, f]) => f.d).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const keepable = keep
      && groups[province]?.length > 0
      && fuels.length > 0 && fuels.every(([, f]) => f.d !== null)
      && snapshot - Date.parse(oldest) <= KEEP_MISSING_MS
      && !within(withdrawn, s, MATCH_RADIUS_M).some((row) => row.key && row.key === key);
    if (!keepable) { out.retired++; continue; }
    (out.groups[province] ??= []).push({ ...s, fuels: Object.fromEntries(fuels) });
    out.kept++;
    if (out.keptOldest === null || Date.parse(oldest) < Date.parse(out.keptOldest)) out.keptOldest = oldest;
  }
  return out;
}

// ─── Is it the same country? ──────────────────────────────

/** Share in %, one decimal, rounded DOWN: a refusal at 98.998 % must not read « 99 % ». */
export function floorPercent(part, total) {
  return Math.floor((part * 1000) / total) / 10;
}

/**
 * Throws when the workbook and the reference are not about the same stations:
 * a partial workbook, or a wrong or stale reference. Measures how many of the
 * published stations are found, never how many rows are unknown to us — a new
 * station is not a loss.
 *
 * Only matches BY POSITION count. A station found by its address alone keeps
 * its id but proves nothing: shifted by 11 m, the live reference still gives
 * 9 517 of its 9 920 ids that way (measured 24/12/2026).
 *
 * `acceptCountChange` lowers the bar to MIN_COVERAGE_ACCEPTED, for a `live`
 * reference only: the checkout's (98.34 %) would otherwise get in. The message
 * says what to run when that option is the way out, and that it is not otherwise.
 * @param {ReturnType<typeof matchStationIds>['stats']} idStats
 * @param {{ acceptCountChange?: boolean, origin?: 'live'|'checkout' }} [context]
 */
export function checkIdCoverage({ reference, byPosition }, { acceptCountChange = false, origin = 'live' } = {}) {
  if (!(reference > 0)) throw new Error('no published station to compare the workbook with (empty station-id reference)');
  const min = acceptCountChange && origin === 'live' ? MIN_COVERAGE_ACCEPTED : MIN_COVERAGE;
  const coverage = byPosition / reference;
  if (coverage >= min) return;
  let next;
  if (origin !== 'live') next = 'compared with the old checkout files because the live site was unreachable, the next run will retry';
  else if (coverage >= MIN_COVERAGE_ACCEPTED) next = acceptCountChangeHint('ES');
  else next = `partial workbook or wrong reference, accept_count_change does not lift this below ${MIN_COVERAGE_ACCEPTED * 100} %`;
  throw new Error(`only ${byPosition} of the ${reference} published stations found (${floorPercent(byPosition, reference)} %, min ${min * 100} %) — ${next}`);
}
