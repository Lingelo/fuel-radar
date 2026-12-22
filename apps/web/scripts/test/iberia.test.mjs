import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ES_ID_OFFSET,
  ES_URL,
  PT_FUELS,
  PT_ID_OFFSET,
  buildPortugalGroups,
  buildSpainGroups,
  isSpanishMotorway,
  normalizeBrand,
  parseCsv,
  parsePrice,
  spainSnapshotTime,
  thirdPartyCsvToMinetur,
} from '../lib/iberia.mjs';
import { fetchSpain, spainSources } from '../lib/spain-sources.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const allStations = (groups) => Object.values(groups).flat();
const byId = (groups, id) => allStations(groups).find((s) => s.id === id);

// ─── Spain ──────────────────────────────────────────────

test('ES : numéro de parcelle « PARCELA A-1 » n’est pas une autoroute (flux réel)', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  const parcel = byId(groups, ES_ID_OFFSET + 12647);
  assert.equal(parcel.addr, 'POLIGONO INDUSTRIAL LEIZOTZ, PARCELA A-1, N');
  assert.equal(parcel.hw, undefined);
});

test('ES : vraies autoroutes détectées, routes régionales et « JUNTO A » exclues', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  assert.equal(byId(groups, ES_ID_OFFSET + 5312).hw, true, 'CARRETERA A-30 KM. 328,2');
  assert.equal(byId(groups, ES_ID_OFFSET + 11087).hw, true, 'AUTOVIA A-31 KM. 69');
  assert.equal(byId(groups, ES_ID_OFFSET + 3470).hw, undefined, 'CARRETERA A-214 (régionale)');
  assert.equal(byId(groups, ES_ID_OFFSET + 8010).hw, undefined, 'JUNTO AL HOSTAL ... (A-1 KM 60)');
  // Adresse réelle d'une station GNV seulement (donc non publiée) : testée directement.
  assert.equal(isSpanishMotorway('CALLE A-1 KM 342. POL. IND. SUBILLABIDE (SUVILLAVIDE BIDEA), 2'), false);
});

test('isSpanishMotorway : cas limites d’adresses', () => {
  assert.equal(isSpanishMotorway('PARC.A1 POLIGONO'), false);
  assert.equal(isSpanishMotorway('CRTA.A-68 km 231,170'), true);
  assert.equal(isSpanishMotorway('AUTOPISTA AP-7 KM 150'), true);
  assert.equal(isSpanishMotorway('CARRETERA A-8079 KM 3'), false);
  assert.equal(isSpanishMotorway(''), false);
  assert.equal(isSpanishMotorway(undefined), false);
});

test('ES : prix manquants ignorés, station sans carburant suivi exclue, vente restreinte exclue', () => {
  const { groups, stats } = buildSpainGroups(fixture('es-minetur.json'));
  const noDiesel = byId(groups, ES_ID_OFFSET + 13064);
  assert.ok(noDiesel, 'station sans Gasoleo A mais avec essence');
  assert.equal(noDiesel.fuels.Gazole, undefined);
  assert.equal(byId(groups, ES_ID_OFFSET + 14612), undefined, 'GNV seulement');
  assert.equal(byId(groups, ES_ID_OFFSET + 13427), undefined, 'GNV seulement');
  assert.equal(byId(groups, ES_ID_OFFSET + 990001), undefined, 'Tipo Venta R');
  assert.equal(byId(groups, ES_ID_OFFSET + 990002), undefined, 'latitude nulle');
  assert.equal(stats.restricted, 1);
  assert.equal(stats.badCoordinates, 1);
  assert.equal(stats.withoutPrice, 2);
});

test('ES : groupes par province, date du snapshot, marque normalisée, 24 h', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  const s = byId(groups, ES_ID_OFFSET + 4375);
  assert.ok(groups['ES-02'].includes(s));
  assert.deepEqual(s.fuels.Gazole, { p: 1.649, d: '2026-11-30' });
  assert.equal(s.brand, undefined, '« Nº 10.935 » n’est pas une marque');
  assert.equal(byId(groups, ES_ID_OFFSET + 13933).h24, true);
  assert.ok(byId(groups, ES_ID_OFFSET + 7764), 'Canaries dans la fenêtre');
  assert.ok(groups['ES-35']);
});

test('ES : charge utile sans ListaEESSPrecio = erreur explicite', () => {
  assert.throws(() => buildSpainGroups({ ListaEESSPrecio: [] }), /ListaEESSPrecio/);
  assert.throws(() => buildSpainGroups(null), /ListaEESSPrecio/);
});

// ─── Portugal ───────────────────────────────────────────

function ptInput() {
  const f = fixture('pt-dgeg.json');
  return PT_FUELS.map(({ id, fuel }) => ({ fuel, payload: f[String(id)] }));
}

test('PT : « Auto-estrada » = autoroute, « Ligação à A8 » non', () => {
  const { groups } = buildPortugalGroups(ptInput());
  assert.equal(byId(groups, PT_ID_OFFSET + 78060).hw, true);
  assert.equal(byId(groups, PT_ID_OFFSET + 66054).hw, undefined);
});

test('PT : fusion des carburants par station, districts slugifiés, prix vide écarté', () => {
  const { groups, stats } = buildPortugalGroups(ptInput());
  const s = byId(groups, PT_ID_OFFSET + 78060);
  assert.ok(s.fuels.Gazole && s.fuels.SP95, 'Gazole (2101) et SP95 (3201) fusionnés');
  assert.equal(s.fuels.Gazole.p, 2.014);
  assert.ok(groups['PT-setubal'].includes(s));
  assert.ok(groups['PT-santarem']);
  assert.equal('district' in s, false);
  assert.equal(byId(groups, PT_ID_OFFSET + 990001), undefined);
  assert.equal(stats.rejectedPrices, 1);
});

test('PT : un carburant sans résultat = pays en échec (pas de JSON tronqué)', () => {
  const input = ptInput();
  input[1] = { fuel: 'SP95', payload: { status: false, mensagem: 'erro' } };
  assert.throws(() => buildPortugalGroups(input), /SP95/);
});

test('parsePrice et normalizeBrand', () => {
  assert.equal(parsePrice('1,659 €'), 1.659);
  assert.equal(parsePrice(''), undefined);
  assert.equal(parsePrice('0,000'), undefined);
  assert.equal(parsePrice('17,89'), undefined);
  assert.equal(normalizeBrand('REPSOL'), 'Repsol');
  assert.equal(normalizeBrand('Genérico'), undefined);
  assert.equal(normalizeBrand('ESTACION LOS PINOS'), 'Estacion Los Pinos');
});

// ─── Espagne : source tierce (CSV) ──────────────────────

const csvText = () => readFileSync(new URL('./fixtures/es-preciosgasolina.csv', import.meta.url), 'utf8');

test('parseCsv : guillemets, virgules et guillemets doublés, CRLF, ligne finale', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,,3\n'), [['a', 'b, c', 'd "e"'], ['1', '', '3']]);
  assert.deepEqual(parseCsv('x,"multi\nligne"'), [['x', 'multi\nligne']]);
  assert.throws(() => parseCsv('a,"tronqué'), /quoted field/);
});

test('ES tiers : mêmes identifiants, autoroutes et filtres que le flux officiel (CSV réel)', () => {
  const payload = thirdPartyCsvToMinetur(csvText());
  assert.equal(payload.Fecha, '09/12/2026 08:10:00', '07:10 UTC réécrit en heure de Madrid, comme le Fecha officiel');
  assert.equal(new Date(spainSnapshotTime(payload)).toISOString(), '2026-12-09T07:10:00.000Z');
  const { groups, stats } = buildSpainGroups(payload);
  // Les ids sont les IDEESS du ministère : favoris et liens profonds restent valides.
  assert.equal(byId(groups, ES_ID_OFFSET + 5312).hw, true, 'Carretera A-30 km. 328,2');
  assert.equal(byId(groups, ES_ID_OFFSET + 11087).hw, true, 'Autovia A-31 km. 69');
  assert.equal(byId(groups, ES_ID_OFFSET + 12647).hw, undefined, 'Parcela A-1');
  assert.equal(byId(groups, ES_ID_OFFSET + 3470).hw, undefined, 'A-214 régionale');
  assert.equal(byId(groups, ES_ID_OFFSET + 8010).hw, undefined, 'Junto al Hostal');
  assert.equal(byId(groups, ES_ID_OFFSET + 13427), undefined, 'GNC seulement');
  assert.equal(byId(groups, ES_ID_OFFSET + 13064).fuels.Gazole, undefined);
  assert.equal(byId(groups, ES_ID_OFFSET + 13933).h24, true);
  assert.ok(groups['ES-35'].some((s) => s.id === ES_ID_OFFSET + 7764), 'Canaries');
  const repsol = byId(groups, ES_ID_OFFSET + 11087);
  assert.equal(repsol.brand, 'Repsol');
  assert.deepEqual(repsol.fuels.GPLc, { p: 1.175, d: '2026-12-09' });
  assert.equal(byId(groups, ES_ID_OFFSET + 4375).brand, undefined, 'marca vide → pas de marque (rotulo = nom de station)');
  assert.equal(stats.withoutPrice, 1);
});

test('ES tiers : colonne manquante ou date absente = refus explicite', () => {
  const text = csvText();
  assert.throws(() => thirdPartyCsvToMinetur(text.replace('gasoleo_a_eur_l', 'diesel')), /gasoleo_a_eur_l/);
  assert.throws(() => thirdPartyCsvToMinetur('<html>maintenance</html>'), /lacks columns/);
  const undated = thirdPartyCsvToMinetur(text.replace(/ · Actualizado: \S+/, ''));
  assert.equal(undated.Fecha, undefined);
  assert.ok(Number.isNaN(spainSnapshotTime(undated)));
});

test('ES tiers : BOM accepté ; ligne décalée (virgule non échappée) écartée, > 1 % = refus', () => {
  const text = csvText();
  assert.equal(thirdPartyCsvToMinetur(`\uFEFF${text}`).ListaEESSPrecio.length, 10);
  // Virgule non échappée dans l'adresse : toutes les colonnes suivantes glissent d'un cran.
  const shifted = text.replace('"Calle Alto de Armentia, 10"', 'Calle Alto de Armentia, 10');
  assert.throws(() => thirdPartyCsvToMinetur(shifted), /1 of 10 rows have the wrong number of fields/);
  const lines = text.trimEnd().split('\n');
  const many = [...lines, ...Array.from({ length: 200 }, () => lines.at(-1))].join('\n');
  const ok = thirdPartyCsvToMinetur(many.replace('"Calle Alto de Armentia, 10"', 'Calle Alto de Armentia, 10'));
  assert.equal(ok.ListaEESSPrecio.length, 209, 'une ligne sur 210 écartée, le reste gardé');
  assert.ok(!ok.ListaEESSPrecio.some((r) => r.IDEESS === '13064'));
});

test('spainSnapshotTime : heure de Madrid (hiver/été) → UTC, date seule, valeur illisible ou suivie de texte', () => {
  assert.equal(spainSnapshotTime({ Fecha: '30/11/2026 1:14:59' }), Date.UTC(2026, 10, 30, 0, 14, 59), 'CET = UTC+1');
  assert.equal(spainSnapshotTime({ Fecha: '15/07/2026 14:43:33' }), Date.UTC(2026, 6, 15, 12, 43, 33), 'CEST = UTC+2');
  assert.equal(spainSnapshotTime({ Fecha: '30/11/2026' }), Date.UTC(2026, 10, 29, 23));
  assert.ok(Number.isNaN(spainSnapshotTime({ Fecha: 'hier' })));
  assert.ok(Number.isNaN(spainSnapshotTime({ Fecha: '30/11/2026 1:14:59\n::error::x' })));
  assert.ok(Number.isNaN(spainSnapshotTime(null)));
});

// ─── Espagne : chaîne de sources ────────────────────────

const ES_NOW = new Date('2026-11-30T03:00:00Z'); // Fecha du fixture : 30/11/2026 1:14:59
const mineturText = () => readFileSync(new URL('./fixtures/es-minetur.json', import.meta.url), 'utf8');
const quiet = { log() {}, warn() {}, error() {} };

/** fetch simulé : hôte → (url, init) => Response ; hôte absent = erreur réseau. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const host = new URL(url).host;
    calls.push(host);
    const route = routes[host];
    if (!route) throw new TypeError('fetch failed');
    return route(url, init);
  };
  return { impl, calls };
}
const body = (text) => () => new Response(typeof text === 'string' ? text : JSON.stringify(text), { status: 200 });
const httpStatus = (code) => () => new Response('Service Unavailable', { status: code });

const ENERGIA = 'energia.serviciosmin.gob.es';
const LEGACY = 'sedeaplicaciones.minetur.gob.es';
const TIERS = 'preciosgasolina.es';

function chain(routes, { env = {}, sources, signal, now = ES_NOW, minStations = 3, log = quiet, previousLastUpdate } = {}) {
  const f = fakeFetch(routes);
  const run = fetchSpain({ sources: sources ?? spainSources(env), fetchImpl: f.impl, sleep: async () => {}, log, now, minStations, signal, previousLastUpdate });
  return { run, calls: f.calls };
}

test('chaîne ES : la source actuelle répond → utilisée, aucune autre appelée', async () => {
  const { run, calls } = chain({ [ENERGIA]: body(mineturText()), [LEGACY]: httpStatus(503) });
  const r = await run;
  assert.deepEqual(r.feed, { id: ENERGIA, official: true });
  assert.ok(byId(r.groups, ES_ID_OFFSET + 12647));
  assert.deepEqual([...new Set(calls)], [ENERGIA]);
});

test('chaîne ES : réseau en échec sur la source actuelle → bascule sur le miroir officiel', async () => {
  const { run, calls } = chain({ [LEGACY]: body(mineturText()) });
  const r = await run;
  assert.deepEqual(r.feed, { id: LEGACY, official: true });
  assert.equal(calls.filter((h) => h === ENERGIA).length, 2, 'source actuelle tentée 2 fois');
});

test('chaîne ES : HTTP 503, HTML de maintenance, liste vide → source suivante', async () => {
  const bads = [httpStatus(503), body('<html>Mantenimiento</html>'), body({ Fecha: '30/11/2026 1:00:00', ListaEESSPrecio: [] })];
  for (const bad of bads) {
    const r = await chain({ [ENERGIA]: bad, [LEGACY]: body(mineturText()) }).run;
    assert.equal(r.feed.id, LEGACY);
  }
});

test('chaîne ES : instantané périmé (miroir figé) ou sans date → refusé, jamais publié comme frais', async () => {
  const frozen = mineturText().replace('"30/11/2026 1:14:59"', '"01/11/2026 1:14:59"');
  const undated = mineturText().replace('"Fecha": "30/11/2026 1:14:59",', '');
  assert.notEqual(frozen, mineturText());
  assert.notEqual(undated, mineturText());
  for (const bad of [frozen, undated]) {
    const r = await chain({ [ENERGIA]: body(bad), [LEGACY]: body(mineturText()) }).run;
    assert.equal(r.feed.id, LEGACY);
  }
  await assert.rejects(chain({ [ENERGIA]: body(frozen), [LEGACY]: body(frozen) }).run, /h old/);
});

test('chaîne ES : seuil de fraîcheur par source — API officielle 6 h, CSV tiers quotidien 36 h', async () => {
  // Fecha 30/11/2026 1:14:59 heure de Madrid = 00:14:59 UTC.
  const eightHoursLater = new Date('2026-11-30T08:15:00Z');
  const err = await chain({ [ENERGIA]: body(mineturText()), [LEGACY]: body(mineturText()) }, { now: eightHoursLater }).run.catch((e) => e);
  assert.match(err.message, new RegExp(`${ENERGIA}: snapshot 30/11/2026 1:14:59 is 8 h old \\(max 6 h\\)`));
  const ok = await chain({ [ENERGIA]: body(mineturText()) }).run;
  assert.equal(ok.snapshotAt, '2026-11-30T00:14:59.000Z', 'datée par son Fecha, pas par l’heure du run');

  const csvRoutes = { [LEGACY]: httpStatus(503), [TIERS]: () => new Response(csvText()) };
  const env = { FUEL_ES_THIRD_PARTY: '1' };
  const r = await chain(csvRoutes, { env, now: new Date('2026-12-10T03:10:00Z') }).run; // 20 h
  assert.equal(r.feed.id, TIERS);
  const tooOld = await chain(csvRoutes, { env, now: new Date('2026-12-10T20:00:00Z') }).run.catch((e) => e); // 37 h
  assert.match(tooOld.message, new RegExp(`${TIERS}: snapshot .* is 37 h old \\(max 36 h\\)`));
});

test('chaîne ES : Fecha dans le futur (> 15 min) refusé', async () => {
  const future = mineturText().replace('"30/11/2026 1:14:59"', '"30/11/2026 5:00:00"'); // 04:00 UTC, run à 03:00
  const r = await chain({ [ENERGIA]: body(future), [LEGACY]: body(mineturText()) }).run;
  assert.equal(r.feed.id, LEGACY);
});

test('chaîne ES : le tiers ne remplace jamais des données publiées plus récentes ; l’officiel n’est pas concerné', async () => {
  const csvRoutes = { [LEGACY]: httpStatus(503), [TIERS]: () => new Response(csvText()) };
  const env = { FUEL_ES_THIRD_PARTY: '1' };
  const now = new Date('2026-12-09T20:00:00Z');
  // Publié depuis l'officiel à 10:00, CSV daté de 07:10 : refusé, ES reste « stale » avec les prix de 10:00.
  const err = await chain(csvRoutes, { env, now, previousLastUpdate: '2026-12-09T10:00:00Z' }).run.catch((e) => e);
  assert.match(err.message, new RegExp(`${TIERS}: snapshot 09/12/2026 08:10:00 is older than the published data`));
  // Publié le 01/12 (panne en cours) : le CSV du jour passe.
  assert.equal((await chain(csvRoutes, { env, now, previousLastUpdate: '2026-12-01T23:17:58Z' }).run).feed.id, TIERS);
  // Une source officielle n'est bornée que par son âge maximal.
  const official = await chain({ [ENERGIA]: body(mineturText()) }, { previousLastUpdate: '2026-11-30T02:00:00Z' }).run;
  assert.equal(official.feed.id, ENERGIA);
});

test('chaîne ES : flux sous le plancher national → source suivante, raison par source', async () => {
  const err = await chain({ [ENERGIA]: body(mineturText()), [LEGACY]: body(mineturText()) }, { minStations: 5000 }).run.catch((e) => e);
  assert.match(err.message, new RegExp(`${ENERGIA}: \\d+ stations, below the floor of 5000`));
  assert.match(err.message, new RegExp(`${LEGACY}: \\d+ stations, below the floor of 5000`));
});

test('chaîne ES : tout en échec, tiers désactivé par défaut → erreur lisible, tiers jamais appelé', async () => {
  const { run, calls } = chain({ [LEGACY]: httpStatus(503), [TIERS]: () => new Response(csvText()) });
  const err = await run.catch((e) => e);
  assert.match(err.message, /^no usable Spanish source — /);
  assert.match(err.message, new RegExp(`${ENERGIA}: fetch failed`));
  assert.match(err.message, new RegExp(`${LEGACY}: HTTP 503`));
  assert.match(err.message, new RegExp(`${TIERS}: disabled \\(set FUEL_ES_THIRD_PARTY=1`));
  assert.ok(!calls.includes(TIERS));
});

test('chaîne ES : tiers activé explicitement → dernier recours, marqué non officiel et signalé', async () => {
  const warnings = [];
  const log = { ...quiet, warn: (m) => warnings.push(m), error: (m) => warnings.push(m) };
  const r = await chain(
    { [LEGACY]: httpStatus(503), [TIERS]: () => new Response(csvText()) },
    { env: { FUEL_ES_THIRD_PARTY: '1' }, now: new Date('2026-12-09T20:00:00Z'), log },
  ).run;
  assert.deepEqual(r.feed, { id: TIERS, official: false });
  assert.equal(r.snapshotAt, '2026-12-09T07:10:00.000Z', 'daté par « Actualizado: », pas par l’heure du run');
  assert.ok(warnings.some((w) => /NON-OFFICIAL/.test(w) && w.includes(`${LEGACY}: HTTP 503`)), warnings.join('\n'));
  assert.deepEqual(spainSources({ FUEL_ES_THIRD_PARTY: 'yes' }).map((s) => Boolean(s.disabled)), [false, false, false, false, true], 'seuls 1/true activent');
  assert.deepEqual(spainSources({ FUEL_ES_THIRD_PARTY: 'TRUE' }).map((s) => Boolean(s.disabled)), [false, false, false, false, false]);
});

test('chaîne ES : une source qui ne répond jamais est coupée par son budget, la suivante est essayée', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const sources = spainSources({}).map((s) => (s.id === ENERGIA ? { ...s, budgetMs: 30 } : s));
  const warnings = [];
  const log = { ...quiet, warn: (m) => warnings.push(m) };
  const t0 = Date.now();
  const r = await chain({ [ENERGIA]: hang, [LEGACY]: body(mineturText()) }, { sources, log }).run;
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.feed.id, LEGACY);
  assert.ok(warnings.some((w) => w.includes(`${ENERGIA} not used: time budget of 0 s exceeded`)), warnings.join('\n'));
});

test('chaîne ES : échéance du pays atteinte avant → plus aucune source essayée', async () => {
  const { run, calls } = chain({ [ENERGIA]: body(mineturText()) }, { signal: AbortSignal.abort(new Error('deadline')) });
  const err = await run.catch((e) => e);
  assert.equal(calls.length, 0);
  assert.match(err.message, /energia\.serviciosmin\.gob\.es: not tried \(country deadline reached\)/);
});

test('chaîne ES : échéance du pays atteinte pendant une requête → coupe la requête, pas étiquetée « budget », suite non essayée', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const deadline = AbortSignal.timeout(40); // budgets réels (minutes) : seule l'échéance du pays peut couper
  const t0 = Date.now();
  const { run, calls } = chain({ [ENERGIA]: hang, [LEGACY]: body(mineturText()) }, { signal: deadline });
  const err = await run.catch((e) => e);
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(!calls.includes(LEGACY));
  assert.doesNotMatch(err.message, /time budget/);
  assert.match(err.message, new RegExp(`${LEGACY}: not tried \\(country deadline reached\\)`));
});

// ─── 4ᵉ source officielle : l'API par province (D5, S4, S5) ──

const PROVINCES_ID = 'energia.serviciosmin.gob.es (FiltroProvincia)';
const XLS_HOST = 'geoportalgasolineras.es';
const esc = (s) => s.replace(/[.()]/g, '\\$&');

/** Réponse FiltroProvincia synthétique : 1 station propre à la province (IDEESS 9000+code). */
function provincePayload(code, { fecha = '30/11/2026 1:14:59', extraRows = [] } = {}) {
  const row = { ...fixture('es-minetur.json').ListaEESSPrecio[0], IDEESS: String(9000 + Number(code)), IDProvincia: code };
  return { Fecha: fecha, ListaEESSPrecio: [row, ...extraRows], ResultadoConsulta: 'OK' };
}

/** Hôte energia : flux complet en 503, FiltroProvincia/NN servi par `perProvince(code, init)`. */
function energiaRoute(perProvince) {
  return (url, init) => {
    const m = /\/EstacionesTerrestres\/FiltroProvincia\/(\d{2})$/.exec(url);
    return m ? perProvince(m[1], init) : new Response('Service Unavailable', { status: 503 });
  };
}
const json = (value) => new Response(JSON.stringify(value), { status: 200 });
// 22/12 : energia (flux complet) KO, sedeaplicaciones 503, XLS 503.
const downExceptProvinces = (perProvince) => ({ [ENERGIA]: energiaRoute(perProvince), [LEGACY]: httpStatus(503), [XLS_HOST]: httpStatus(503) });

test('ES_PROVINCE_CODES : les 52 codes INE 01 à 52, tirés de geoportal-xls.mjs', async () => {
  const { ES_PROVINCE_CODES } = await import('../lib/geoportal-xls.mjs');
  assert.equal(ES_PROVINCE_CODES.length, 52);
  assert.deepEqual([...ES_PROVINCE_CODES], Array.from({ length: 52 }, (_, i) => String(i + 1).padStart(2, '0')));
});

test('chaîne ES : ordre energia → sedeaplicaciones → XLS → provinces → tiers ; budgets sous l’échéance ES', async () => {
  const { ES_DEADLINE_MS } = await import('../lib/spain-sources.mjs');
  const sources = spainSources({});
  assert.deepEqual(sources.map((s) => s.id), [ENERGIA, LEGACY, XLS_HOST, PROVINCES_ID, TIERS]);
  assert.deepEqual(sources.map((s) => s.official), [true, true, true, true, false]);
  const provinces = sources[3];
  assert.equal(provinces.format, 'minetur-provinces');
  assert.equal(provinces.url, `${ES_URL}FiltroProvincia/`);
  assert.equal(provinces.maxAgeMs, 6 * 3600_000);
  assert.equal(provinces.budgetMs, 3 * 60_000);
  assert.deepEqual(provinces.http, { timeoutMs: 30_000, attempts: 2, baseDelayMs: 5_000 });
  assert.equal(ES_DEADLINE_MS, 17 * 60_000);
  const budget = sources.reduce((n, s) => n + s.budgetMs, 0);
  assert.equal(budget, 16 * 60_000);
  assert.ok(budget < ES_DEADLINE_MS);
});

test('source par province : 52/52 → acceptée, officielle, Fecha la plus ancienne, doublons IDEESS retirés', async () => {
  const dup = { ...fixture('es-minetur.json').ListaEESSPrecio[0], IDEESS: '9001', IDProvincia: '01' };
  const requested = [];
  const { run, calls } = chain(downExceptProvinces((code) => {
    requested.push(code);
    if (code === '07') return json(provincePayload(code, { fecha: '30/11/2026 0:45:00' }));
    if (code === '02') return json(provincePayload(code, { extraRows: [dup] }));
    return json(provincePayload(code));
  }));
  const r = await run;
  assert.deepEqual(r.feed, { id: PROVINCES_ID, official: true });
  assert.equal(r.snapshotAt, '2026-11-29T23:45:00.000Z', 'la province la plus en retard date le tout');
  assert.equal(requested.length, 52);
  const all = Object.values(r.groups).flat();
  assert.equal(all.length, 52, 'IDEESS 9001 en double (ES-01 et ES-02) compté une fois');
  assert.equal(new Set(all.map((s) => s.id)).size, 52);
  assert.equal(Object.keys(r.groups).length, 52);
  assert.ok(!calls.includes(TIERS));
});

test('source par province : 51/52, liste vide, réponse illisible ou sans Fecha → refusée, la raison nomme la province', async () => {
  const cases = [
    ['37', () => httpStatus(503)(), /province 37: HTTP 503/],
    ['12', (code) => json({ ...provincePayload(code), ListaEESSPrecio: [] }), /province 12: empty or missing ListaEESSPrecio/],
    ['05', () => new Response('<html>Mantenimiento</html>', { status: 200 }), /province 05: /],
    ['44', (code) => json({ ListaEESSPrecio: provincePayload(code).ListaEESSPrecio }), /province 44: no snapshot date \(Fecha\)/],
  ];
  for (const [bad, respond, reason] of cases) {
    const err = await chain(downExceptProvinces((code) => (code === bad ? respond(code) : json(provincePayload(code))))).run.catch((e) => e);
    assert.match(err.message, /^no usable Spanish source — /);
    assert.match(err.message, new RegExp(`${esc(PROVINCES_ID)}: ${reason.source}`), err.message);
  }
});

test('source par province : au premier refus, les requêtes en vol sont coupées et aucune autre province n’est demandée', async () => {
  const requested = [];
  // 02–06 ne répondent qu'à l'abandon : seule la coupure de la source peut les terminer.
  const hangUntilAbort = (init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const t0 = Date.now();
  const err = await chain(downExceptProvinces((code, init) => {
    requested.push(code);
    return code === '01' ? httpStatus(503)() : hangUntilAbort(init);
  })).run.catch((e) => e);
  assert.ok(Date.now() - t0 < 2000);
  assert.match(err.message, /\(FiltroProvincia\): province 01: HTTP 503/);
  assert.deepEqual(requested.sort(), ['01', '01', '02', '03', '04', '05', '06'], '6 en vol + la reprise de 01, rien après');
});

test('source par province : budget dépassé → raison « time budget », la source suivante est essayée', async () => {
  const hang = (code, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const sources = spainSources({ FUEL_ES_THIRD_PARTY: '1' }).map((s) => (s.id === PROVINCES_ID ? { ...s, budgetMs: 30 } : s));
  const warnings = [];
  const log = { ...quiet, warn: (m) => warnings.push(m) };
  const t0 = Date.now();
  const r = await chain({ ...downExceptProvinces(hang), [TIERS]: () => new Response(csvText()) }, { sources, log, now: new Date('2026-12-09T20:00:00Z') }).run;
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.feed.id, TIERS);
  assert.ok(warnings.some((w) => w.includes(`${PROVINCES_ID} not used: time budget of 0 s exceeded`)), warnings.join('\n'));
});
