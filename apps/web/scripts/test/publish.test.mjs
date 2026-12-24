import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipelineConfig } from '../lib/config.mjs';
import { validateCountry } from '../lib/validate.mjs';
import { annotate, readStatuses, runCountriesIsolated, runCountry } from '../lib/publish.mjs';
import { buildMeta, checkPublication, runBlockers, sourceReport } from '../lib/meta.mjs';
import { ES_DEADLINE_MS, fetchSpain, spainSources } from '../lib/spain-sources.mjs';

const silent = { log() {}, warn() {}, error() {} };
const NOW = new Date('2026-11-30T12:00:00Z');
const LIVE = 'https://live.test/data/';

/** n synthetic stations, ids from `start`. */
function stations(n, { start = 1, price = 1.8 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: start + i, lat: 40 + i * 1e-4, lng: -3 - i * 1e-4, addr: '', city: '', cp: '', fuels: { Gazole: { p: price, d: '2026-11-30' } },
  }));
}

// ─── validateCountry ────────────────────────────────────

test('validateCountry accepte un pays cohérent', () => {
  const v = validateCountry('PT', { 'PT-lisboa': stations(1600) }, { previousStations: 1700 });
  assert.equal(v.ok, true, v.reasons.join());
});

test('validateCountry rejette sous le plancher absolu (flux tronqué)', () => {
  const v = validateCountry('ES', { 'ES-28': stations(800) });
  assert.equal(v.ok, false);
  assert.match(v.reasons[0], /below the floor of 5000/);
});

test('validateCountry rejette un écart > 20 % avec le précédent publié', () => {
  assert.equal(validateCountry('PT', { 'PT-x': stations(1600) }, { previousStations: 3100 }).ok, false);
  assert.equal(validateCountry('PT', { 'PT-x': stations(3800) }, { previousStations: 3100 }).ok, false);
  assert.equal(validateCountry('PT', { 'PT-x': stations(3000) }, { previousStations: 3100 }).ok, true);
});

test('soupape FUEL_ACCEPT_COUNT_CHANGE : saute seulement le ratio, pas le plancher', async () => {
  const { acceptedCountChanges } = await import('../lib/validate.mjs');
  assert.deepEqual([...acceptedCountChanges({ FUEL_ACCEPT_COUNT_CHANGE: 'pt, ES ,xx' })].sort(), ['ES', 'PT']);
  assert.equal(acceptedCountChanges({}).size, 0);
  const grown = { 'PT-x': stations(4000) };
  assert.equal(validateCountry('PT', grown, { previousStations: 3100 }).ok, false);
  assert.equal(validateCountry('PT', grown, { previousStations: 3100, acceptCountChange: true }).ok, true);
  assert.equal(validateCountry('PT', { x: stations(100) }, { previousStations: 3100, acceptCountChange: true }).ok, false, 'plancher toujours appliqué');
});

test('validateCountry rejette les doublons d’id', () => {
  const list = stations(1600);
  const v = validateCountry('PT', { 'PT-a': list, 'PT-b': [list[0]] });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => /duplicate/.test(r)));
});

test('validateCountry : quelques prix écartés tolérés, > 2 % = rejet', () => {
  assert.equal(validateCountry('PT', { x: stations(2000) }, { rejectedPrices: 10 }).ok, true);
  assert.equal(validateCountry('PT', { x: stations(2000) }, { rejectedPrices: 100 }).ok, false);
});

test('validateCountry rejette une médiane hors bornes et une station sans prix', () => {
  // Prices are filtered per line, so a whole feed at 0.3 €/L passes the line
  // check but not the median one (e.g. a currency or unit change upstream).
  assert.equal(validateCountry('PT', { x: stations(2000, { price: 0.3 }) }).ok, false);
  const list = stations(2000);
  list[5].fuels = {};
  assert.equal(validateCountry('PT', { x: list }).ok, false);
});

// ─── runCountry : publication atomique et repli ─────────

let dir;
let cfg;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fuel-pipeline-'));
  cfg = pipelineConfig({ FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: LIVE });
  // Checkout state: stale July files for PT and a FR file.
  mkdirSync(cfg.deptDir, { recursive: true });
  writeFileSync(join(cfg.deptDir, 'PT-lisboa.json'), JSON.stringify(stations(5, { start: 200_000_001 })));
  writeFileSync(join(cfg.deptDir, 'PT-gone.json'), JSON.stringify(stations(1, { start: 200_009_999 })));
  writeFileSync(join(cfg.deptDir, '75.json'), JSON.stringify(stations(3)));
  writeFileSync(join(cfg.dataDir, 'dept-bbox.json'), JSON.stringify({ '75': [1, 2, 3, 4], 'PT-lisboa': [0, 0, 0, 0], 'PT-gone': [0, 0, 0, 0] }));
  writeFileSync(join(cfg.dataDir, 'meta.json'), JSON.stringify({ lastUpdate: '2026-05-01T19:48:48.644Z' }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Fake GitHub Pages serving the last publication. */
function liveSite(files) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const path = url.slice(LIVE.length);
    if (!(path in files)) return new Response('Not Found', { status: 404 });
    return new Response(JSON.stringify(files[path]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { impl, calls };
}
const deadSite = async () => { throw new TypeError('fetch failed'); };
const opts = (fetchImpl) => ({ cfg, fetchImpl, log: silent, now: NOW, sleep: async () => {} });
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

test('pays valide : fichiers remplacés, fichiers obsolètes du pays supprimés, bbox des autres pays conservée', async () => {
  const live = liveSite({ 'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { PT: { stations: 1700, lastUpdate: '2026-11-29T10:00:00Z' } } } });
  const fresh = { 'PT-lisboa': stations(900, { start: 200_000_001 }), 'PT-porto': stations(800, { start: 200_100_001 }) };
  const st = await runCountry('PT', async () => ({ groups: fresh, stats: {} }), opts(live.impl));

  assert.equal(st.status, 'ok');
  assert.equal(st.stations, 1700);
  assert.equal(st.lastUpdate, NOW.toISOString());
  assert.deepEqual(readdirSync(cfg.deptDir).sort(), ['75.json', 'PT-lisboa.json', 'PT-porto.json']);
  assert.equal(readJson(join(cfg.deptDir, 'PT-porto.json')).length, 800);
  const bbox = readJson(join(cfg.dataDir, 'dept-bbox.json'));
  assert.deepEqual(bbox['75'], [1, 2, 3, 4]);
  assert.ok(bbox['PT-porto'] && !bbox['PT-gone']);
  assert.equal(existsSync(cfg.stagingDir), false, 'staging nettoyé');
});

test('source principale en panne : dernier publié restauré depuis le site, statut stale, run signalé', async () => {
  const livePt = stations(1600, { start: 200_000_001 });
  const live = liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { PT: { stations: 1600, lastUpdate: '2026-11-29T08:00:00Z' } } },
    'dept-bbox.json': { '75': [9, 9, 9, 9], 'PT-lisboa': [38, 39, -10, -9] },
    'departments/PT-lisboa.json': livePt,
  });
  const st = await runCountry('PT', async () => { throw new Error('HTTP 503 for DGEG'); }, opts(live.impl));

  assert.equal(st.status, 'stale');
  assert.equal(st.source, 'live');
  assert.equal(st.lastUpdate, '2026-11-29T08:00:00Z', 'date du dernier bon, pas maintenant');
  assert.match(st.error, /503/);
  assert.deepEqual(readJson(join(cfg.deptDir, 'PT-lisboa.json')), livePt, 'pas les fichiers de juillet du checkout');
  assert.equal(existsSync(join(cfg.deptDir, 'PT-gone.json')), false);
  const bbox = readJson(join(cfg.dataDir, 'dept-bbox.json'));
  assert.deepEqual(bbox['PT-lisboa'], [38, 39, -10, -9]);
  assert.deepEqual(bbox['75'], [1, 2, 3, 4], 'bbox FR locale intacte');
  assert.equal(readStatuses(cfg).PT.status, 'stale');
});

test('flux tronqué rejeté par les garde-fous : on ne publie pas ce pays', async () => {
  const live = liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { PT: { stations: 1600, lastUpdate: '2026-11-29T10:00:00Z' } } },
    'dept-bbox.json': { 'PT-lisboa': [38, 39, -10, -9] },
    'departments/PT-lisboa.json': stations(1600, { start: 200_000_001 }),
  });
  const st = await runCountry('PT', async () => ({ groups: { 'PT-lisboa': stations(1500, { start: 200_000_001 }).slice(0, 40) }, stats: {} }), opts(live.impl));
  assert.equal(st.status, 'stale');
  assert.match(st.error, /below the floor/);
  assert.equal(readJson(join(cfg.deptDir, 'PT-lisboa.json')).length, 1600);
  assert.equal(existsSync(join(cfg.deptDir, 'PT-gone.json')), false, 'état du publié, pas du checkout');
  const bbox = readJson(join(cfg.dataDir, 'dept-bbox.json'));
  assert.deepEqual(bbox['PT-lisboa'], [38, 39, -10, -9]);
  assert.deepEqual(bbox['75'], [1, 2, 3, 4]);
  // Chaîne complète jusqu'à meta.json : la date affichée reste celle du précédent.
  const meta = buildMeta({ statuses: { FR: { status: 'ok', lastUpdate: NOW.toISOString(), stations: 9000 }, ES: { status: 'ok', lastUpdate: NOW.toISOString(), stations: 11000 }, PT: readStatuses(cfg, { now: new Date() }).PT }, previousMeta: null, now: NOW });
  assert.equal(meta.countries.PT.status, 'stale');
  assert.equal(meta.lastUpdate, '2026-11-29T10:00:00Z');
});

test('source qui ne répond jamais : échéance du pays, statut stale, sans attendre les relances', async () => {
  const live = liveSite({ 'meta.json': { lastUpdate: '2026-11-29T10:00:00Z' }, 'dept-bbox.json': { 'PT-lisboa': [0, 0, 0, 0] }, 'departments/PT-lisboa.json': stations(1600, { start: 200_000_001 }) });
  const hang = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const t0 = Date.now();
  const st = await runCountry('PT', hang, { ...opts(live.impl), deadlineMs: 50 });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(st.status, 'stale');
  assert.match(st.error, /deadline/);
  assert.equal(st.source, 'live');
});

test('site en ligne injoignable : fichiers du checkout gardés, source « checkout », date pessimiste', async () => {
  const st = await runCountry('PT', async () => { throw new Error('DGEG down'); }, opts(deadSite));
  assert.equal(st.status, 'stale');
  assert.equal(st.source, 'checkout');
  assert.equal(st.lastUpdate, '2026-05-01T19:48:48.644Z');
  assert.equal(readJson(join(cfg.deptDir, 'PT-lisboa.json')).length, 5);
});

test('restauration partielle impossible (un fichier en 404) : rien n’est mélangé', async () => {
  const live = liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z' },
    'dept-bbox.json': { 'PT-lisboa': [0, 0, 0, 0], 'PT-porto': [0, 0, 0, 0] },
    'departments/PT-lisboa.json': stations(10, { start: 200_000_001 }),
  });
  const st = await runCountry('PT', async () => { throw new Error('down'); }, opts(live.impl));
  assert.equal(st.source, 'checkout');
  assert.equal(readJson(join(cfg.deptDir, 'PT-lisboa.json')).length, 5);
  assert.equal(existsSync(join(cfg.deptDir, 'PT-gone.json')), true, 'aucun fichier du checkout supprimé');
  assert.deepEqual(readJson(join(cfg.dataDir, 'dept-bbox.json')), { '75': [1, 2, 3, 4], 'PT-lisboa': [0, 0, 0, 0], 'PT-gone': [0, 0, 0, 0] });
  assert.equal(st.lastUpdate, '2026-05-01T19:48:48.644Z', 'date du checkout, pas celle du site');
});

// ─── meta.json ──────────────────────────────────────────

test('buildMeta : lastUpdate = plus ancien des pays, détail par pays, contrat conservé', () => {
  const meta = buildMeta({
    statuses: {
      FR: { status: 'ok', lastUpdate: '2026-11-30T12:00:00.000Z', stations: 9623 },
      ES: { status: 'stale', lastUpdate: '2026-11-29T08:00:00.000Z', stations: 11370, source: 'live' },
      PT: { status: 'ok', lastUpdate: '2026-11-30T12:01:00.000Z', stations: 3122 },
    },
    previousMeta: { lastUpdate: '2026-11-29T08:00:00Z' },
    now: NOW,
  });
  assert.equal(meta.lastUpdate, '2026-11-29T08:00:00.000Z');
  assert.equal(meta.generatedAt, NOW.toISOString());
  assert.deepEqual(meta.countries.ES, { lastUpdate: '2026-11-29T08:00:00.000Z', stations: 11370, status: 'stale', feed: null });
});

test('buildMeta : feed = source de ce run si publié, sinon celle du meta précédent', () => {
  const previousMeta = {
    lastUpdate: '2026-12-01T23:17:58Z',
    countries: {
      ES: { lastUpdate: '2026-12-01T23:17:58Z', stations: 11300, status: 'ok', feed: { id: 'sedeaplicaciones.minetur.gob.es', official: true } },
      PT: { lastUpdate: '2026-12-01T23:17:58Z', stations: 3100, status: 'ok' },
    },
  };
  const energia = { id: 'energia.serviciosmin.gob.es', official: true };
  const ok = buildMeta({ statuses: { ES: { status: 'ok', lastUpdate: NOW.toISOString(), stations: 11400, feed: energia } }, previousMeta, now: NOW });
  assert.deepEqual(ok.countries.ES.feed, energia);
  assert.equal(ok.countries.PT.feed, null, 'meta antérieur sans feed → null');

  // ES en échec ce run : les fichiers gardés viennent du précédent, donc sa source.
  // Le feed éventuellement présent dans le statut stale n'est pas repris.
  const stale = buildMeta({ statuses: { ES: { status: 'stale', source: 'live', lastUpdate: '2026-12-01T23:17:58Z', stations: 11300, feed: energia } }, previousMeta, now: NOW });
  assert.deepEqual(stale.countries.ES.feed, { id: 'sedeaplicaciones.minetur.gob.es', official: true });
  const unknown = buildMeta({ statuses: {}, previousMeta, now: NOW });
  assert.equal(unknown.countries.ES.feed.id, 'sedeaplicaciones.minetur.gob.es');
});

test('runCountry : la source utilisée (feed) est enregistrée seulement si le pays est publié', async () => {
  const live = liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z' },
    'dept-bbox.json': { 'PT-lisboa': [38, 39, -10, -9] },
    'departments/PT-lisboa.json': stations(1600, { start: 200_000_001 }),
  });
  const feed = { id: 'precoscombustiveis.dgeg.gov.pt', official: true };
  const ok = await runCountry('PT', async () => ({ groups: { 'PT-lisboa': stations(1600, { start: 200_000_001 }) }, feed }), opts(live.impl));
  assert.deepEqual(ok.feed, feed);
  assert.deepEqual(readStatuses(cfg).PT.feed, feed);
  const rejected = await runCountry('PT', async () => ({ groups: { 'PT-lisboa': stations(10, { start: 200_000_001 }) }, feed }), opts(live.impl));
  assert.equal(rejected.status, 'stale');
  assert.equal(rejected.feed, undefined);
});

test('annotate : texte distant échappé (pas d’injection de commande de workflow)', () => {
  const lines = [];
  const prev = process.env.GITHUB_ACTIONS;
  process.env.GITHUB_ACTIONS = 'true';
  try {
    annotate('error', 'ES: snapshot 30/11\n::add-mask::x 100%\r', { warn: (l) => lines.push(l), error: (l) => lines.push(l) });
  } finally {
    if (prev === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = prev;
  }
  assert.deepEqual(lines, ['::error::ES: snapshot 30/11%0A::add-mask::x 100%25%0D']);
});

test('runCountry : snapshotAt d’une source quotidienne date la publication (jamais dans le futur)', async () => {
  const live = liveSite({ 'meta.json': { lastUpdate: '2026-11-29T10:00:00Z' } });
  const groups = () => ({ 'PT-lisboa': stations(1600, { start: 200_000_001 }) });
  const old = await runCountry('PT', async () => ({ groups: groups(), snapshotAt: '2026-11-30T07:10:00Z' }), opts(live.impl));
  assert.equal(old.lastUpdate, '2026-11-30T07:10:00.000Z');
  const future = await runCountry('PT', async () => ({ groups: groups(), snapshotAt: '2026-12-31T00:00:00Z' }), opts(live.impl));
  assert.equal(future.lastUpdate, NOW.toISOString());
  const garbage = await runCountry('PT', async () => ({ groups: groups(), snapshotAt: 'hier' }), opts(live.impl));
  assert.equal(garbage.lastUpdate, NOW.toISOString());
});

test('buildMeta : statut absent (script planté) → valeurs précédentes, statut unknown', () => {
  const meta = buildMeta({
    statuses: { FR: { status: 'ok', lastUpdate: NOW.toISOString(), stations: 9000 } },
    previousMeta: { lastUpdate: '2026-11-28T00:00:00Z', countries: { ES: { lastUpdate: '2026-11-27T00:00:00Z', stations: 11000 } } },
    now: NOW,
  });
  assert.equal(meta.countries.ES.status, 'unknown');
  assert.equal(meta.countries.ES.lastUpdate, '2026-11-27T00:00:00Z');
  assert.equal(meta.countries.PT.lastUpdate, '2026-11-28T00:00:00Z');
  assert.equal(meta.lastUpdate, '2026-11-27T00:00:00Z');
});

test('checkPublication : cohérence bbox ↔ fichiers, doublons entre pays, meta lisible', () => {
  writeFileSync(join(cfg.dataDir, 'meta.json'), JSON.stringify({ lastUpdate: NOW.toISOString() }));
  rmSync(join(cfg.deptDir, 'PT-gone.json'));
  writeFileSync(join(cfg.deptDir, 'ES-28.json'), JSON.stringify(stations(2, { start: 100_000_001 })));
  writeFileSync(join(cfg.dataDir, 'dept-bbox.json'), JSON.stringify({ '75': [1, 2, 3, 4], 'ES-28': [0, 0, 0, 0], 'PT-lisboa': [0, 0, 0, 0] }));
  assert.deepEqual(checkPublication(cfg, { now: NOW }).errors, []);

  writeFileSync(join(cfg.deptDir, 'PT-dup.json'), JSON.stringify(stations(1)));
  writeFileSync(join(cfg.deptDir, 'PT-empty.json'), '[]');
  writeFileSync(join(cfg.dataDir, 'dept-bbox.json'), JSON.stringify({ '75': [1, 2, 3, 4], 'ES-28': [0, 0, 0, 0], 'PT-lisboa': [0, 0, 0, 0], 'PT-missing': [0, 0, 0, 0] }));
  const { errors } = checkPublication(cfg, { now: NOW });
  assert.ok(errors.some((e) => /PT-missing/.test(e)), 'clé bbox sans fichier');
  assert.ok(errors.some((e) => /PT-empty/.test(e)), 'fichier vide');
  assert.ok(errors.some((e) => /duplicate/i.test(e)), 'id 1 en FR et PT');
});

test('checkPublication : meta.json absent ou illisible = erreur', () => {
  writeFileSync(join(cfg.dataDir, 'meta.json'), '{oops');
  assert.ok(checkPublication(cfg, { now: NOW }).errors.some((e) => /meta\.json/.test(e)));
});

test('runBlockers : statut manquant ou repli checkout = pas de déploiement', () => {
  const ok = { status: 'ok', source: undefined };
  assert.deepEqual(runBlockers({ FR: ok, ES: ok, PT: { status: 'stale', source: 'live' }, history: { status: 'ok', source: 'live' } }), []);
  assert.match(runBlockers({ FR: ok, ES: ok }).join(), /PT: no status/);
  assert.match(runBlockers({ FR: ok, ES: { status: 'stale', source: 'checkout' }, PT: ok }).join(), /ES: only the checkout/);
  assert.match(runBlockers({ FR: ok, ES: ok, PT: ok, history: { status: 'stale', source: 'checkout' } }).join(), /history/);
  // Run local sans site en ligne : le checkout est la seule source attendue.
  assert.deepEqual(runBlockers({ FR: ok, ES: { status: 'stale', source: 'checkout' }, PT: ok }, { liveConfigured: false }), []);
});

// ─── Garde-fou : aucune province ni aucun département perdu (D7, S6) ──

/** perKey stations espagnoles par clé (ids ES uniques). */
function esGroups(keys, perKey) {
  return Object.fromEntries(keys.map((k, i) => [k, stations(perKey, { start: 100_000_001 + i * 10_000 })]));
}

test('validateCountry refuse un jeu qui garde 90 % des stations mais perd une province publiée', () => {
  const groups = { 'ES-01': stations(5400, { start: 100_000_001 }) };
  const v = validateCountry('ES', groups, { previousStations: 6000, previousKeys: ['ES-01', 'ES-52'] });
  assert.equal(v.ok, false);
  assert.deepEqual(v.reasons, ['missing departments vs the last publication: ES-52']);
});

test('validateCountry : une province publiée mais vide compte comme perdue', () => {
  const v = validateCountry('ES', { 'ES-01': stations(5400, { start: 100_000_001 }), 'ES-52': [] }, { previousKeys: ['ES-01', 'ES-52'] });
  assert.equal(v.ok, false);
  assert.match(v.reasons.join(), /missing departments vs the last publication: ES-52/);
});

test('validateCountry : la raison liste 5 clés au plus, puis « +N »', () => {
  const previousKeys = ['ES-01', 'ES-02', 'ES-03', 'ES-04', 'ES-05', 'ES-06', 'ES-07', 'ES-08'];
  const v = validateCountry('ES', { 'ES-01': stations(5400, { start: 100_000_001 }) }, { previousKeys });
  assert.deepEqual(v.reasons, ['missing departments vs the last publication: ES-02, ES-03, ES-04, ES-05, ES-06 +2']);
});

test('validateCountry : clés précédentes inconnues → garde-fou non appliqué, plancher et ratio toujours', () => {
  const groups = { 'ES-01': stations(5400, { start: 100_000_001 }) };
  assert.equal(validateCountry('ES', groups, { previousStations: 6000, previousKeys: null }).ok, true);
  assert.equal(validateCountry('ES', groups, { previousStations: 9000, previousKeys: null }).ok, false, 'ratio');
  assert.equal(validateCountry('ES', {}, { previousKeys: null }).ok, false, 'jeu vide');
});

test('validateCountry : la soupape FUEL_ACCEPT_COUNT_CHANGE lève aussi ce garde-fou, pas le plancher', () => {
  const groups = { 'ES-01': stations(5400, { start: 100_000_001 }) };
  assert.equal(validateCountry('ES', groups, { previousKeys: ['ES-01', 'ES-52'], acceptCountChange: true }).ok, true);
  assert.equal(validateCountry('ES', { 'ES-01': stations(100, { start: 100_000_001 }) }, { previousKeys: ['ES-01', 'ES-52'], acceptCountChange: true }).ok, false);
});

/** Site en ligne avec ES publié sur ES-01 et ES-52 (6 000 stations). */
function liveSpain() {
  const published = esGroups(['ES-01', 'ES-52'], 3000);
  return {
    published,
    site: liveSite({
      'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { ES: { stations: 6000, lastUpdate: '2026-11-29T10:00:00Z' } } },
      'dept-bbox.json': { '75': [9, 9, 9, 9], 'ES-01': [42, 43, -3, -2], 'ES-52': [35, 35.4, -3, -2.9] },
      'departments/ES-01.json': published['ES-01'],
      'departments/ES-52.json': published['ES-52'],
    }),
  };
}

function capture() {
  const lines = [];
  return { lines, log: { log() {}, warn: (l) => lines.push(l), error: (l) => lines.push(l) } };
}

test('runCountry : un jeu qui perd une province (90 % des stations) n’est pas publié, les fichiers en ligne sont gardés', async () => {
  const { published, site } = liveSpain();
  const partial = { 'ES-01': stations(5400, { start: 100_000_001 }) };
  const st = await runCountry('ES', async () => ({ groups: partial }), opts(site.impl));
  assert.equal(st.status, 'stale');
  assert.match(st.error, /missing departments vs the last publication: ES-52/);
  assert.equal(st.source, 'live');
  assert.deepEqual(readJson(join(cfg.deptDir, 'ES-01.json')), published['ES-01']);
  assert.deepEqual(readJson(join(cfg.deptDir, 'ES-52.json')), published['ES-52']);
  assert.deepEqual(readJson(join(cfg.dataDir, 'dept-bbox.json'))['ES-52'], [35, 35.4, -3, -2.9]);
});

test('runCountry : un jeu vide ou sous le plancher n’est jamais publié', async () => {
  const { published, site } = liveSpain();
  for (const groups of [{}, { 'ES-01': stations(10, { start: 100_000_001 }), 'ES-52': stations(10, { start: 100_100_001 }) }]) {
    const st = await runCountry('ES', async () => ({ groups }), opts(site.impl));
    assert.equal(st.status, 'stale');
    assert.match(st.error, /below the floor/);
    assert.deepEqual(readJson(join(cfg.deptDir, 'ES-52.json')), published['ES-52']);
  }
});

test('runCountry : clés en ligne inconnues → garde-fou sauté avec un avertissement, ratio toujours appliqué', async () => {
  const live = liveSite({ 'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { ES: { stations: 6000, lastUpdate: '2026-11-29T10:00:00Z' } } } });
  const { lines, log } = capture();
  const st = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(5400, { start: 100_000_001 }) } }), { ...opts(live.impl), log });
  assert.equal(st.status, 'ok');
  assert.ok(lines.some((l) => /ES: published departments unknown .*missing-department check skipped/.test(l)), lines.join('\n'));
  const shrunk = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(4000, { start: 100_000_001 }) } }), { ...opts(live.impl), log });
  assert.equal(shrunk.status, 'stale');
  assert.match(shrunk.error, /×0\.67/);
});

test('runCountry : FUEL_ACCEPT_COUNT_CHANGE=ES lève le garde-fou pour ES seulement', async () => {
  const prev = process.env.FUEL_ACCEPT_COUNT_CHANGE;
  process.env.FUEL_ACCEPT_COUNT_CHANGE = 'ES';
  try {
    const { site } = liveSpain();
    const es = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(5400, { start: 100_000_001 }) } }), opts(site.impl));
    assert.equal(es.status, 'ok');
    assert.equal(existsSync(join(cfg.deptDir, 'ES-52.json')), false, 'province retirée sur décision manuelle');

    const ptSite = liveSite({
      'meta.json': { lastUpdate: '2026-11-29T10:00:00Z' },
      'dept-bbox.json': { 'PT-lisboa': [0, 0, 0, 0], 'PT-porto': [0, 0, 0, 0] },
      'departments/PT-lisboa.json': stations(1600, { start: 200_000_001 }),
      'departments/PT-porto.json': stations(100, { start: 200_100_001 }),
    });
    const pt = await runCountry('PT', async () => ({ groups: { 'PT-lisboa': stations(1600, { start: 200_000_001 }) } }), opts(ptSite.impl));
    assert.equal(pt.status, 'stale');
    assert.match(pt.error, /missing departments vs the last publication: PT-porto/);
  } finally {
    if (prev === undefined) delete process.env.FUEL_ACCEPT_COUNT_CHANGE; else process.env.FUEL_ACCEPT_COUNT_CHANGE = prev;
  }
});

// ─── Retour de l'API espagnole et commande de validation manuelle (S6) ──

const ACCEPT_ES = 'check the source, then run: gh workflow run update-data.yml -f accept_count_change=ES';

/** Site en ligne qui publie `n` stations espagnoles sur ES-01. */
function liveSpainOf(n) {
  return liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { ES: { stations: n, lastUpdate: '2026-11-29T10:00:00Z' } } },
    'dept-bbox.json': { 'ES-01': [42, 43, -3, -2] },
    'departments/ES-01.json': stations(n, { start: 100_000_001 }),
  });
}

test('retour de l’API : 9 920 → 11 567 stations publié sans validation manuelle', async () => {
  const st = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(11_567, { start: 100_000_001 }) } }), opts(liveSpainOf(9920).impl));
  assert.equal(st.status, 'ok', st.error);
  assert.equal(st.stations, 11_567);
});

test('hausse au-delà de ×1,2 : refus, avec la commande à lancer dans l’annotation, le statut et le résumé', async () => {
  let st;
  const prev = process.env.GITHUB_ACTIONS;
  try {
    // annotate n'écrit pas le même préfixe en local et sous GitHub Actions.
    for (const [actions, prefix] of [['', '[error] '], ['true', '::error::']]) {
      process.env.GITHUB_ACTIONS = actions;
      const { lines, log } = capture();
      st = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(11_567, { start: 100_000_001 }) } }), { ...opts(liveSpainOf(9600).impl), log });
      assert.ok(lines.some((l) => l.startsWith(`${prefix}ES prices not updated`) && l.endsWith(ACCEPT_ES)), lines.join('\n'));
    }
  } finally {
    if (prev === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = prev;
  }
  assert.equal(st.status, 'stale');
  assert.match(st.error, /11567 stations vs 9600 previously \(×1\.20, allowed 0\.8–1\.2\)/);
  assert.ok(st.error.endsWith(ACCEPT_ES), st.error);
  const ok = { status: 'ok', lastUpdate: NOW.toISOString() };
  assert.ok(sourceReport({ FR: ok, ES: st, PT: ok }, { now: NOW }).summary.join('\n').includes(ACCEPT_ES));
});

test('province manquante : même commande, avec le code du pays concerné', async () => {
  const { site } = liveSpain();
  const es = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(5400, { start: 100_000_001 }) } }), opts(site.impl));
  assert.ok(es.error.endsWith(ACCEPT_ES), es.error);
  const pt = await runCountry('PT', async () => ({ groups: { 'PT-lisboa': stations(1600, { start: 200_000_001 }) } }), opts(liveSite({
    'meta.json': { lastUpdate: '2026-11-29T10:00:00Z', countries: { PT: { stations: 3100, lastUpdate: '2026-11-29T10:00:00Z' } } },
  }).impl));
  assert.ok(pt.error.endsWith('accept_count_change=PT'), pt.error);
});

test('refus que l’option ne lèverait pas → pas de commande, même si le ratio est aussi en cause', async () => {
  // Flux tronqué : plancher ET ratio.
  const truncated = await runCountry('ES', async () => ({ groups: { 'ES-01': stations(3000, { start: 100_000_001 }) } }), opts(liveSpainOf(9920).impl));
  assert.match(truncated.error, /below the floor.*previously/);
  assert.doesNotMatch(truncated.error, /accept_count_change/);
  const list = stations(9920, { start: 100_000_001 });
  const duplicated = await runCountry('ES', async () => ({ groups: { 'ES-01': [...list, list[0]] } }), opts(liveSpainOf(9920).impl));
  assert.match(duplicated.error, /duplicate station ids/);
  assert.doesNotMatch(duplicated.error, /accept_count_change/);
});

// ─── Isolation ES/PT et rejeu du 22/12 (D8, S1, S7) ─────

test('runCountriesIsolated : une exception inattendue côté ES n’empêche pas PT de tourner, le plantage est rendu', async () => {
  const ran = [];
  const { lines, log } = capture();
  const { results, crashes } = await runCountriesIsolated([
    { country: 'ES', run: async () => { ran.push('ES'); throw new TypeError('bug: groups is undefined'); } },
    { country: 'PT', run: async () => { ran.push('PT'); return { country: 'PT', status: 'ok' }; } },
  ], { log });
  assert.deepEqual(ran, ['ES', 'PT']);
  assert.deepEqual(results, { PT: { country: 'PT', status: 'ok' } });
  assert.equal(crashes.length, 1);
  assert.equal(crashes[0].country, 'ES');
  assert.match(crashes[0].error.message, /groups is undefined/);
  assert.ok(lines.some((l) => /ES: unexpected crash .*groups is undefined/.test(l)), lines.join('\n'));
});

test('runCountriesIsolated : aucun plantage → liste vide (le script sort en 0)', async () => {
  const { crashes } = await runCountriesIsolated([{ country: 'PT', run: async () => ({ status: 'stale' }) }], { log: silent });
  assert.deepEqual(crashes, []);
});

test('22/12 rejoué : toutes les sources ES en panne → ES stale, fichiers en ligne gardés à l’octet, PT publié, run en avertissement', async () => {
  const publishedEs = esGroups(['ES-01', 'ES-52'], 3000);
  const live = liveSite({
    'meta.json': {
      lastUpdate: '2026-11-29T10:00:00Z',
      countries: { ES: { stations: 6000, lastUpdate: '2026-11-29T10:00:00Z', status: 'ok' }, PT: { stations: 1600, lastUpdate: '2026-11-30T10:00:00Z', status: 'ok' } },
    },
    'dept-bbox.json': { 'ES-01': [42, 43, -3, -2], 'ES-52': [35, 35.4, -3, -2.9], 'PT-lisboa': [38, 39, -10, -9] },
    'departments/ES-01.json': publishedEs['ES-01'],
    'departments/ES-52.json': publishedEs['ES-52'],
  });
  const spanish = [];
  const fetchImpl = async (url, init) => {
    if (url.startsWith(LIVE)) return live.impl(url, init);
    const { host, pathname } = new URL(url);
    spanish.push(host);
    if (host === 'energia.serviciosmin.gob.es' && !pathname.includes('FiltroProvincia')) {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); // délai dépassé
    }
    return new Response('Service Unavailable', { status: 503 }); // sedeaplicaciones, XLS, provinces
  };
  const run = { cfg, fetchImpl, log: silent, now: NOW, sleep: async () => {} };
  const produceSpain = ({ signal, previous }) => fetchSpain({
    sources: spainSources({}), signal, fetchImpl, sleep: async () => {}, log: silent, now: NOW,
    previousLastUpdate: previous.lastUpdate, loadReference: () => { throw new Error('XLS 503: never loaded'); },
  });
  const producePortugal = async () => ({ groups: { 'PT-lisboa': stations(1600, { start: 200_000_001 }) }, feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } });

  const { results, crashes } = await runCountriesIsolated([
    { country: 'ES', run: () => runCountry('ES', produceSpain, { ...run, deadlineMs: ES_DEADLINE_MS }) },
    { country: 'PT', run: () => runCountry('PT', producePortugal, run) },
  ], { log: silent });

  assert.deepEqual(crashes, [], 'script en sortie 0');
  const es = results.ES;
  assert.equal(es.status, 'stale');
  assert.equal(es.source, 'live');
  assert.equal(es.lastUpdate, '2026-11-29T10:00:00Z');
  for (const reason of [/energia\.serviciosmin\.gob\.es: .*timeout/, /sedeaplicaciones\.minetur\.gob\.es: HTTP 503/, /geoportalgasolineras\.es: HTTP 503/, /\(FiltroProvincia\): province \d{2}: HTTP 503/, /preciosgasolina\.es: disabled/]) {
    assert.match(es.error, reason);
  }
  assert.ok(!spanish.includes('preciosgasolina.es'), 'tiers jamais appelé');
  assert.equal(readFileSync(join(cfg.deptDir, 'ES-01.json'), 'utf8'), JSON.stringify(publishedEs['ES-01']), 'octet pour octet');
  assert.equal(readFileSync(join(cfg.deptDir, 'ES-52.json'), 'utf8'), JSON.stringify(publishedEs['ES-52']));
  assert.equal(results.PT.status, 'ok');
  assert.equal(readJson(join(cfg.deptDir, 'PT-lisboa.json')).length, 1600);

  const statuses = readStatuses(cfg);
  assert.equal(statuses.ES.status, 'stale');
  assert.equal(statuses.PT.status, 'ok');
  // Rapport de fin de run (FR à jour) : un avertissement nommant l'Espagne, run vert.
  const report = sourceReport({ ...statuses, FR: { status: 'ok', lastUpdate: NOW.toISOString() } }, { now: NOW });
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 1);
  assert.match(report.warnings[0], /^ES: prices not updated this run, published data 26\.0 h old/);
});
