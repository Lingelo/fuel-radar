import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import {
  MIN_COVERAGE,
  checkIdCoverage,
  geoportalXlsToMinetur,
  matchStationIds,
  parseGeoportalXls,
  provinceCode,
} from '../lib/geoportal-xls.mjs';
import { fetchBuffer } from '../lib/http.mjs';
import { ES_ID_OFFSET, buildSpainGroups, spainSnapshotTime } from '../lib/iberia.mjs';
import { buildMeta } from '../lib/meta.mjs';
import { ES_DEADLINE_MS, fetchSpain, loadSpainReference, spainSources } from '../lib/spain-sources.mjs';

// Extrait réel du fichier du 02/09/2026 (voir scripts/test/tools/make-es-geoportal-fixture.mjs).
const xls = () => readFileSync(new URL('./fixtures/es-geoportal.xls', import.meta.url));
const reference = () => JSON.parse(readFileSync(new URL('./fixtures/es-geoportal-reference.json', import.meta.url), 'utf8'));
const allStations = (groups) => Object.values(groups).flat();
const byId = (groups, ideess) => allStations(groups).find((s) => s.id === ES_ID_OFFSET + ideess);
const quiet = { log() {}, warn() {}, error() {} };

async function convert(ref = reference()) {
  const { payload, xlsStats } = await geoportalXlsToMinetur(xls(), ref);
  return { ...buildSpainGroups(payload), payload, xlsStats };
}

/** Classeur BIFF8 construit à partir de lignes (cas invalides). */
function workbook(rows) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Page 1');
  return XLSX.write(book, { bookType: 'biff8', type: 'buffer' });
}
async function realTable() {
  const wb = XLSX.read(xls(), { type: 'buffer' });
  return XLSX.utils.sheet_to_json(wb.Sheets['Page 1'], { header: 1, raw: true, defval: '' });
}

// ─── Lecture du fichier ─────────────────────────────────

test('XLS Géoportail : date « Fecha: » en tête, en-tête en ligne 4, cellules texte à virgule décimale', async () => {
  const { Fecha, rows } = await parseGeoportalXls(xls());
  assert.equal(Fecha, '02/09/2026 05:00');
  assert.equal(new Date(spainSnapshotTime({ Fecha })).toISOString(), '2026-09-02T03:00:00.000Z', 'heure de Madrid (CEST)');
  assert.equal(rows.length, 15);
  const first = rows[0];
  assert.equal(first['C.P.'], '02250', 'zéro initial du code postal conservé');
  assert.equal(first.Latitud, '39,211417');
  assert.equal(first['Longitud (WGS84)'], '-1,539167');
  assert.equal(first['Precio Gasoleo A'], '1,689');
  assert.equal(first['Tipo Venta'], 'P');
  assert.equal('IDEESS' in first, false, 'le fichier ne porte pas d’identifiant');
});

test('XLS Géoportail : mêmes filtres, autoroutes, provinces et carburants que le flux REST (mêmes stations que es-minetur.json)', async () => {
  const { groups, stats, xlsStats } = await convert();
  // Autoroutes : vraies A-30 / A-31, pas la parcelle A-1, la régionale A-214 ni « JUNTO AL HOSTAL ».
  assert.equal(byId(groups, 5312).hw, true);
  assert.equal(byId(groups, 11087).hw, true);
  assert.equal(byId(groups, 12647).hw, undefined);
  assert.equal(byId(groups, 3470).hw, undefined);
  assert.equal(byId(groups, 8010).hw, undefined);
  // GNV seulement → non publiées (et jamais candidates à un id).
  assert.equal(byId(groups, 13427), undefined);
  assert.equal(byId(groups, 14612), undefined);
  assert.equal(byId(groups, 13064).fuels.Gazole, undefined, 'pas de gazole');
  assert.equal(byId(groups, 13933).h24, true);
  assert.ok(groups['ES-35'].some((s) => s.id === ES_ID_OFFSET + 7764), 'Canaries');
  const s = byId(groups, 4375);
  assert.ok(groups['ES-02'].includes(s), 'province ALBACETE → ES-02');
  assert.equal(s.brand, undefined, '« Nº 10.935 » n’est pas une marque');
  assert.deepEqual(s.fuels.Gazole, { p: 1.689, d: '2026-09-02' }, 'prix du fichier, daté par Fecha');
  assert.deepEqual(s, { ...s, cp: '02250', addr: 'AVENIDA CASTILLA LA MANCHA, 26', city: 'ABENGIBRE' });
  assert.equal(stats.withoutPrice, 3, '2 GNV de es-minetur + HAM (GNV) sur le site partagé');
  assert.equal(xlsStats.badProvince, 0);
});

test('XLS Géoportail : deux stations au même point (GNV + Repsol) → l’id va à la seule publiable', async () => {
  const { groups, xlsStats } = await convert();
  const repsol = byId(groups, 1816);
  assert.equal(repsol.brand, 'Repsol');
  assert.equal(repsol.addr, 'AVENIDA EUROPA, 26');
  assert.equal(xlsStats.ids.conflicts, 0);
  assert.equal(xlsStats.ids.ambiguous, 0);
});

test('XLS Géoportail : station absente de la référence → écartée et comptée, jamais d’id inventé', async () => {
  const { groups, stats, xlsStats } = await convert();
  assert.equal(stats.badId, 1);
  assert.equal(xlsStats.ids.unmatched, 1);
  assert.equal(xlsStats.ids.matched, 11);
  assert.equal(allStations(groups).length, 11);
  assert.ok(!allStations(groups).some((s) => s.addr === 'CARRETERA N-330 A KM. 401'));
});

test('XLS Géoportail : référence issue du CSV tiers (coordonnées à 5 décimales, sans code postal, adresses réécrites) → mêmes ids', async () => {
  const rounded = reference().map((s) => ({ ...s, lat: Math.round(s.lat * 1e5) / 1e5, lng: Math.round(s.lng * 1e5) / 1e5, cp: '', addr: s.addr.toLowerCase() }));
  const exact = await convert();
  const fromCsv = await convert(rounded);
  assert.deepEqual(allStations(fromCsv.groups).map((s) => s.id).sort(), allStations(exact.groups).map((s) => s.id).sort());
});

// ─── Rapprochement des identifiants ─────────────────────

const row = (lat, lng, extra = {}) => ({
  Latitud: String(lat).replace('.', ','), 'Longitud (WGS84)': String(lng).replace('.', ','), 'C.P.': '28001', 'Dirección': 'CALLE MAYOR, 1',
  'Rótulo': 'REPSOL', 'Tipo Venta': 'P', 'Precio Gasoleo A': '1,500', ...extra,
});
const ref = (ideess, lat, lng, extra = {}) => ({ id: ES_ID_OFFSET + ideess, lat, lng, cp: '28001', addr: 'CALLE MAYOR, 1', brand: 'Repsol', ...extra });

test('matchStationIds : rayon de 2 m, au-delà seulement par code postal + adresse (≤ 500 m)', () => {
  const near = 0.00001; // ≈ 1,1 m en latitude
  assert.deepEqual(matchStationIds([row(40.4, -3.7)], [ref(7, 40.4 + near, -3.7)]).ids, ['7']);
  // 100 m plus loin mais même adresse : coordonnées corrigées en amont.
  const moved = matchStationIds([row(40.4, -3.7)], [ref(7, 40.4009, -3.7)]);
  assert.deepEqual(moved.ids, ['7']);
  assert.equal(moved.stats.byAddress, 1);
  // 2 km : autre station, même si l'adresse coïncide.
  assert.deepEqual(matchStationIds([row(40.4, -3.7)], [ref(7, 40.418, -3.7)]).ids, ['']);
  // 10 m sans adresse commune : pas d'id.
  assert.deepEqual(matchStationIds([row(40.4, -3.7)], [ref(7, 40.40009, -3.7, { addr: 'OTRA' })]).ids, ['']);
});

test('matchStationIds : deux stations au même point départagées par adresse puis marque ; sinon ambiguë', () => {
  const refs = [ref(1, 40.4, -3.7, { brand: 'Repsol' }), ref(2, 40.4, -3.7, { brand: 'Cepsa' })];
  const rows = [row(40.4, -3.7, { 'Rótulo': 'CEPSA' }), row(40.4, -3.7, { 'Rótulo': 'REPSOL' })];
  assert.deepEqual(matchStationIds(rows, refs).ids, ['2', '1']);
  const same = matchStationIds([row(40.4, -3.7, { 'Rótulo': 'SHELL' })], refs);
  assert.deepEqual(same.ids, ['']);
  assert.equal(same.stats.ambiguous, 1);
});

test('matchStationIds : un id revendiqué par deux lignes indiscernables ne va à aucune (injectif)', () => {
  const r = matchStationIds([row(40.4, -3.7), row(40.4, -3.7)], [ref(1, 40.4, -3.7)]);
  assert.deepEqual(r.ids, ['', '']);
  assert.equal(r.stats.conflicts, 2);
  // Départage côté lignes : seule la ligne de même marque garde l'id.
  const t = matchStationIds([row(40.4, -3.7, { 'Rótulo': 'BP' }), row(40.4, -3.7)], [ref(1, 40.4, -3.7)]);
  assert.deepEqual(t.ids, ['', '1']);
});

test('matchStationIds : références invalides ou en double ignorées, lignes non publiables jamais rapprochées', () => {
  const refs = [ref(1, 40.4, -3.7), ref(1, 41, -3), { id: 5, lat: 40.4, lng: -3.7 }, { id: ES_ID_OFFSET + 9, lat: null, lng: -3.7 }];
  const r = matchStationIds([row(40.4, -3.7), row(40.4, -3.7, { 'Precio Gasoleo A': '' }), row(40.4, -3.7, { 'Tipo Venta': 'R' })], refs);
  assert.deepEqual(r.ids, ['1', '', '']);
  assert.equal(r.stats.reference, 1);
  assert.deepEqual(matchStationIds([row(40.4, -3.7)], undefined).ids, ['']);
});

test('provinceCode : nom officiel (accents, casse), repli sur le code postal, sinon inconnue', () => {
  assert.equal(provinceCode('CORUÑA (A)', '15680'), '15');
  assert.equal(provinceCode('castellón / castelló', ''), '12');
  assert.equal(provinceCode('PROVINCIA NUEVA', '46001'), '46');
  assert.equal(provinceCode('PROVINCIA NUEVA', '99001'), undefined);
  assert.equal(provinceCode('', ''), undefined);
});

test('matchStationIds : code postal ET adresse contraires → pas d’id, même au même point', () => {
  const other = matchStationIds([row(40.4, -3.7, { 'C.P.': '41001', 'Dirección': 'AVENIDA NUEVA, 9' })], [ref(7, 40.4, -3.7)]);
  assert.deepEqual(other.ids, ['']);
  assert.equal(other.stats.contradicted, 1);
  assert.equal(other.stats.byPosition, 0);
  // Un seul des deux change (rue renommée, code postal corrigé) : même station.
  assert.deepEqual(matchStationIds([row(40.4, -3.7, { 'Dirección': 'AVENIDA NUEVA, 9' })], [ref(7, 40.4, -3.7)]).ids, ['7']);
  assert.deepEqual(matchStationIds([row(40.4, -3.7, { 'C.P.': '41001' })], [ref(7, 40.4, -3.7)]).ids, ['7']);
  // Référence sans code postal (CSV tiers) : rien à contredire.
  assert.deepEqual(matchStationIds([row(40.4, -3.7, { 'Dirección': 'AVENIDA NUEVA, 9' })], [ref(7, 40.4, -3.7, { cp: '' })]).ids, ['7']);
  // Une voisine contraire n'empêche pas de reconnaître la bonne station du même point.
  const both = matchStationIds([row(40.4, -3.7)], [ref(7, 40.4, -3.7, { cp: '41001', addr: 'OTRA' }), ref(8, 40.4, -3.7, { addr: 'CALLE MAYOR, 1 BIS' })]);
  assert.deepEqual(both.ids, ['8']);
  assert.equal(both.stats.contradicted, 0);
});

test('checkIdCoverage : refus sous 99 % de stations publiées retrouvées par position ; référence vide refusée', () => {
  assert.equal(MIN_COVERAGE, 0.99);
  assert.doesNotThrow(() => checkIdCoverage({ reference: 100, byPosition: 99 }));
  assert.throws(() => checkIdCoverage({ reference: 100, byPosition: 98 }), /only 98 of the 100 published stations found \(98 %, min 99 %\)/);
  // L'adresse seule ne prouve rien.
  assert.throws(() => checkIdCoverage({ reference: 100, byPosition: 98, byAddress: 2, matched: 100 }), /98 of the 100/);
  assert.throws(() => checkIdCoverage({ reference: 0, byPosition: 0 }), /no published station to compare/);
});

// ─── Cas invalides ──────────────────────────────────────

test('XLS invalide : page HTML servie en 200, xlsx, vide, tronqué → refus explicite', async () => {
  await assert.rejects(parseGeoportalXls(Buffer.from('<html><body>Mantenimiento</body></html>')), /not a legacy \.xls file \(first bytes 3c68746d6c3e3c62/);
  await assert.rejects(parseGeoportalXls(Buffer.from('504b030414000600', 'hex')), /not a legacy \.xls file \(first bytes 504b0304/);
  await assert.rejects(parseGeoportalXls(Buffer.alloc(0)), /not a legacy \.xls file/);
  await assert.rejects(parseGeoportalXls(xls().subarray(0, 4096)), /unreadable \.xls|no header row|no sheet/);
});

test('XLS invalide : colonne absente ou en-tête introuvable → refus ; en-tête aux espaces/tabulations/accents variables accepté', async () => {
  const table = await realTable();
  const noDiesel = table.map((r, i) => (i === 3 ? r.map((h) => (h === 'Precio gasóleo A' ? 'Precio gasoil' : h)) : r));
  await assert.rejects(parseGeoportalXls(workbook(noDiesel)), /lacks columns: precio gasoleo a/);
  await assert.rejects(parseGeoportalXls(workbook([['Fecha:', '02/09/2026 05:00'], ['rien']])), /no header row/);
  const messy = table.map((r, i) => (i === 3 ? r.map((h) => `  ${String(h).toUpperCase().replace(' ', '\t ')}\t`) : r));
  const { rows } = await parseGeoportalXls(workbook(messy));
  assert.equal(rows[0]['Precio Gasoleo A'], '1,689');
});

test('XLS invalide : sans « Fecha: » → pas de date, la chaîne refuse la source', async () => {
  const table = await realTable();
  const undated = await parseGeoportalXls(workbook([['Autre:', 'x'], ...table.slice(1)]));
  assert.equal(undated.Fecha, undefined);
  assert.equal(undated.rows.length, 15);
});

test('XLS : cellules numériques (format futur) → code postal à 5 chiffres, coordonnées et prix lus', async () => {
  const table = await realTable();
  const numeric = table.map((r, i) => (i === 4 ? r.map((c, j) => (['Código postal', 'Latitud', 'Longitud', 'Precio gasóleo A'].includes(table[3][j]) ? Number(String(c).replace(',', '.')) : c)) : r));
  const { payload } = await geoportalXlsToMinetur(workbook(numeric), reference());
  const s = byId(buildSpainGroups(payload).groups, 4375);
  assert.equal(s.cp, '02250');
  assert.equal(s.lat, 39.211417);
  assert.equal(s.fuels.Gazole.p, 1.689);
});

// ─── Chaîne de sources ──────────────────────────────────

const ENERGIA = 'energia.serviciosmin.gob.es';
const LEGACY = 'sedeaplicaciones.minetur.gob.es';
const GEOPORTAL = 'geoportalgasolineras.es';
const TIERS = 'preciosgasolina.es';
const XLS_NOW = new Date('2026-09-02T05:00:00Z'); // Fecha 02/09/2026 05:00 Madrid = 03:00 UTC → 2 h

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const host = new URL(url).host;
    calls.push(host);
    if (!routes[host]) throw new TypeError('fetch failed');
    return routes[host](url, init);
  };
  return { impl, calls };
}
const xlsResponse = () => new Response(xls(), { status: 200, headers: { 'content-type': 'application/vnd.ms-excel' } });

function chain(routes, { env = {}, now = XLS_NOW, loadReference = async () => ({ stations: reference(), origin: 'live' }), log = quiet } = {}) {
  const f = fakeFetch(routes);
  const run = fetchSpain({ sources: spainSources(env), fetchImpl: f.impl, sleep: async () => {}, log, now, minStations: 3, loadReference });
  return { run, calls: f.calls };
}

test('chaîne ES : ordre energia → sedeaplicaciones → XLS Géoportail → provinces → CSV tiers', () => {
  assert.deepEqual(spainSources({}).map((s) => s.id), [ENERGIA, LEGACY, GEOPORTAL, `${ENERGIA} (FiltroProvincia)`, TIERS]);
  assert.deepEqual(spainSources({}).map((s) => s.official), [true, true, true, true, false]);
  const budget = spainSources({}).reduce((n, s) => n + s.budgetMs, 0);
  assert.ok(budget < ES_DEADLINE_MS, `somme des budgets ${budget / 60_000} min < échéance ES de ${ES_DEADLINE_MS / 60_000} min`);
});

test('chaîne ES : API officielle en panne → XLS officiel publié, feed officiel, daté par Fecha, CSV jamais appelé', async () => {
  const { run, calls } = chain({ [LEGACY]: () => new Response('x', { status: 503 }), [GEOPORTAL]: xlsResponse, [TIERS]: () => new Response('csv') }, { env: { FUEL_ES_THIRD_PARTY: '1' } });
  const r = await run;
  assert.deepEqual(r.feed, { id: GEOPORTAL, official: true });
  assert.equal(r.snapshotAt, '2026-09-02T03:00:00.000Z');
  assert.equal(r.stats.xls.reference, 'live');
  assert.equal(r.stats.xls.ids.matched, 11);
  assert.ok(byId(r.groups, 11087));
  assert.ok(!calls.includes(TIERS));
  // Jusqu'à meta.json : le statut publié porte ce feed et cette date.
  const meta = buildMeta({ statuses: { ES: { status: 'ok', lastUpdate: r.snapshotAt, stations: 11, feed: r.feed } }, previousMeta: null, now: XLS_NOW });
  assert.deepEqual(meta.countries.ES.feed, { id: 'geoportalgasolineras.es', official: true });
  assert.equal(meta.countries.ES.lastUpdate, '2026-09-02T03:00:00.000Z');
});

test('chaîne ES : XLS refusé (trop de stations publiées perdues, référence absente, périmé, HTML) → source suivante, raison listée', async () => {
  const routes = { [GEOPORTAL]: xlsResponse };
  const gone = { ...reference()[0], id: ES_ID_OFFSET + 99_999, lat: 41.9, addr: 'CALLE CERRADA, 1' };
  const lowCoverage = await chain(routes, { loadReference: async () => ({ stations: [...reference(), gone], origin: 'live' }) }).run.catch((e) => e);
  assert.match(lowCoverage.message, /geoportalgasolineras\.es: only 11 of the 12 published stations found \(91\.6 %, min 99 %\)/);

  const noRef = await chain(routes, { loadReference: async () => { throw new Error('no station-id reference (live site: HTTP 404)'); } }).run.catch((e) => e);
  assert.match(noRef.message, /geoportalgasolineras\.es: no station-id reference \(live site: HTTP 404\)/);

  const stale = await chain(routes, { now: new Date('2026-09-02T10:00:00Z') }).run.catch((e) => e);
  assert.match(stale.message, /geoportalgasolineras\.es: snapshot 02\/09\/2026 05:00 is 7 h old \(max 6 h\)/);

  const html = await chain({ [GEOPORTAL]: () => new Response('<html>503</html>') }).run.catch((e) => e);
  assert.match(html.message, /geoportalgasolineras\.es: not a legacy \.xls file/);

  // Refusé → le CSV tiers, s'il est activé, prend le relais (son propre contrôle de fraîcheur s'applique).
  const next = chain({ [GEOPORTAL]: () => new Response('<html>503</html>') }, { env: { FUEL_ES_THIRD_PARTY: '1' } });
  await next.run.catch(() => {});
  assert.ok(next.calls.includes(TIERS));
});

test('chaîne ES : XLS téléchargé mais en échec → la référence n’est pas chargée pour rien', async () => {
  let loaded = 0;
  const err = await chain({ [GEOPORTAL]: () => new Response('<html>503</html>') }, { loadReference: async () => { loaded++; return { stations: [], origin: 'live' }; } }).run.catch((e) => e);
  assert.match(err.message, /not a legacy/);
  assert.equal(loaded, 0);
});

// ─── Référence d'identifiants ───────────────────────────

test('loadSpainReference : site en ligne, sinon fichiers ES du checkout (avertissement), sinon refus', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'es-ref-'));
  try {
    const cfg = { liveBaseUrl: 'https://live.test/data/', deptDir: join(dir, 'departments') };
    const live = fakeFetch({
      'live.test': (url) => new Response(JSON.stringify(url.endsWith('dept-bbox.json') ? { 'ES-02': [0, 0, 0, 0], 'PT-faro': [0, 0, 0, 0], '75': [0, 0, 0, 0] } : reference())),
    });
    const fromLive = await loadSpainReference(cfg, { fetchImpl: live.impl, log: quiet, sleep: async () => {} });
    assert.equal(fromLive.origin, 'live');
    assert.equal(fromLive.stations.length, 11);

    const down = fakeFetch({});
    await assert.rejects(loadSpainReference(cfg, { fetchImpl: down.impl, log: quiet, sleep: async () => {} }), /no station-id reference \(live site: fetch failed; no ES file in the checkout\)/);

    mkdirSync(cfg.deptDir);
    writeFileSync(join(cfg.deptDir, 'ES-02.json'), JSON.stringify(reference().slice(0, 4)));
    writeFileSync(join(cfg.deptDir, 'PT-faro.json'), JSON.stringify([{ id: 1 }]));
    const warnings = [];
    const fromCheckout = await loadSpainReference(cfg, { fetchImpl: down.impl, log: { ...quiet, warn: (m) => warnings.push(m) }, sleep: async () => {} });
    assert.equal(fromCheckout.origin, 'checkout');
    assert.equal(fromCheckout.stations.length, 4);
    assert.ok(warnings.some((w) => /station ids taken from the checkout files/.test(w)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ─── Téléchargement binaire ─────────────────────────────

test('fetchBuffer : octets intacts (pas de décodage texte), taille plafonnée', async () => {
  const bytes = xls();
  const ok = await fetchBuffer('https://x.test/f.xls', { fetchImpl: async () => new Response(bytes), attempts: 1 });
  assert.ok(ok.equals(bytes));
  await assert.rejects(
    fetchBuffer('https://x.test/f.xls', { fetchImpl: async () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } }), attempts: 1, maxBytes: 1000 }),
    /above the 1000-byte limit/,
  );
  await assert.rejects(fetchBuffer('https://x.test/f.xls', { fetchImpl: async () => new Response(bytes), attempts: 1, maxBytes: 1000 }), /above the 1000-byte limit/);
});
