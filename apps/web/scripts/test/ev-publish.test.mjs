import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipelineConfig } from '../lib/config.mjs';
import { mirrorLiveEv, runEvCountry, writeEvMeta } from '../lib/ev-publish.mjs';
import { readStatuses } from '../lib/publish.mjs';
import { buildMeta, checkPublication, runBlockers } from '../lib/meta.mjs';

const silent = { log() {}, warn() {}, error() {} };
const NOW = new Date('2026-12-09T20:00:00Z');
const LIVE = 'https://live.test/data/';

/** n Portuguese stations spread over two 1° tiles. */
function evStations(n, { prefix = 'PT:n' } = {}) {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, lat: 38.5 + (i % 2), lng: -9.1, name: `S${i}`, op: 'Op', kw: 150, n: 2, c: ['ccs'] }));
}

let dir;
let cfg;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fuel-ev-'));
  cfg = pipelineConfig({ FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: LIVE });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
const opts = (fetchImpl, extra = {}) => ({ cfg, fetchImpl, log: silent, now: NOW, sleep: async () => {}, ...extra });
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const evDir = () => join(cfg.dataDir, 'ev');

test('bornes : pays valide → tuiles 1° + manifeste, statut ok, rien dans departments/', async () => {
  const live = liveSite({});
  const st = await runEvCountry('PT', async () => ({ stations: evStations(700), stats: { withPrice: 0 } }), opts(live.impl));
  assert.equal(st.status, 'ok');
  assert.deepEqual(readdirSync(join(evDir(), 'PT')).sort(), ['38_-10.json', '39_-10.json', 'index.json']);
  const m = readJson(join(evDir(), 'PT', 'index.json'));
  assert.equal(m.lastUpdate, NOW.toISOString());
  assert.equal(m.source.licence, 'ODbL 1.0');
  assert.deepEqual(m.tiles['38_-10'], [38.5, 38.5, -9.1, -9.1]);
  assert.equal(existsSync(cfg.deptDir), false, 'la couche bornes ne touche jamais aux carburants');
  assert.equal(readStatuses(cfg, { now: NOW })['ev-PT'].status, 'ok');
});

test('bornes v5 : stations FR avec price, tar à paliers et x → publiées telles quelles ; tar invalide → refus', async () => {
  const fr = Array.from({ length: 6000 }, (_, i) => ({ id: `FR:S${i}`, lat: 46.5, lng: 2.5, kw: 150, n: 2 }));
  fr[0] = { ...fr[0], price: { v: 0.39, u: 'kWh', d: '2025-12-11' } };
  fr[1] = { ...fr[1], kw: 300, tar: { d: '2026-03-05', t: [{ kw: [150], e: 0.49 }, { kw: [300], e: 0.59 }] } };
  fr[2] = { ...fr[2], tar: { d: '2025-12-11', t: [{ kw: [120], e: 0.39 }], x: [50] } };
  const st = await runEvCountry('FR', async () => ({ stations: fr }), opts(liveSite({}).impl));
  assert.equal(st.status, 'ok');
  const tile = readJson(join(evDir(), 'FR', '46_2.json'));
  assert.deepEqual(tile.find((s) => s.id === 'FR:S1').tar, fr[1].tar);
  assert.deepEqual(tile.find((s) => s.id === 'FR:S2').tar, fr[2].tar);
  assert.deepEqual(tile.find((s) => s.id === 'FR:S0').price, fr[0].price);

  const bad = fr.map((s, i) => (i === 1 ? { ...s, tar: { d: '2026-03-05', t: [{ e: 9 }] } } : s));
  const refused = await runEvCountry('FR', async () => ({ stations: bad }), opts(liveSite({}).impl));
  assert.notEqual(refused.status, 'ok', 'tarif hors plage → pays refusé (repli)');
});

test('bornes : source en panne + publication en ligne → fichiers en ligne restaurés, stale, pas d’exception', async () => {
  const liveList = evStations(2, { prefix: 'PT:old' });
  const live = liveSite({
    'ev/PT/index.json': { country: 'PT', status: 'ok', lastUpdate: '2026-12-08T10:00:00Z', stats: { stations: 700 }, tiles: { '38_-10': [38.5, 38.5, -9.1, -9.1] } },
    'ev/PT/38_-10.json': liveList,
  });
  const st = await runEvCountry('PT', async () => { throw new Error('HTTP 502 for overpass'); }, opts(live.impl));
  assert.equal(st.status, 'stale');
  assert.equal(st.lastUpdate, '2026-12-08T10:00:00Z');
  assert.deepEqual(readJson(join(evDir(), 'PT', '38_-10.json')), liveList);
  const m = readJson(join(evDir(), 'PT', 'index.json'));
  assert.equal(m.status, 'stale');
  assert.match(m.error, /502/);
});

test('bornes : panne sans aucune publication (premier déploiement) → pays absent, aucun fichier, pas d’exception', async () => {
  const st = await runEvCountry('ES', async () => { throw new Error('HTTP 502 for DGT'); }, opts(liveSite({}).impl));
  assert.equal(st.status, 'missing');
  assert.equal(existsSync(join(evDir(), 'ES')), false);
  const meta = writeEvMeta(cfg, { now: NOW });
  assert.equal(meta.countries.ES.status, 'missing');
  assert.deepEqual(meta.countries.ES.tiles, {});
});

test('bornes : flux tronqué (sous le plancher) → rejeté, dernier publié gardé', async () => {
  const live = liveSite({
    'ev/PT/index.json': { country: 'PT', status: 'ok', lastUpdate: '2026-12-08T10:00:00Z', stats: { stations: 700 }, tiles: { '38_-10': [38.5, 38.5, -9.1, -9.1] } },
    'ev/PT/38_-10.json': evStations(1),
  });
  const st = await runEvCountry('PT', async () => ({ stations: evStations(50) }), opts(live.impl));
  assert.equal(st.status, 'stale');
  assert.match(st.error, /below the floor/);
});

test('bornes : échéance dépassée → la source qui ne répond pas est abandonnée', async () => {
  const hang = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const st = await runEvCountry('PT', hang, opts(liveSite({}).impl, { deadlineMs: 20 }));
  assert.equal(st.status, 'missing');
  assert.match(st.error, /deadline/);
});

test('bornes PT : publication en ligne de moins de 20 h réutilisée sans interroger Overpass', async () => {
  const live = liveSite({
    'ev/PT/index.json': { country: 'PT', status: 'ok', lastUpdate: '2026-12-09T08:00:00Z', stats: { stations: 700 }, tiles: { '38_-10': [38.5, 38.5, -9.1, -9.1] } },
    'ev/PT/38_-10.json': evStations(3),
  });
  let produced = false;
  const st = await runEvCountry('PT', async () => { produced = true; return { stations: [] }; }, opts(live.impl, { reuseIfYoungerThanMs: 20 * 3600_000 }));
  assert.equal(produced, false);
  assert.equal(st.status, 'ok');
  assert.equal(st.source, 'live-reuse');
  assert.equal(readJson(join(evDir(), 'PT', '38_-10.json')).length, 3);
});

test('bornes : un échec n’apparaît ni dans meta.json carburants ni dans les blocages de déploiement', async () => {
  await runEvCountry('FR', async () => { throw new Error('boom'); }, opts(liveSite({}).impl));
  const statuses = readStatuses(cfg, { now: NOW });
  assert.ok(statuses['ev-FR']);
  const blockers = runBlockers({ ...statuses, FR: { status: 'ok' }, ES: { status: 'ok' }, PT: { status: 'ok' } });
  assert.deepEqual(blockers, []);
  const meta = buildMeta({ statuses, previousMeta: null, now: NOW });
  assert.deepEqual(Object.keys(meta.countries), ['FR', 'ES', 'PT']);
  // checkPublication only reads departments/: an ev/ directory is invisible to it.
  mkdirSync(join(evDir(), 'FR'), { recursive: true });
  writeFileSync(join(evDir(), 'FR', '48_2.json'), '[]');
  assert.ok(!checkPublication(cfg, { now: NOW }).errors.some((e) => /ev\//.test(e)));
});

test('miroir en ligne : pays complets copiés (cache contourné), pays incomplet écarté, jamais d\'exception', async () => {
  const pt = { country: 'PT', status: 'ok', lastUpdate: NOW.toISOString(), tiles: { '38_-10': [38, 38, -9, -9] } };
  const es = { country: 'ES', status: 'ok', lastUpdate: NOW.toISOString(), tiles: { '40_-4': [40, 40, -4, -4] } };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const path = url.slice(LIVE.length).replace(/\?t=\d+$/, '');
    const files = { 'ev/meta.json': { countries: { PT: pt, ES: es } }, 'ev/PT/38_-10.json': evStations(1) };
    if (!(path in files)) return new Response('Not Found', { status: 404 });
    return new Response(JSON.stringify(files[path]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const r = await mirrorLiveEv(cfg, { fetchImpl, log: silent, sleep: async () => {}, now: 1 });
  assert.deepEqual(r, { copied: ['PT'], failed: ['ES'] });
  assert.ok(calls.every((u) => u.includes('?t=1') || u.endsWith('points.json')), 'cache-buster sur méta et tuiles');
  assert.equal(readJson(join(evDir(), 'PT', '38_-10.json')).length, 1);
  assert.equal(readJson(join(evDir(), 'meta.json')).countries.ES.status, 'missing');
  // Site down: nothing copied, no throw.
  const down = await mirrorLiveEv(cfg, { fetchImpl: async () => { throw new Error('ECONNRESET'); }, log: silent, sleep: async () => {} });
  assert.deepEqual(down, { copied: [], failed: [] });
});
