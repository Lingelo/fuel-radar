/**
 * Le classeur du Geoportal contre la dernière publication : cas fabriqués,
 * passés à la vraie chaîne (fetchSpain) avec les seuils de production. Les
 * classeurs sont de vrais fichiers BIFF8 construits en mémoire.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { priceAge } from '../../src/lib/priceAge.ts';
import { pipelineConfig } from '../lib/config.mjs';
import { ES_ID_OFFSET, buildSpainGroups } from '../lib/iberia.mjs';
import { runCountry } from '../lib/publish.mjs';
import { fetchSpain, loadSpainReference, spainSources } from '../lib/spain-sources.mjs';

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

// ─── Stations publiées absentes du classeur (A4) ────────

const byId = (groups, i) => allStations(groups).find((s) => s.id === ES_ID_OFFSET + 1000 + i);
const without = (list, ...missing) => list.filter((s) => !missing.some((i) => s.IDEESS === String(1000 + i)));
/** Change la station n° i de cette liste. */
const edited = (list, i, change) => list.map((s) => (s.IDEESS === String(1000 + i) ? { ...s, ...change } : s));
/** Change le `d` de la station publiée n° i. */
const redated = (groups, i, d) => Object.fromEntries(Object.entries(groups).map(([k, l]) => [
  k, l.map((s) => (s.id === ES_ID_OFFSET + 1000 + i ? { ...s, fuels: { Gazole: { ...s.fuels.Gazole, d } } } : s)),
]));
/** Invariant de comptage : chaque station de la référence est retrouvée, gardée ou retirée. */
function assertAccounted({ stats: { xls } }) {
  assert.equal(xls.ids.matched + xls.kept + xls.retired, xls.ids.reference);
}

test('station absente → gardée avec son ancien prix et l’instant réel de son relevé, sans autre changement', async () => {
  const reference = published(stations(600, { price: '1,111' }), BEFORE.fecha);
  const frozen = JSON.stringify(reference);
  const r = await run(without(stations(600), 7), reference);
  const kept = byId(r.groups, 7);
  assert.deepEqual(kept, { ...byId(reference, 7), fuels: { Gazole: { p: 1.111, d: BEFORE.at } } });
  assert.ok(r.groups['ES-50'].includes(kept), 'dans le fichier de sa province');
  assert.equal(allStations(r.groups).length, 600);
  assert.equal(new Set(allStations(r.groups).map((s) => s.id)).size, 600, 'aucun doublon');
  assert.equal(r.stats.xls.kept, 1);
  assert.equal(r.stats.xls.keptOldest, BEFORE.at);
  assert.equal(r.stats.xls.retired, 0);
  assertAccounted(r);
  assert.equal(JSON.stringify(reference), frozen, 'la référence n’est pas modifiée');
});

test('jamais redatée : deux runs le même jour, l’instant ne bouge pas et l’app l’affiche, pas celui du pays', async () => {
  // Publication de 01:00, puis classeurs de 03:00 et de 20:00 : tous du 24/12.
  const first = await run(without(stations(600), 7), published(stations(600), '24/12/2026 01:00'), { previous: '2026-12-24T00:00:00.000Z' });
  assert.equal(byId(first.groups, 7).fuels.Gazole.d, '2026-12-24T00:00:00.000Z');
  const evening = { fecha: '24/12/2026 20:00', at: '2026-12-24T19:00:00.000Z' };
  const second = await run(without(stations(600), 7), first.groups, { snapshot: evening, previous: first.snapshotAt });
  assert.equal(byId(second.groups, 7).fuels.Gazole.d, '2026-12-24T00:00:00.000Z');

  const meta = { lastUpdate: second.snapshotAt, countries: { ES: { lastUpdate: second.snapshotAt, stations: 600, status: 'ok' } } };
  const shown = (i) => {
    const s = byId(second.groups, i);
    return new Date(priceAge(s.id, s.fuels.Gazole, meta, Date.parse('2026-12-24T19:30:00Z')).at).toISOString();
  };
  assert.equal(shown(7), '2026-12-24T00:00:00.000Z');
  assert.equal(shown(8), evening.at, 'une station fraîche a bien l’instant du pays');
});

test('station absente puis revenue → même identifiant, prix et date neufs', async () => {
  const first = await run(without(stations(600), 7), published(stations(600), BEFORE.fecha));
  const later = { fecha: '24/12/2026 05:00', at: '2026-12-24T04:00:00.000Z' };
  const back = await run(stations(600, { price: '1,777' }), first.groups, { snapshot: later, previous: first.snapshotAt });
  assert.deepEqual(byId(back.groups, 7).fuels, { Gazole: { p: 1.777, d: '2026-12-24' } });
  assert.equal(back.stats.xls.kept, 0);
  assert.equal(back.stats.xls.keptOldest, null);
});

test('gardée sept jours au plus', async () => {
  const reference = published(stations(600), BEFORE.fecha);
  const list = without(stations(600), 7);
  const week = await run(list, redated(reference, 7, '2026-12-17T02:00:00.000Z'));
  assert.equal(byId(week.groups, 7).fuels.Gazole.d, '2026-12-17T02:00:00.000Z', 'sept jours pile : gardée');
  const older = await run(list, redated(reference, 7, '2026-12-17T01:59:59.000Z'));
  assert.equal(byId(older.groups, 7), undefined);
  assert.equal(older.stats.xls.retired, 1);
  assertAccounted(older);
});

test('instant du relevé inconnu → retirée plutôt que datée au jugé', async () => {
  const reference = published(stations(600), BEFORE.fecha);
  const cases = [
    [reference, '2026-12-22T12:00:00.000Z'], // la publication est d'un autre jour que le prix
    [reference, undefined],
    [redated(reference, 7, 'hier'), BEFORE.at],
    [redated(reference, 7, '2026-12-21T13:00:00'), BEFORE.at], // sans fuseau
    [redated(reference, 7, undefined), BEFORE.at],
  ];
  for (const [groups, previous] of cases) {
    // null : « undefined » ferait reprendre la valeur par défaut de run().
    const r = await run(without(stations(600), 7), groups, { previous: previous ?? null });
    assert.equal(byId(r.groups, 7), undefined);
    assert.equal(r.stats.xls.retired, 1);
  }
});

test('le jour du relevé est celui de Madrid, pas le jour UTC', async () => {
  // 24/12 00:30 à Madrid = 23/12 23:30 UTC.
  const r = await run(without(stations(600), 7), published(stations(600), '24/12/2026 00:30'), { previous: '2026-12-23T23:30:00.000Z' });
  assert.equal(byId(r.groups, 7).fuels.Gazole.d, '2026-12-23T23:30:00.000Z');
});

test('présente dans le classeur mais sans prix ou en vente restreinte → retirée ; prix illisible → gardée', async () => {
  const reference = published(stations(600), BEFORE.fecha);
  for (const change of [{ 'Precio Gasoleo A': '' }, { 'Tipo Venta': 'R' }]) {
    const r = await run(edited(stations(600), 7, change), reference);
    assert.equal(byId(r.groups, 7), undefined, JSON.stringify(change));
    assert.equal(r.stats.xls.retired, 1);
    assertAccounted(r);
  }
  // Une faute de frappe du ministère n'est pas un retrait de prix.
  const typo = await run(edited(stations(600), 7, { 'Precio Gasoleo A': '15,99' }), reference);
  assert.equal(byId(typo.groups, 7).fuels.Gazole.d, BEFORE.at);
  // Une autre installation sans prix au même point (autre adresse) ne la retire pas.
  const neighbour = { ...station(7), 'Dirección': 'OTRA CALLE', 'Precio Gasoleo A': '' };
  const shared = await run([...without(stations(600), 7), neighbour], reference);
  assert.ok(byId(shared.groups, 7));
});

test('station retrouvée par son adresse seule (position corrigée) → une seule fois, avec le prix neuf', async () => {
  const lat = Number(station(7).Latitud.replace(',', '.')) + 0.001; // ≈ 111 m
  const moved = edited(stations(600, { price: '1,777' }), 7, { Latitud: String(lat).replace('.', ',') });
  const r = await run(moved, published(stations(600), BEFORE.fecha));
  assert.equal(allStations(r.groups).filter((s) => s.addr === 'CALLE NUMERO 7').length, 1);
  assert.equal(byId(r.groups, 7).fuels.Gazole.p, 1.777);
  assert.equal(r.stats.xls.ids.byAddress, 1);
  assertAccounted(r);
});

test('référence du dépôt (site injoignable) → rien n’est gardé', async () => {
  const r = await run(without(stations(600), 7), published(stations(600), BEFORE.fecha), { origin: 'checkout' });
  assert.equal(byId(r.groups, 7), undefined);
  assert.equal(r.stats.xls.kept, 0);
  assert.equal(r.stats.xls.retired, 1);
});

test('l’API officielle répond → une station absente est vraiment retirée, aucun compteur du classeur', async () => {
  const list = without(stations(600), 7);
  const r = await run(list, published(stations(600), BEFORE.fecha), {
    sources: spainSources({}),
    fetchImpl: async () => new Response(JSON.stringify({ Fecha: NOW.fecha, ListaEESSPrecio: list })),
  });
  assert.equal(r.feed.id, 'energia.serviciosmin.gob.es');
  assert.equal(byId(r.groups, 7), undefined);
  assert.equal(r.stats.xls, undefined);
});

test('province : la clé du fichier publié passe avant le code postal', async () => {
  // Station de Saragosse (ES-50) avec un code postal de Madrid.
  const list = edited(stations(600), 7, { 'C.P.': '28999' });
  const reference = published(list, BEFORE.fecha);
  const provinces = new Map(Object.entries(reference).flatMap(([key, l]) => l.map((s) => [s.id, key])));
  const r = await run(without(list, 7), reference, { loadReference: async () => ({ stations: allStations(reference), origin: 'live', provinces }) });
  assert.ok(byId({ zaragoza: r.groups['ES-50'] }, 7));
  assert.equal(byId({ madrid: r.groups['ES-28'] }, 7), undefined);
});

test('ni clé de fichier ni code postal → retirée', async () => {
  const reference = published(edited(stations(600), 7, { 'C.P.': '' }), BEFORE.fecha);
  const r = await run(without(stations(600), 7), reference);
  assert.equal(byId(r.groups, 7), undefined);
  assert.equal(r.stats.xls.retired, 1);
});

// ─── Jusqu'à la publication : runCountry et site en ligne simulé ──

const LIVE = 'https://live.test/data/';

/** Faux GitHub Pages qui sert cette publication espagnole. */
function liveSite(groups, lastUpdate) {
  const files = {
    'meta.json': { lastUpdate, countries: { ES: { lastUpdate, stations: allStations(groups).length, status: 'ok' } } },
    'dept-bbox.json': Object.fromEntries(Object.keys(groups).map((k) => [k, [0, 0, 0, 0]])),
    ...Object.fromEntries(Object.entries(groups).map(([k, l]) => [`departments/${k}.json`, l])),
  };
  return async (url) => {
    const path = url.slice(LIVE.length);
    return path in files ? new Response(JSON.stringify(files[path])) : new Response('Not Found', { status: 404 });
  };
}

/** runCountry('ES') avec le vrai loadSpainReference ; rend le statut et les fichiers écrits. */
async function publishRun(list, groups, { snapshot = NOW, previous = BEFORE.at, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'es-coverage-'));
  try {
    const cfg = pipelineConfig({ FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: LIVE });
    const http = { fetchImpl: liveSite(groups, previous), log: quiet, sleep: async () => {} };
    const produce = (context) => run(list, null, {
      snapshot,
      previous: context.previous.lastUpdate,
      minStations: undefined, // le vrai plancher
      loadReference: ({ signal }) => loadSpainReference(cfg, { signal, ...http }),
      ...options,
    });
    const status = await runCountry('ES', produce, { cfg, now: new Date(Date.parse(snapshot.at) + 10 * 60_000), ...http });
    const files = Object.fromEntries(readdirSync(cfg.deptDir).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(cfg.deptDir, f), 'utf8'))]));
    return { status, files };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** 5 300 stations (plancher réel : 5 000), dont les 20 dernières à Melilla. */
const spain = () => [...stations(5280), ...stations(20, { from: 5280, province: ['MELILLA', '52'] })];

test('publication : station absente écrite dans le fichier de sa province, champs publiés seulement', async () => {
  const { status, files } = await publishRun(without(spain(), 7), published(spain(), BEFORE.fecha));
  assert.equal(status.status, 'ok', status.error);
  assert.equal(status.stations, 5300);
  const kept = byId({ zaragoza: files['ES-50'] }, 7);
  assert.equal(kept.fuels.Gazole.d, BEFORE.at);
  assert.deepEqual(Object.keys(kept).sort(), Object.keys(byId(files, 11)).sort(), 'aucun champ interne');
});

test('province perdue (0,4 % des stations) → toujours refusée, les stations gardées ne la masquent pas', async () => {
  const { status, files } = await publishRun(stations(5280), published(spain(), BEFORE.fecha));
  assert.equal(status.status, 'stale');
  // Seule raison : ni la couverture, ni le plancher.
  assert.match(status.error, /^rejected by publication guards: missing departments vs the last publication: ES-52/);
  assert.equal(files['ES-52'].length, 20, 'la dernière publication reste en ligne');
});
