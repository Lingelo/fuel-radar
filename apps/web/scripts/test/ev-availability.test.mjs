import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipelineConfig } from '../lib/config.mjs';
import { applyAvailability, createFranceBuilder } from '../lib/ev-france.mjs';
import { groupTiles } from '../lib/ev-model.mjs';
import { writeEvCountry } from '../lib/ev-publish.mjs';
import { runEvAvailability, STATIC_MAX_AGE_MS } from '../lib/ev-availability.mjs';

const silent = { log() {}, warn() {}, error() {} };
const NOW = new Date('2026-12-09T20:00:00Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString().replace('T', ' ').replace('Z', '+00:00');

let dir;
let cfg;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fuel-ev-av-'));
  cfg = pipelineConfig({ FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: '' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Published FR state: S0 (P0a, P0b) in Paris with an old `av`, S1 (P1) in Lyon. */
function publish({ lastUpdate = NOW.toISOString(), points = { 'FR:S0': ['P0A', 'P0B'], 'FR:S1': ['P1'] } } = {}) {
  const stations = [
    { id: 'FR:S0', lat: 48.85, lng: 2.35, kw: 150, n: 2, c: ['ccs'], av: { f: 2, o: 0, x: 0, u: 0, t: '2026-12-09T08:00:00.000Z' } },
    { id: 'FR:S1', lat: 45.75, lng: 4.85, kw: 50, n: 1, c: ['ccs'], av: { f: 1, o: 0, x: 0, u: 0, t: '2026-12-09T08:00:00.000Z' } },
  ];
  const { tiles, bbox } = groupTiles(stations);
  writeEvCountry(cfg, 'FR', {
    tiles,
    manifest: { country: 'FR', status: 'ok', lastUpdate, availabilityAt: lastUpdate, stats: { stations: 2, withAvailability: 2 }, tiles: bbox },
    extra: points ? { 'points.json': points } : {},
  });
}
const frDir = () => join(cfg.dataDir, 'ev', 'FR');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const row = (id, occupation, t) => ({ id_pdc_itinerance: id, etat_pdc: 'en_service', occupation_pdc: occupation, horodatage: t });

test('builder : correspondance station → points publiée avec les stations', () => {
  const b = createFranceBuilder();
  b.add({ id_station_itinerance: 'FRS1', id_pdc_itinerance: 'FRP1', puissance_nominale: '100', consolidated_latitude: '45', consolidated_longitude: '4' });
  b.add({ id_station_itinerance: 'FRS1', id_pdc_itinerance: 'FRP2', puissance_nominale: '50', consolidated_latitude: '45', consolidated_longitude: '4' });
  assert.deepEqual(b.finish({ now: NOW.getTime() }).points, { 'FR:FRS1': ['FRP1', 'FRP2'] });
});

test('applyAvailability : av recalculé, retiré sans relevé récent (jamais de « libre » figé)', () => {
  const availability = new Map([['P0A', { s: 'o', t: NOW.getTime() - 10 * 60_000 }]]);
  const stations = [{ id: 'FR:S0', av: { f: 2 } }, { id: 'FR:S1', av: { f: 1 } }, { id: 'FR:X', name: 'inconnue' }];
  const r = applyAvailability(stations, { 'FR:S0': ['P0A', 'P0B'], 'FR:S1': ['P1'] }, availability, NOW.getTime());
  assert.deepEqual(r.stations[0].av, { f: 0, o: 1, x: 0, u: 0, t: new Date(NOW.getTime() - 10 * 60_000).toISOString() });
  assert.equal('av' in r.stations[1], false);
  assert.deepEqual(r.stations[2], { id: 'FR:X', name: 'inconnue' });
  assert.equal(r.withAvailability, 1);
  assert.equal(r.known, 2);
});

test('disponibilité seule : tuiles réécrites, lastUpdate du statique conservé, availabilityAt avancé', async () => {
  publish({ lastUpdate: '2026-12-09T03:30:00.000Z' });
  const r = await runEvAvailability({
    cfg, log: silent, now: NOW,
    fetchDynamic: async () => [row('P0A', 'libre', minutesAgo(5)), row('P0B', 'occupe', minutesAgo(20)), row('P1', 'libre', minutesAgo(400))],
  });
  assert.equal(r.status, 'ok');
  const index = readJson(join(frDir(), 'index.json'));
  assert.equal(index.lastUpdate, '2026-12-09T03:30:00.000Z');
  assert.equal(index.availabilityAt, NOW.toISOString());
  assert.equal(index.stats.withAvailability, 1);
  const paris = readJson(join(frDir(), '48_2.json'))[0];
  assert.deepEqual([paris.av.f, paris.av.o], [1, 1]);
  assert.equal('av' in readJson(join(frDir(), '45_4.json'))[0], false, 'relevé de 400 min ignoré → av retiré');
  assert.ok(existsSync(join(frDir(), 'points.json')), 'points.json conservé pour le run suivant');
});

test('disponibilité seule : dynamique indisponible → rien n\'est réécrit, pas de déploiement', async () => {
  publish();
  const before = readFileSync(join(frDir(), '48_2.json'), 'utf8');
  const r = await runEvAvailability({ cfg, log: silent, now: NOW, fetchDynamic: async () => { throw new Error('HTTP 502'); } });
  assert.equal(r.status, 'failed');
  assert.equal(readFileSync(join(frDir(), '48_2.json'), 'utf8'), before);
});

test('disponibilité seule : état inutilisable → statique complet demandé', async () => {
  const never = async () => { throw new Error('must not download'); };
  // Nothing published (first run).
  assert.equal((await runEvAvailability({ cfg, log: silent, now: NOW, fetchDynamic: never })).status, 'needs-static');
  // points.json missing (publication from before v2).
  publish({ points: null });
  assert.match((await runEvAvailability({ cfg, log: silent, now: NOW, fetchDynamic: never })).reason, /points\.json/);
  // Daily static run missed.
  publish({ lastUpdate: new Date(NOW.getTime() - STATIC_MAX_AGE_MS - 60_000).toISOString() });
  assert.match((await runEvAvailability({ cfg, log: silent, now: NOW, fetchDynamic: never })).reason, /old/);
  // Mapping no longer matches the published ids.
  publish({ points: { 'FR:OTHER': ['P9'] } });
  const r = await runEvAvailability({ cfg, log: silent, now: NOW, fetchDynamic: async () => [row('P9', 'libre', minutesAgo(1))] });
  assert.equal(r.status, 'needs-static');
  assert.match(r.reason, /0\/2/);
});
