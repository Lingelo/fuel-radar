import { test } from 'node:test';
import assert from 'node:assert/strict';
// Pure module, loaded through Node's type stripping.
import { lookupStation } from '../../src/lib/stationLookup.ts';

/*
 * Station page (SPEC R4): « Station introuvable » only when every file that
 * could hold the station was really read.
 */
const st = (id, p = 1.5) => ({ id, lat: 48.8, lng: 2.3, addr: '', city: 'Paris', cp: '75001', fuels: { Gazole: { p, d: '2026-12-22' } } });
const ok = (...stations) => ({ status: 'ok', stations });
const failed = { status: 'error', cached: null };
const copy = (...stations) => ({ status: 'error', cached: stations });
const absent = { status: 'absent' };

/** Lookup over scripted files; `asked` lists the files read, in order. */
async function lookup(id, { loaded = [], index = 'ok', files = {} }) {
  const asked = [];
  const result = await lookupStation(id, {
    loaded,
    zones: async () => ({ index, keys: Object.keys(files) }),
    read: async (key) => {
      asked.push(key);
      return files[key] ?? failed;
    },
  });
  return { ...result, asked };
}

test('trouvée dans un fichier lu : complète, avec ses voisines ; la recherche s’arrête là', async () => {
  const r = await lookup(2, { files: { 'A-75': ok(st(1)), 'A-92': ok(st(2), st(3)), 'A-93': ok() } });
  assert.equal(r.outcome, 'ok');
  assert.equal(r.station.id, 2);
  assert.equal(r.key, 'A-92');
  assert.deepEqual(r.neighbours.map((s) => s.id), [2, 3]);
  assert.deepEqual(r.asked, ['A-75', 'A-92']);
});

test('introuvable : tous les fichiers ont été lus ou n’existent pas', async () => {
  const r = await lookup(9, { files: { 'A-75': ok(st(1)), 'A-92': absent } });
  assert.deepEqual([r.station, r.key, r.outcome], [null, null, 'ok']);
});

test('non trouvée alors qu’un fichier a échoué : échec, pas « introuvable »', async () => {
  const r = await lookup(9, { files: { 'A-75': ok(st(1)), 'A-92': failed } });
  assert.deepEqual([r.station, r.outcome], [null, 'failed']);
});

test('non trouvée dans une ancienne copie : échec, la station peut être plus récente que la copie', async () => {
  const r = await lookup(9, { files: { 'A-75': copy(st(1)) } });
  assert.deepEqual([r.station, r.outcome], [null, 'failed']);
});

test('non trouvée sans index, ou avec un index pris d’une copie : échec', async () => {
  for (const index of ['failed', 'copy']) {
    const r = await lookup(9, { index, files: { 'A-75': ok(st(1)) } });
    assert.deepEqual([r.station, r.outcome], [null, 'failed'], index);
  }
});

test('trouvée malgré un autre fichier en échec : complète', async () => {
  const r = await lookup(2, { index: 'failed', files: { 'A-75': failed, 'A-92': ok(st(2)) } });
  assert.deepEqual([r.station.id, r.outcome], [2, 'ok']);
});

test('trouvée dans une copie : derniers prix connus', async () => {
  const r = await lookup(2, { files: { 'A-92': copy(st(2, 1.4)) } });
  assert.deepEqual([r.station.fuels.Gazole.p, r.outcome], [1.4, 'stale']);
});

test('déjà en mémoire : son fichier est relu, sans chercher ailleurs', async () => {
  const loaded = [['ES-20', [st(7, 1.4)]]];
  const fresh = await lookup(7, { loaded, files: { 'ES-20': ok(st(7, 1.5)), 'A-75': ok() } });
  assert.deepEqual([fresh.station.fuels.Gazole.p, fresh.key, fresh.outcome, fresh.asked], [1.5, 'ES-20', 'ok', ['ES-20']]);
  const outage = await lookup(7, { loaded, files: { 'ES-20': copy(st(7, 1.4)) } });
  assert.deepEqual([outage.station.fuels.Gazole.p, outage.outcome], [1.4, 'stale']);
});

test('déjà en mémoire mais retirée du fichier relu : la station en mémoire reste affichée', async () => {
  const r = await lookup(7, { loaded: [['ES-20', [st(7)]]], files: { 'ES-20': ok(st(8)) } });
  assert.deepEqual([r.station.id, r.outcome], [7, 'ok']);
});
