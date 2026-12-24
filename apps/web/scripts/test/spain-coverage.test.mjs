/**
 * Le classeur du Geoportal contre la dernière publication : cas fabriqués,
 * passés à la vraie chaîne (fetchSpain) avec les seuils de production. Les
 * classeurs sont de vrais fichiers BIFF8 construits en mémoire.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { ES_ID_OFFSET, buildSpainGroups } from '../lib/iberia.mjs';
import { fetchSpain, spainSources } from '../lib/spain-sources.mjs';

const GEOPORTAL = 'geoportalgasolineras.es';
const quiet = { log() {}, warn() {}, error() {} };
const allStations = (groups) => Object.values(groups).flat();

// ─── Fabrique ───────────────────────────────────────────

const PROVINCES = [['ALBACETE', '02'], ['MADRID', '28'], ['SEVILLA', '41'], ['ZARAGOZA', '50']];

/**
 * Station officielle n° i. Grille de 0,05° (≥ 4 km entre voisines, bien plus
 * que les 500 m du repli par adresse), adresses toutes différentes, et deux
 * voisines n'ont jamais le même code postal.
 */
function station(i, { price = '1,500', province = PROVINCES[i % PROVINCES.length] } = {}) {
  return {
    IDEESS: String(1000 + i),
    IDProvincia: province[1],
    Provincia: province[0],
    'C.P.': `${province[1]}${String(100 + (i % 800))}`,
    'Dirección': `CALLE NUMERO ${i}`,
    Localidad: `PUEBLO ${i}`,
    Latitud: (36.5 + Math.floor(i / 100) * 0.05).toFixed(6).replace('.', ','),
    'Longitud (WGS84)': (-6 + (i % 100) * 0.05).toFixed(6).replace('.', ','),
    'Rótulo': 'REPSOL',
    'Tipo Venta': 'P',
    Horario: 'L-D: 24H',
    'Precio Gasoleo A': price,
  };
}
/** Stations n° from … from + n - 1. */
const stations = (n, { from = 0, ...extra } = {}) => Array.from({ length: n }, (_, k) => station(from + k, extra));

// En-têtes du vrai fichier → champ MINETUR (les carburants non remplis restent vides).
const HEADER = {
  Provincia: 'Provincia', Localidad: 'Localidad', 'Código postal': 'C.P.', 'Dirección': 'Dirección',
  Longitud: 'Longitud (WGS84)', Latitud: 'Latitud', 'Precio gasóleo A': 'Precio Gasoleo A',
  'Precio gasolina 95 E5': 'Precio Gasolina 95 E5', 'Precio gasolina 95 E10': 'Precio Gasolina 95 E10',
  'Precio gasolina 98 E5': 'Precio Gasolina 98 E5', 'Precio gasolina 95 E85': 'Precio Gasolina 95 E85',
  'Precio gases licuados del petróleo': 'Precio Gases licuados del petróleo',
  'Rótulo': 'Rótulo', 'Tipo venta': 'Tipo Venta', Horario: 'Horario',
};

/** Le classeur du ministère : ces stations, SANS identifiant. */
function workbook(list, fecha) {
  const rows = [
    ['Fecha:', fecha], ['Descripción:', 'x'], ['Siglas:', 'x'], Object.keys(HEADER),
    ...list.map((s) => Object.values(HEADER).map((field) => s[field] ?? '')),
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Page 1');
  return XLSX.write(book, { bookType: 'biff8', type: 'buffer' });
}

/** Ce que le site publie quand l'API officielle rend ces stations. */
const published = (list, fecha) => buildSpainGroups({ Fecha: fecha, ListaEESSPrecio: list }).groups;

/** Dernière publication et relevé du classeur (heure de Madrid, UTC+1 en décembre). */
const BEFORE = { fecha: '21/12/2026 13:00', at: '2026-12-21T12:00:00.000Z' };
const NOW = { fecha: '24/12/2026 03:00', at: '2026-12-24T02:00:00.000Z' };

/** Un run où seul le classeur répond. `reference` : { dept: Station[] } déjà publié. */
function run(list, reference, { snapshot = NOW, origin = 'live', previous = BEFORE.at, ...options } = {}) {
  return fetchSpain({
    sources: spainSources({}).filter((s) => s.id === GEOPORTAL),
    fetchImpl: async () => new Response(workbook(list, snapshot.fecha)),
    sleep: async () => {},
    log: quiet,
    now: new Date(Date.parse(snapshot.at) + 10 * 60_000),
    minStations: 100,
    previousLastUpdate: previous,
    loadReference: async () => ({ stations: allStations(reference), origin }),
    ...options,
  });
}
const refusal = async (...args) => {
  const outcome = await run(...args).then(() => null, (err) => err);
  assert.ok(outcome instanceof Error, 'le classeur aurait dû être refusé');
  return outcome.message;
};
const shift = (groups, dLat) => Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, l.map((s) => ({ ...s, lat: s.lat + dLat }))]));

// ─── Couverture : les stations publiées, pas les nouvelles ──

test('beaucoup de stations nouvelles (15 %) → accepté ; aucune n’est publiée, aucun identifiant inventé', async () => {
  const reference = published(stations(600), BEFORE.fecha);
  const r = await run(stations(706), reference);
  const known = new Set(allStations(reference).map((s) => s.id));
  const ids = allStations(r.groups).map((s) => s.id);
  assert.equal(ids.length, 600);
  assert.ok(ids.every((id) => known.has(id)), 'tous les identifiants viennent de la référence');
  assert.ok(!allStations(r.groups).some((s) => s.addr === 'CALLE NUMERO 650'));
  assert.equal(r.stats.badId, 106, 'les lignes sans identifiant sont comptées');
  assert.equal(r.snapshotAt, NOW.at);
});

test('chaque station garde SON identifiant, avec le prix du classeur', async () => {
  const r = await run(stations(600, { price: '1,234' }), published(stations(600), BEFORE.fecha));
  for (const s of allStations(r.groups)) {
    assert.equal(s.addr, `CALLE NUMERO ${s.id - ES_ID_OFFSET - 1000}`);
    assert.deepEqual(s.fuels, { Gazole: { p: 1.234, d: '2026-12-24' } });
  }
});

test('beaucoup de stations publiées perdues (10 %) → refusé, avec les nombres', async () => {
  const message = await refusal(stations(540), published(stations(600), BEFORE.fecha));
  assert.match(message, /540 of the 600 published stations found \(90 %, min 99 %\)/);
});

test('des stations nouvelles ne compensent pas des stations perdues', async () => {
  const list = [...stations(540), ...stations(200, { from: 600 })];
  assert.match(await refusal(list, published(stations(600), BEFORE.fecha)), /540 of the 600 published stations/);
});

test('seuil : 99 % retrouvées pile → accepté ; 98 % → refusé', async () => {
  const reference = published(stations(600), BEFORE.fecha);
  await assert.doesNotReject(run(stations(594), reference));
  assert.match(await refusal(stations(588), reference), /588 of the 600 published stations found \(98 %, min 99 %\)/);
});

test('un refus ne s’affiche jamais « 99 % » : le pourcentage est arrondi vers le bas', async () => {
  // 989 / 1 000 et 1 087 / 1 098 = 98,998 %.
  assert.match(await refusal(stations(989), published(stations(1000), BEFORE.fecha)), /\(98\.9 %, min 99 %\)/);
  assert.match(await refusal(stations(1087), published(stations(1098), BEFORE.fecha)), /\(98\.9 %, min 99 %\)/);
});

test('référence décalée de 11 m, adresses intactes → refusée, bien que l’adresse retrouve tout', async () => {
  const lines = [];
  const reference = shift(published(stations(600), BEFORE.fecha), 0.0001);
  const message = await refusal(stations(600), reference, { log: { ...quiet, log: (l) => lines.push(l) } });
  assert.match(message, /0 of the 600 published stations found \(0 %, min 99 %\)/);
  // Le piège : comptées par adresse, elles seraient toutes « retrouvées ».
  assert.ok(lines.some((l) => /"byPosition":0,"byAddress":600/.test(l)), lines.join('\n'));
});

test('référence dont les coordonnées ont glissé d’une ligne → refusée, aucun prix chez la voisine', async () => {
  const list = allStations(published(stations(600), BEFORE.fecha)).sort((a, b) => a.id - b.id);
  const slipped = { 'ES-28': list.map((s, i) => ({ ...s, lat: list[(i + 1) % 600].lat, lng: list[(i + 1) % 600].lng })) };
  assert.match(await refusal(stations(600), slipped), /0 of the 600 published stations found/);
});

test('référence vide → refusée, même si le classeur est bon', async () => {
  assert.match(await refusal(stations(600), {}), /no published station to compare/);
});
