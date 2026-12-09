#!/usr/bin/env node
/**
 * Rebuilds the Geoportal XLS test fixtures from real files:
 *
 *   node scripts/test/tools/make-es-geoportal-fixture.mjs <preciosEESS_es.xls> <EstacionesTerrestres.json>
 *
 * The REST JSON (same day or close) supplies the IDEESS that the XLS lacks.
 * Writes, in scripts/test/fixtures/:
 *   es-geoportal.xls             the 4 preamble/header rows + a few real station
 *                                rows, cell text unchanged, re-encoded as BIFF8
 *                                by SheetJS (same container: OLE2, sheet "Page 1")
 *   es-geoportal-reference.json  those stations as published (ES_ID_OFFSET + IDEESS)
 *
 * Fixtures of 09/12/2026 built from the Wayback copies of the 02/09/2026 XLS
 * (web.archive.org/web/20260902033930id_/…) and REST JSON of 03/09/2026
 * (…/20260903110607id_/…): the Geoportal answered 503 from outside GitHub.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { buildSpainGroups, parseCoord } from '../../lib/iberia.mjs';

// Same stations as es-minetur.json (motorway / parcel A-1 / "JUNTO" / GNV only /
// no diesel / Canarias / 24 h / brand "Nº 10.935").
const WANTED = ['4375', '12647', '5312', '11087', '8010', '3470', '13427', '13064', '14612', '7764', '13933', '15000'];

const [xlsPath, restPath] = process.argv.slice(2);
if (!xlsPath || !restPath) {
  console.error('usage: make-es-geoportal-fixture.mjs <preciosEESS_es.xls> <EstacionesTerrestres.json>');
  process.exit(2);
}
const out = (name) => new URL(`../fixtures/${name}`, import.meta.url);

const original = XLSX.read(readFileSync(xlsPath), { type: 'buffer', dense: true });
const ws = original.Sheets[original.SheetNames[0]];
const table = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
const header = table[3];
const col = (name) => header.findIndex((h) => String(h).trim() === name);
const [LAT, LNG, RTL] = [col('Latitud'), col('Longitud'), col('Rótulo')];
const rows = table.slice(4);
const rest = JSON.parse(readFileSync(restPath, 'utf8')).ListaEESSPrecio;
const coordKey = (lat, lng) => `${lat}|${lng}`;

const xlsByCoord = new Map();
for (const r of rows) (xlsByCoord.get(coordKey(r[LAT], r[LNG])) ?? xlsByCoord.set(coordKey(r[LAT], r[LNG]), []).get(coordKey(r[LAT], r[LNG]))).push(r);
const restByCoord = new Map();
for (const r of rest) (restByCoord.get(coordKey(r.Latitud, r['Longitud (WGS84)'])) ?? restByCoord.set(coordKey(r.Latitud, r['Longitud (WGS84)']), []).get(coordKey(r.Latitud, r['Longitud (WGS84)']))).push(r);

const picked = [];
const refRows = [];
for (const id of WANTED) {
  const r = rest.find((x) => x.IDEESS === id);
  const hits = r ? xlsByCoord.get(coordKey(r.Latitud, r['Longitud (WGS84)'])) ?? [] : [];
  if (hits.length !== 1) { console.warn(`IDEESS ${id}: ${hits.length} XLS row(s) at its position — skipped`); continue; }
  picked.push(hits[0]);
  refRows.push(r);
}

// Two stations on one site (same coordinates), told apart by brand.
const pair = [...xlsByCoord.entries()].find(([k, xs]) => {
  const rs = restByCoord.get(k) ?? [];
  return xs.length === 2 && rs.length === 2 && xs[0][RTL] !== xs[1][RTL] && rs.every((x) => xs.some((y) => y[RTL] === x['Rótulo']));
});
if (pair) { picked.push(...pair[1]); refRows.push(...restByCoord.get(pair[0])); } else console.warn('no co-located pair found');

// A station the reference does not know (none within 500 m): left without id.
const lone = rows.find((r) => {
  const lat = parseCoord(r[LAT]); const lng = parseCoord(r[LNG]);
  return r[col('Precio gasóleo A')] && !rest.some((x) => Math.abs(parseCoord(x.Latitud) - lat) < 0.005 && Math.abs(parseCoord(x['Longitud (WGS84)']) - lng) < 0.005);
});
if (lone) picked.push(lone); else console.warn('no unknown station found');

const sheet = XLSX.utils.aoa_to_sheet([...table.slice(0, 4), ...picked]);
sheet['!merges'] = ws['!merges'];
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, sheet, original.SheetNames[0]);
writeFileSync(out('es-geoportal.xls'), XLSX.write(book, { bookType: 'biff8', type: 'buffer' }));

const reference = Object.values(buildSpainGroups({ Fecha: JSON.parse(readFileSync(restPath, 'utf8')).Fecha, ListaEESSPrecio: refRows }).groups).flat();
writeFileSync(out('es-geoportal-reference.json'), `${JSON.stringify(reference, null, 1)}\n`);
console.log(`${picked.length} XLS rows, ${reference.length} reference stations`);
