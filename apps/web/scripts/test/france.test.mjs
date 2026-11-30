import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getDepartment, groupByDepartment, parseFranceLines } from '../lib/france.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/fr-instantane.xml', import.meta.url));
const NOW = new Date('2026-11-30T12:00:00Z');

async function parseFixture() {
  const lines = createInterface({ input: createReadStream(FIXTURE, { encoding: 'latin1' }), crlfDelay: Infinity });
  return parseFranceLines(lines, { now: NOW });
}

test('parse les stations réelles avec coordonnées, adresse latin1 et prix', async () => {
  const { stations } = await parseFixture();
  const s = stations.get(5100009);
  assert.ok(s, 'station 5100009 présente');
  assert.equal(s.city, 'Montgenèvre');
  assert.equal(s.cp, '05100');
  assert.equal(s.lat, 44.934);
  assert.equal(s.lng, 6.733);
  assert.equal(s.h24, true);
  assert.deepEqual(s.fuels.Gazole, { p: 2.09, d: '2026-11-27' });
  assert.ok(s.services.includes('Bornes électriques'));
});

test('autoroute FR : pop="A" uniquement, pas le texte de l’adresse', async () => {
  const { stations } = await parseFixture();
  assert.equal(stations.get(18200011).hw, true);
  // Adresse mentionnant une autoroute mais classée route (pop="R").
  assert.equal(stations.get(24400005).hw, false);
});

test('station sans aucun prix (fermée de fait) exclue', async () => {
  const { stations, stats } = await parseFixture();
  assert.equal(stations.has(69700002), false);
  assert.ok(stats.withoutPrice >= 1);
});

test('prix manquant ou aberrant écarté ligne à ligne et compté', async () => {
  const { stations, stats } = await parseFixture();
  const s = stations.get(99000001);
  assert.deepEqual(Object.keys(s.fuels), ['E10']);
  assert.equal(stats.rejectedPrices, 2);
  for (const st of stations.values()) {
    for (const f of Object.values(st.fuels)) assert.ok(Number.isFinite(f.p));
  }
});

test('fermeture définitive commencée : station exclue ; temporaire terminée : gardée', async () => {
  const { stations, stats } = await parseFixture();
  assert.equal(stations.has(99000002), false);
  assert.equal(stations.has(99000003), true);
  assert.equal(stats.closed, 1);
});

test('rupture en cours : carburant retiré ; rupture terminée : carburant gardé', async () => {
  const { stations, stats } = await parseFixture();
  assert.deepEqual(Object.keys(stations.get(99000004).fuels), ['SP98']);
  // Rupture sur l'unique carburant : plus de prix, station exclue.
  assert.equal(stations.has(99000005), false);
  assert.equal(stats.outOfStock, 2);
});

test('getDepartment : Corse 2A/2B, DOM sur 3 chiffres, métropole sur 2', () => {
  assert.equal(getDepartment('20137'), '2A');
  assert.equal(getDepartment('20200'), '2B');
  assert.equal(getDepartment('97400'), '974');
  assert.equal(getDepartment('05100'), '05');
});

test('groupByDepartment applique les marques et garde les attributs optionnels', async () => {
  const { stations } = await parseFixture();
  const groups = groupByDepartment(stations, new Map([[18200011, 'TotalEnergies']]));
  const hw = groups['18'].find((s) => s.id === 18200011);
  assert.equal(hw.brand, 'TotalEnergies');
  assert.equal(hw.hw, true);
  assert.ok(groups['2A'] && groups['2B']);
  const plain = groups['24'].find((s) => s.id === 24400005);
  assert.equal('hw' in plain, false);
});
