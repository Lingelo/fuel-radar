import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV_DEDUPE_MAX_M, EV_DEDUPE_SAME_POINT_M, dedupeEvStations } from '../../src/lib/evDedupe.ts';

// Records copied from the published FR tiles of 12/12/2026 (coordinates
// shifted only where noted, to set an exact distance).
const M = 1 / 111_195; // degrees of latitude per metre
const at = (s, metresNorth) => ({ ...s, lat: s.lat + metresNorth * M });
const AV = (f, o, x, u, t = '2026-12-12T17:30:00.000Z') => ({ f, o, x, u, t });

const CARREFOUR_LESCAR = { id: 'FR:FRALLPEVCARSLSCAR', lat: 43.3299, lng: -0.4219, op: 'Carrefour Energies', name: 'LESCAR', kw: 150, n: 2, c: ['ccs'], price: { v: 0.49, u: 'kWh', d: '2026-11-02' } };
const CARREFOUR_ALLEGO_LESCAR = { id: 'FR:FREVCP000127', lat: 43.3299, lng: -0.4219, op: 'Carrefour Energies by Allego - Pau Lescar', name: 'Carrefour Energies - Pau Lescar', kw: 150, n: 2, c: ['ccs', 't2'], av: AV(2, 0, 0, 0) };

test('Carrefour (Lescar, 7 m) : un seul site, avec le prix ET la disponibilité', () => {
  const out = dedupeEvStations([CARREFOUR_LESCAR, at(CARREFOUR_ALLEGO_LESCAR, 7)]);
  assert.equal(out.length, 1);
  const [s] = out;
  assert.equal(s.id, 'FR:FREVCP000127', 'survivant : celui qui publie la disponibilité');
  assert.equal(s.name, 'Carrefour Energies - Pau Lescar');
  assert.deepEqual(s.price, CARREFOUR_LESCAR.price);
  assert.deepEqual(s.av, CARREFOUR_ALLEGO_LESCAR.av);
  assert.equal(s.n, 2, 'mêmes points publiés deux fois : pas d\'addition');
  assert.deepEqual(s.c, ['ccs', 't2']);
});

test('Carrefour à 136 m (Saint-Jean-de-Luz) : noms compatibles (« St » = « Saint »)', () => {
  const a = { ...CARREFOUR_LESCAR, id: 'FR:FRALLPEVCARSSTJDL', name: 'SAINT JEAN DE LUZ', n: 4 };
  const b = at({ ...CARREFOUR_ALLEGO_LESCAR, id: 'FR:FREVCP000131', name: 'Carrefour Energies - St Jean de Luz', n: 4 }, 136);
  assert.equal(dedupeEvStations([a, b]).length, 1);
});

const IONITY_OLD = { id: 'FR:FRIONE414700', lat: 43.0, lng: 2.9, op: 'IONITY GMBH', name: 'IONITY Corbières Sud', kw: 350, n: 1 };
const IONITY_NEW = { id: 'FR:FRIOYP13530975', lat: 43.0, lng: 2.9, op: 'IONITY GmbH IONITY Corbières Sud', name: 'IONITY GmbH IONITY Corbières Sud', kw: 350, n: 16, av: AV(10, 4, 1, 1) };

test('Ionity publié deux fois (FRIONE + FRIOYP, 21 m) : fusion, survivant le plus riche', () => {
  const out = dedupeEvStations([IONITY_OLD, at(IONITY_NEW, 21)]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'FR:FRIOYP13530975');
  assert.equal(out[0].n, 16, 'familles d\'ids différentes : max, pas somme');
  assert.deepEqual(out[0].av, IONITY_NEW.av);
});

test('Ionity mal nommé posé au même point (0 m, Tours ↔ Tavel) : fusion malgré les noms', () => {
  const old = { ...IONITY_OLD, id: 'FR:FRIONE101200', name: 'IONITY Tours La Longue Vue' };
  const neu = { ...IONITY_NEW, id: 'FR:FRIOYP13531135', name: 'IONITY GmbH IONITY Tavel Sud', op: 'IONITY GmbH IONITY Tavel Sud' };
  assert.equal(dedupeEvStations([old, neu]).length, 1);
  // … mais à plus de 20 m, des noms différents restent deux sites.
  assert.equal(dedupeEvStations([old, at(neu, EV_DEDUPE_SAME_POINT_M + 5)]).length, 2);
});

test('sens contraires (Hastingues Nord / Sud à 69 m, Village Catalan Est / Ouest à 132 m) : deux sites', () => {
  const nord = { id: 'FR:FRIOYP13531138', lat: 43.5, lng: -1.1, op: 'IONITY GmbH IONITY Hastingues Nord', name: 'IONITY GmbH IONITY Hastingues Nord', kw: 350, n: 14, av: AV(5, 9, 0, 0) };
  const sud = at({ ...nord, id: 'FR:FRIOYP13531177', op: 'IONITY GmbH IONITY Hastingues Sud', name: 'IONITY GmbH IONITY Hastingues Sud' }, 69);
  assert.equal(dedupeEvStations([nord, sud]).length, 2);
  const est = { id: 'FR:FRIONE413100', lat: 42.6, lng: 2.8, op: 'IONITY GMBH', name: 'IONITY Village Catalan Est', kw: 350, n: 1 };
  const ouest = at({ ...est, id: 'FR:FRIONE413200', name: 'IONITY Village Catalan Ouest' }, 132);
  assert.equal(dedupeEvStations([est, ouest]).length, 2);
  // Itinéraire inversé (A64, 107 m) : mêmes mots, autre ordre = autre sens.
  const tb = { id: 'FR:FRPY2P312100023', lat: 43.1, lng: 0.6, op: 'AVIA VOLT COMMINGES TOULOUSE-BAYONNE', name: 'AVIA VOLT COMMINGES TOULOUSE-BAYONNE', kw: 180, n: 9, av: AV(5, 0, 0, 0) };
  const bt = at({ ...tb, id: 'FR:FRPY2P312100024', op: 'AVIA VOLT COMMINGES BAYONNE-TOULOUSE', name: 'AVIA VOLT COMMINGES BAYONNE-TOULOUSE', av: AV(1, 2, 0, 0) }, 107);
  assert.equal(dedupeEvStations([tb, bt]).length, 2);
});

test('Driveco scindé par puissance (même nom, 0 m, même opérateur) : points et relevés additionnés', () => {
  const a = { id: 'FR:FRDRVPAGNX50018306154300', lat: 43.45, lng: -1.45, op: "DRIVECO - Carrefour Market - Saint-Pierre-D'irube", name: "DRIVECO - Carrefour Market - Saint-Pierre-D'irube", kw: 150, n: 4, av: AV(3, 1, 0, 0, '2026-12-12T17:40:00.000Z') };
  const b = { ...a, id: 'FR:FRDRVPAGNX50062734516699', kw: 50, n: 2, av: AV(1, 0, 0, 1, '2026-12-12T16:10:00.000Z') };
  const out = dedupeEvStations([a, b]);
  assert.equal(out.length, 1);
  assert.equal(out[0].n, 6);
  assert.equal(out[0].kw, 150);
  assert.deepEqual(out[0].av, { f: 4, o: 1, x: 0, u: 1, t: '2026-12-12T16:10:00.000Z' }, 'relevé le plus ancien');
});

test('un id par point (Le Plein Tarnais, Castres Mélou) : points additionnés, la fiche « station » FRS81P non comptée', () => {
  const base = { lat: 43.6, lng: 2.22, op: 'Le Plein Tarnais', name: 'CASTRES - Mélou - Route de Toulouse', c: ['ccs'] };
  const points = ['8106500812', '810650081211', '810650081221', '8106500822', '8106500831', '8106500832', '8106500841', '8106500842']
    .map((k, i) => ({ ...base, id: `FR:FRS81E${k}`, kw: 204, n: 1, ...(i < 2 ? { av: AV(1, 0, 0, 0, `2026-12-12T17:0${i}:00.000Z`) } : {}) }));
  const pools = [
    { ...base, id: 'FR:FRS81P81065008', kw: 50, n: 1 },
    { ...base, id: 'FR:FRS81P8106500812', kw: 150.4, n: 2 },
  ];
  const out = dedupeEvStations([...points, ...pools]);
  assert.equal(out.length, 1);
  assert.equal(out[0].n, 8, '8 ids FRS81E à 1 point ; les 3 points FRS81P les recoupent');
  assert.equal(out[0].kw, 204);
  assert.deepEqual(out[0].av, { f: 2, o: 0, x: 0, u: 0, t: '2026-12-12T17:00:00.000Z' }, 'relevés des points comptés additionnés');
});

test('même site publié par deux entités (Eranovum S.L. / France SAS, même famille, même kW) : pas de double compte', () => {
  const sl = { id: 'FR:FRERAP4680531400210219583', lat: 42.52, lng: 2.83, op: 'ERANOVUM E-MOBILITY, S.L.', name: 'ERANOVUM E-MOBILITY, S.L./96', kw: 180, n: 4 };
  const sas = { ...sl, id: 'FR:FRERAP001301', op: 'Eranovum e-Mobility France SAS', name: 'Bricomarché Le Boulou' };
  const out = dedupeEvStations([sl, sas]);
  assert.equal(out.length, 1);
  assert.equal(out[0].n, 4, '4 + 4 au même point et à la même puissance : le plus grand, pas 8');
  // Bump Pouzac : la fiche station et la fiche point, 4 points chacune.
  const st = { id: 'FR:FRBMPP740946P', lat: 43.08, lng: 0.13, op: 'Bump', name: 'Bump - Intermarché - Pouzac -', kw: 240, n: 4 };
  const pt = { ...st, id: 'FR:FRBMPP740946P500146849318200', av: AV(3, 0, 0, 0) };
  const [pouzac] = dedupeEvStations([st, pt]);
  assert.equal(pouzac.n, 4);
  assert.deepEqual(pouzac.av, pt.av);
});

test('bornes numérotées d\'un même opérateur (Sowatt HyperU Rumilly 1/2/3, même famille, même kW) : additionnées', () => {
  const base = { lat: 45.86, lng: 5.94, op: 'SOWATT SOLUTIONS', kw: 360, n: 2, price: { v: 0.45, u: 'kWh', d: '2026-11-02' } };
  const out = dedupeEvStations([1, 2, 3].map((k, i) => ({ ...base, id: `FR:FRSWSE100014998${6 + 2 * i}`, name: `ABB T360 HyperU Rumilly ${k}` })));
  assert.equal(out.length, 1);
  assert.equal(out[0].n, 6);
});

test('aire poids lourds à côté de l\'aire voitures (Vianeo Beaune 126 m, Milence Perpignan 0 m) : deux sites', () => {
  const cars = { id: 'FR:FRVIAP101102', lat: 47.0, lng: 4.85, op: 'ENGIE Vianeo', name: 'ENGIE Vianeo - A6 Beaune Merceuil', kw: 300, n: 17 };
  const trucks = at({ ...cars, id: 'FR:FRVIAP111104', name: 'ENGIE Vianeo Camions - Trucks Only - A6 Beaune Merceuil', kw: 400, n: 4 }, 126);
  assert.equal(dedupeEvStations([cars, trucks]).length, 2);
  const hub = { id: 'FR:FRMILP000039', lat: 42.7, lng: 2.88, op: 'Milence', name: 'Milence Charging Hub Perpignan', kw: 400, n: 1 };
  const truckSt = { ...hub, id: 'FR:FRMILP8809376', op: 'Milence Truck Charging Station Perpignan', name: 'Milence Truck Charging Station Perpignan', n: 6 };
  assert.equal(dedupeEvStations([hub, truckSt]).length, 2, 'même au même point');
  const dardilly = { id: 'FR:FRVIAP152003', lat: 45.8, lng: 4.75, op: 'ENGIE Vianeo', name: 'ENGIE Vianeo - Station multi-énergies Dardilly', kw: 400, n: 10 };
  assert.equal(dedupeEvStations([dardilly, at({ ...dardilly, id: 'FR:FRVIAP152004', name: `${dardilly.name} PL`, n: 2 }, 36)]).length, 2, '« PL » final');
});

test('réseaux différents au même endroit (Ionity, Tesla, Izivia à Pamiers) : jamais fusionnés', () => {
  const ionity = { id: 'FR:FRIOYP13530882', lat: 43.08, lng: 1.62, op: 'IONITY GmbH IONITY Pamiers', name: 'IONITY GmbH IONITY Pamiers', kw: 350, n: 8 };
  const tesla = at({ id: 'FR:FRTSLP33181', lat: 43.08, lng: 1.62, op: 'Tesla', name: 'Verniolle, France', kw: 250, n: 12, tesla: true }, 81);
  const izivia = at({ id: 'FR:FRIZFPFAST292', lat: 43.08, lng: 1.62, op: '1320', name: "IZIVIA FAST - McDonald's - Verniolle", kw: 180, n: 2 }, 109);
  assert.equal(dedupeEvStations([ionity, tesla, izivia]).length, 3);
});

test('deux prix différents, réseau inconnu, au-delà de 150 m : pas de fusion', () => {
  const a = { ...CARREFOUR_LESCAR, price: { v: 0.49, u: 'kWh', d: '2026-11-02' } };
  const b = { ...CARREFOUR_LESCAR, id: 'FR:FRALLPX', name: 'LESCAR', price: { v: 0.59, u: 'kWh', d: '2026-11-02' } };
  assert.equal(dedupeEvStations([a, b]).length, 2, 'prix contradictoires');
  const unknown = { id: 'FR:X1', lat: 45, lng: 5, op: '1234', name: '', kw: 50, n: 1 };
  assert.equal(dedupeEvStations([unknown, { ...unknown, id: 'FR:X2' }]).length, 2, 'réseau non identifié');
  assert.equal(dedupeEvStations([CARREFOUR_LESCAR, at(CARREFOUR_ALLEGO_LESCAR, EV_DEDUPE_MAX_M + 10)]).length, 2);
});

test('ids non AFIREV (registre ES, OSM PT) : jamais fusionnés, même à 3 m', () => {
  const a = { id: 'ES:2024006078', lat: 40.4, lng: -3.7, op: 'ENDESA X WAY, S.L.', name: 'C6E15BCC22GNYBQKXF', kw: 60, n: 2 };
  const b = at({ ...a, id: 'ES:2024006079', name: 'C6E06BCC22FZRNHLVX' }, 3);
  assert.equal(dedupeEvStations([a, b]).length, 2, 'deux bornes du registre = 4 points');
  const p = { id: 'PT:w1551839541', lat: 38.8, lng: -9.1, op: 'Powerdot', name: 'ODV-00067', kw: 200, n: 1 };
  const q = at({ ...p, id: 'PT:w1593530896', name: 'ODV-00066', kw: 150 }, 9);
  assert.equal(dedupeEvStations([p, q]).length, 2);
});

test('ordre conservé, liste vide, stations isolées rendues telles quelles', () => {
  assert.deepEqual(dedupeEvStations([]), []);
  const solo = { id: 'ES:1', lat: 40, lng: -3, op: 'Zunder', name: 'Zunder Madrid', kw: 150, n: 4 };
  const out = dedupeEvStations([solo, CARREFOUR_LESCAR, CARREFOUR_ALLEGO_LESCAR]);
  assert.equal(out[0], solo, 'même objet, non copié');
  assert.equal(out.length, 2);
});
