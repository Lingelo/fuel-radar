import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OFFICIAL_KEYS, isOfficialKey, pipelineConfig } from '../lib/config.mjs';
import { getDepartment, groupByDepartment, parseFranceLines } from '../lib/france.mjs';
import { ES_PROVINCE_CODES } from '../lib/geoportal-xls.mjs';
import { buildPortugalGroups, buildSpainGroups } from '../lib/iberia.mjs';
import { followUnofficialKeys, runCountry } from '../lib/publish.mjs';
import { MIN_STATIONS, validateCountry } from '../lib/validate.mjs';

/*
 * Only a real department, province or district is mandatory (SPEC D7-D12): a
 * key made from a mistyped source field may disappear without blocking its
 * country, and its stations are followed.
 */
const silent = { log() {}, warn() {}, error() {} };
const LIVE = 'https://live.test/data/';
const NOW = new Date('2026-12-24T12:00:00Z');
const OFFSET = { FR: 0, ES: 100_000_000, PT: 200_000_000 };

/** One station; ids stay unique across a country's keys through `start`. */
const station = (id, extra = {}) => ({ id, lat: 40, lng: -3, addr: '', city: '', cp: '', fuels: { Gazole: { p: 1.5, d: '2026-12-24' } }, ...extra });
const stations = (n, start) => Array.from({ length: n }, (_, i) => station(start + i));

/** Per country: a stray key, two real ones, and enough stations to pass the floor. */
const CASES = {
  FR: { strays: ['00', '98'], real: '75', kept: '13' },
  ES: { strays: ['ES-00'], real: 'ES-52', kept: 'ES-28' },
  PT: { strays: ['PT-outros', 'PT-lisbon'], real: 'PT-porto', kept: 'PT-lisboa' },
};
const enough = (country, extra = 0) => stations(MIN_STATIONS[country] + 100 + extra, OFFSET[country] + 1000);

let dir;
let cfg;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fuel-official-keys-'));
  cfg = pipelineConfig({ FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: LIVE });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Live site holding a country's last publication; `broken` paths answer 503. */
function liveSite(country, groups, { broken = [] } = {}) {
  const files = {
    'meta.json': { lastUpdate: '2026-12-24T10:00:00Z', countries: { [country]: { stations: Object.values(groups).flat().length, lastUpdate: '2026-12-24T10:00:00Z' } } },
    'dept-bbox.json': Object.fromEntries(Object.keys(groups).map((k) => [k, [40, 40, -3, -3]])),
  };
  for (const [key, list] of Object.entries(groups)) files[`departments/${encodeURIComponent(key)}.json`] = list;
  const calls = [];
  const fetchImpl = async (url) => {
    const path = String(url).slice(LIVE.length);
    calls.push(path);
    if (broken.includes(path)) return new Response('down', { status: 503 });
    if (!(path in files)) return new Response('Not Found', { status: 404 });
    return new Response(JSON.stringify(files[path]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}
const run = (country, produced, live, log = silent) =>
  runCountry(country, async () => (Array.isArray(produced?.groups) ? produced : { groups: produced }), { cfg, fetchImpl: live.fetchImpl, log, now: NOW, sleep: async () => {} });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const published = (key) => join(cfg.deptDir, `${key}.json`);

// ─── Listes officielles (S9) ────────────────────────────

test('listes officielles : 101 départements, 52 provinces (celles du ministère), 18 districts', () => {
  assert.equal(OFFICIAL_KEYS.FR.length, 101);
  assert.equal(new Set(OFFICIAL_KEYS.FR).size, 101);
  for (const key of ['01', '2A', '2B', '95', '971', '976']) assert.ok(isOfficialKey(key), key);
  assert.deepEqual([...OFFICIAL_KEYS.ES].sort(), ES_PROVINCE_CODES.map((c) => `ES-${c}`));
  assert.equal(OFFICIAL_KEYS.PT.length, 18);
  for (const key of ['00', '20', '96', '97', '98', '975', 'ES-00', 'ES-53', 'PT-', 'PT-outros', 'PT-lisbon', 'PT-madeira', '', 'toString']) {
    assert.ok(!isOfficialKey(key), key);
  }
});

test('toutes les clés publiées du dépôt sont officielles', () => {
  const index = readJson(new URL('../../public/data/dept-bbox.json', import.meta.url));
  assert.deepEqual(Object.keys(index).filter((k) => !isOfficialKey(k)), []);
});

// ─── Clé parasite ou vrai département disparu (S7, S8) ──

for (const [country, { strays, real, kept }] of Object.entries(CASES)) {
  describe(country, () => {
    for (const stray of strays) {
      test(`clé parasite ${stray} disparue : pays publié, son fichier et son entrée d’index retirés`, async () => {
        const list = enough(country);
        // The stray key is on disk too, like a checkout that holds it.
        await run(country, { [kept]: list, [stray]: [station(OFFSET[country] + 1)] }, liveSite(country, { [kept]: list }));
        assert.ok(existsSync(published(stray)));

        const status = await run(country, { [kept]: list }, liveSite(country, { [kept]: list, [stray]: [station(OFFSET[country] + 1)] }));
        assert.equal(status.status, 'ok', status.error);
        assert.ok(!existsSync(published(stray)));
        assert.deepEqual(Object.keys(readJson(join(cfg.dataDir, 'dept-bbox.json'))), [kept]);
      });
    }

    test(`vrai département ${real} disparu : refusé, avec la commande à lancer`, async () => {
      const list = enough(country);
      const live = liveSite(country, { [kept]: list, [real]: [station(OFFSET[country] + 1)] });
      const status = await run(country, { [kept]: list }, live);
      assert.equal(status.status, 'stale');
      assert.match(status.error, new RegExp(`missing departments vs the last publication: ${real} — check the source, then run: gh workflow run update-data\\.yml -f accept_count_change=${country}$`));
      assert.ok(existsSync(published(real)), 'les fichiers publiés restent');
    });

    test('parasite et vrai disparus ensemble : refusé, seul le vrai est cité', () => {
      const verdict = validateCountry(country, { [kept]: enough(country) }, { previousKeys: [...strays, real, kept] });
      assert.deepEqual(verdict.reasons, [`missing departments vs the last publication: ${real}`]);
    });

    test('vrai département vide : refusé comme s’il avait disparu', () => {
      const verdict = validateCountry(country, { [kept]: enough(country), [real]: [] }, { previousKeys: [real, kept] });
      assert.equal(verdict.ok, false);
    });
  });
}

// ─── Champs abîmés : une clé sûre, aucune station perdue (S10) ──

/** Published by runCountry with the rest of the country: every station is on disk, under a safe file name. */
async function assertPublished(country, groups) {
  const { kept } = CASES[country];
  const all = { ...groups, [kept]: [...(groups[kept] ?? []), ...enough(country)] };
  const status = await run(country, all, liveSite(country, { [kept]: enough(country) }));
  assert.equal(status.status, 'ok', status.error);
  assert.equal(status.stations, Object.values(all).flat().length);
  for (const [key, list] of Object.entries(groups)) {
    assert.match(key, /^[A-Za-z0-9-]+$/);
    for (const s of list) assert.ok(readJson(published(key)).some((p) => p.id === s.id && p.lat === s.lat), `${s.id} sous ${key}`);
  }
}

test('France : un code postal qui n’a pas cinq chiffres va sous 00, sans perdre la station', async () => {
  for (const cp of ['7/001', '', '750', '7500A', '750011', '../..', undefined]) assert.equal(getDepartment(cp), '00', String(cp));
  assert.equal(getDepartment(' 75001 '), '75');
  assert.equal(getDepartment('98000'), '98', 'Monaco : clé non officielle, mais lisible');

  // Through the real parser: spaces must be removed before the zero-padding.
  const pdv = (id, cp) => [`<pdv id="${id}" latitude="4885000" longitude="235000" cp="${cp}" pop="R">`, '<prix nom="Gazole" id="1" maj="2026-12-24 08:00:00" valeur="1.6"/>', '</pdv>'];
  const lines = [...pdv(1, '7/001'), ...pdv(2, ' 1000'), ...pdv(3, '75001 '), ...pdv(4, ''), ...pdv(5, '98000')];
  const { stations: parsed } = await parseFranceLines(lines, { now: NOW });
  const groups = groupByDepartment(parsed);
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, l.map((s) => s.id)])), { '00': [1, 4], '01': [2], 75: [3], 98: [5] });
  await assertPublished('FR', groups);
});

test('97400 : La Réunion sous 974, une station de métropole (79400 mal saisi) sous 00', async () => {
  const at = (id, cp, lat, lng) => [id, { ...station(id, { cp, lat, lng }), services: [] }];
  const groups = groupByDepartment(new Map([
    at(1, '97400', -20.9, 55.45),
    at(2, '97400', 46.41, -0.21),
    at(3, '97100', 16.0, -61.73),
    at(4, '97500', 46.78, -56.17), // Saint-Pierre-et-Miquelon: not a department, really at 46° north
  ]));
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, l.map((s) => s.id)])), { '00': [2], 971: [3], 974: [1], 975: [4] });
  await assertPublished('FR', groups);
});

test('Espagne : une province illisible va sous ES-00, sans perdre la station', async () => {
  const row = (id, province) => ({ IDEESS: String(id), IDProvincia: province, Latitud: '40,1', 'Longitud (WGS84)': '-3,5', 'Precio Gasoleo A': '1,5', 'Tipo Venta': 'P' });
  const rows = [row(1, '1/2'), row(2, ''), row(3, undefined), row(4, ' 28 '), row(5, '1'), row(6, '281'), row(7, 'Madrid'), row(8, '99')];
  const { groups } = buildSpainGroups({ ListaEESSPrecio: rows }, { now: NOW });
  const ids = Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, l.map((s) => s.id - OFFSET.ES)]));
  assert.deepEqual(ids, { 'ES-00': [1, 2, 3, 6, 7], 'ES-28': [4], 'ES-01': [5], 'ES-99': [8] });
  await assertPublished('ES', groups);
});

test('Portugal : un district réduit à rien va sous PT-outros, sans perdre la station', async () => {
  const row = (Id, Distrito) => ({ Id, Distrito, Latitude: 38.7, Longitude: -9.1, Preco: '1,6 €', DataAtualizacao: '2026-12-24 08:00' });
  const rows = [row(1, '???'), row(2, ''), row(3, undefined), row(4, 'Lisboa'), row(5, 'Lisbon'), row(6, '../Porto')];
  const { groups } = buildPortugalGroups([{ fuel: 'Gazole', payload: { resultado: rows } }], { now: NOW });
  const ids = Object.fromEntries(Object.entries(groups).map(([k, l]) => [k, l.map((s) => s.id - OFFSET.PT)]));
  assert.deepEqual(ids, { 'PT-outros': [1, 2, 3], 'PT-lisboa': [4], 'PT-lisbon': [5], 'PT-porto': [6] });
  await assertPublished('PT', groups);
});

// ─── Devenir des stations (S11) ─────────────────────────

/** Log that keeps the annotations. */
function recorder() {
  const lines = [];
  return { lines, log: { log() {}, warn: (l) => lines.push(l), error: (l) => lines.push(l) } };
}

test('clé disparue : chaque station est suivie — rangée ailleurs, ou absente avec son identifiant', async () => {
  const list = enough('PT');
  const [moved, movedToo, lost] = [1, 2, 3].map((n) => station(OFFSET.PT + n));
  const live = liveSite('PT', { 'PT-lisboa': list, 'PT-outros': [moved, movedToo, lost] });
  const { lines, log } = recorder();
  const status = await run('PT', { 'PT-lisboa': [...list, moved], 'PT-porto': [movedToo] }, live, log);
  assert.equal(status.status, 'ok', status.error);
  assert.deepEqual(status.unofficialKeys, {
    present: [],
    gone: [{ key: 'PT-outros', stations: 3, moved: { 'PT-lisboa': 1, 'PT-porto': 1 }, missing: [lost.id] }],
  });
  assert.deepEqual(readJson(join(cfg.statusDir, 'PT.json')).unofficialKeys, status.unofficialKeys, 'gardé pour le résumé du job');
  assert.deepEqual(lines, []);
});

test('clé non officielle présente : annoncée avec son nombre de stations, sans relire le site', async () => {
  const list = enough('FR');
  const live = liveSite('FR', { 13: list, '00': [station(1)] });
  const status = await run('FR', { 13: list, '00': [station(1), station(2)], 98: [station(3)] }, live);
  assert.deepEqual(status.unofficialKeys, { present: [{ key: '00', stations: 2 }, { key: '98', stations: 1 }], gone: [] });
  assert.deepEqual(live.calls.filter((p) => p.startsWith('departments/')), []);
});

test('relecture impossible : « devenir inconnu », la publication continue', async () => {
  const list = enough('ES');
  const live = liveSite('ES', { 'ES-28': list, 'ES-00': [station(OFFSET.ES + 1)] }, { broken: ['departments/ES-00.json'] });
  const status = await run('ES', { 'ES-28': list }, live);
  assert.equal(status.status, 'ok', status.error);
  assert.deepEqual(status.unofficialKeys, { present: [], gone: [{ key: 'ES-00', unknown: true }] });
});

test('site qui ne répond pas : la relecture s’arrête à sa limite, « devenir inconnu »', { timeout: 5000 }, async () => {
  const silentSite = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const followed = await followUnofficialKeys(cfg, { 75: [station(1)] }, ['00', '98', '75'], { fetchImpl: silentSite, log: silent, deadlineMs: 30 });
  assert.deepEqual(followed, { present: [], gone: [{ key: '00', unknown: true }, { key: '98', unknown: true }] });
});

test('tout est officiel : aucun champ dans le statut', async () => {
  const list = enough('PT');
  const status = await run('PT', { 'PT-lisboa': list }, liveSite('PT', { 'PT-lisboa': list }));
  assert.equal('unofficialKeys' in status, false);
});
