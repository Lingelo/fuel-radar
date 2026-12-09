import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatexSplitter, createSpainBuilder, readDatexFile, spanishCity, spanishHours } from '../lib/ev-spain.mjs';
import { buildPortugalStations, osmStation, parseOsmOutput } from '../lib/ev-osm.mjs';

const fixturePath = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

// ─── Espagne (DATEX II DGT, extrait réel du 09/12/2026) ──

async function spain() {
  const b = createSpainBuilder();
  await readDatexFile(fixturePath('es-datex.xml'), b.addBlock);
  return b.finish();
}

test('ES : sites rapides lus en flux, site lent écarté, W → kW', async () => {
  const { stations, stats } = await spain();
  assert.equal(stats.sites, 6);
  assert.equal(stats.slow, 1);
  assert.deepEqual(stations.map((s) => s.id), ['ES:2024006380', 'ES:2023002088', 'ES:2024000021', 'ES:2023002773', 'ES:2023002118']);
  const porsche = stations.find((s) => s.id === 'ES:2023002088');
  assert.equal(porsche.kw, 350, '350000.0 W');
  assert.deepEqual(porsche.c, ['ccs']);
  assert.equal(porsche.price, undefined, 'pas de tarif dans le flux');
  assert.equal(porsche.av, undefined, 'pas de disponibilité dans le flux');
});

test('ES : Tesla repéré par l’opérateur, prises et nombre de points', async () => {
  const { stations } = await spain();
  const tesla = stations.find((s) => s.id === 'ES:2024006380');
  assert.equal(tesla.tesla, true);
  assert.equal(tesla.op, 'Tesla Spain SLU');
  assert.equal(tesla.kw, 250);
  assert.equal(tesla.n, 16);
  assert.equal(tesla.city, "L'Aldea");
});

test('ES : entités XML décodées, Canaries gardées', async () => {
  const { stations } = await spain();
  assert.equal(stations.find((s) => s.id === 'ES:2023002773').addr, 'B&B Hotel Madrid Alcorcon - C. Industrias'); // virgule finale de la source retirée (tidyText)
  const canarias = stations.find((s) => s.id === 'ES:2023002118');
  assert.equal(canarias.city, 'Las Palmas de Gran Canaria');
  assert.ok(canarias.lat < 29);
});

test('ES : horaires réordonnés et regroupés, sept jours complets = 24/7', () => {
  assert.equal(spanishHours('Jueves (08:30 - 17:30) Lunes (00:00 - 23:59) Martes (08:30 - 17:30) Miercoles (08:30 - 17:30) Viernes (08:30 - 17:30) Sabado (08:30 - 17:30) Domingo (00:00 - 23:59) '), 'Mo 00:00-23:59, Tu-Sa 08:30-17:30, Su 00:00-23:59');
  assert.equal(spanishHours('Lunes (00:00 - 23:59) Martes (00:00 - 23:59) Miércoles (00:00 - 23:59) Jueves (00:00 - 23:59) Viernes (00:00 - 23:59) Sábado (00:00 - 23:59) Domingo (00:00 - 23:59)'), '24/7');
  assert.equal(spanishHours('Lunes (08:00 - 14:00)'), 'Mo 08:00-14:00');
  assert.equal(spanishCity('Aldea, L\''), "L'Aldea");
  assert.equal(spanishCity('Madrid'), 'Madrid');
});

test('ES : flux tronqué = erreur (le pays garde sa dernière publication)', () => {
  const s = createDatexSplitter(() => {});
  s.push('<d2:payload><egi:energyInfrastructureSite id="1"><fac:name>');
  assert.throws(() => s.end(), /truncated/);
  const ok = createDatexSplitter(() => {});
  ok.push('<d2:payload><egi:energyInfrastructureTable></egi:energyInfrastructureTable></d2:payload>\n');
  assert.doesNotThrow(() => ok.end());
});

// ─── Portugal (OSM / Overpass, extrait réel du 09/12/2026) ─

const ptPayload = () => JSON.parse(readFileSync(fixturePath('pt-overpass.json'), 'utf8'));

test('PT : seules les bornes à puissance connue ≥ 50 kW sont gardées, le reste compté', () => {
  const { stations, stats } = buildPortugalStations(ptPayload());
  assert.equal(stats.elements, 8);
  assert.deepEqual({ unknownPower: stats.unknownPower, private: stats.private, slow: stats.slow }, { unknownPower: 1, private: 1, slow: 3 });
  assert.deepEqual(stations.map((s) => s.id), ['PT:n5378227421', 'PT:n3697287975', 'PT:n6727503117']);
});

test('PT : Superchargeur Tesla, Galp (prises rapides seulement), puissance de station seule', () => {
  const { stations } = buildPortugalStations(ptPayload());
  const [tesla, galp, blau] = stations;
  assert.equal(tesla.tesla, true);
  assert.equal(tesla.kw, 250);
  assert.equal(tesla.n, 24, '10 Tesla + 14 CCS');
  assert.equal(tesla.h, '24/7');
  assert.equal(galp.kw, 50);
  assert.equal(galp.n, 2, 'Type 2 à 43 kW non compté');
  assert.deepEqual(galp.c, ['ccs', 'chademo']);
  assert.equal(galp.op, 'Galp electric (Galp Power)');
  assert.equal(blau.kw, 50);
  assert.equal(blau.n, 1);
  for (const s of stations) assert.equal(s.price, undefined, 'jamais de prix OSM');
});

test('PT : accès privé écarté même rapide, « customers » = accès restreint', () => {
  const base = { type: 'node', id: 1, lat: 38.7, lon: -9.1, tags: { 'socket:type2_combo': '2', 'socket:type2_combo:output': '150 kW' } };
  assert.deepEqual(osmStation({ ...base, tags: { ...base.tags, access: 'private' } }), { skip: 'private' });
  assert.equal(osmStation({ ...base, tags: { ...base.tags, access: 'customers' } }).station.acc, 'restricted');
  assert.deepEqual(osmStation({ ...base, lat: 43.3, lon: -3.0 }), { skip: 'outOfBounds' }, 'Bilbao hors Portugal');
  assert.equal(osmStation({ type: 'way', id: 9, center: { lat: 38.7, lon: -9.1 }, tags: base.tags }).station.id, 'PT:w9');
});

test('PT : lecture des puissances OSM', () => {
  assert.equal(parseOsmOutput('150 kW'), 150);
  assert.equal(parseOsmOutput('50kW;22 kW'), 50);
  assert.equal(parseOsmOutput('7,4 kW'), 7.4);
  assert.equal(parseOsmOutput('22000 W'), 22);
  assert.equal(parseOsmOutput('fast'), null);
  assert.throws(() => buildPortugalStations({ remark: 'runtime error: timeout' }), /no elements \(runtime error/);
});
