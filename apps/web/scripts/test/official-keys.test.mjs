import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OFFICIAL_KEYS, isOfficialKey, pipelineConfig } from '../lib/config.mjs';
import { ES_PROVINCE_CODES } from '../lib/geoportal-xls.mjs';
import { runCountry } from '../lib/publish.mjs';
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
