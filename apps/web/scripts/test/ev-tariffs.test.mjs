import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readCsvFile } from '../lib/csv.mjs';
import { createFranceBuilder, applyAvailability } from '../lib/ev-france.mjs';
import { evStats, isValidStationPrice, validateEvCountry } from '../lib/ev-model.mjs';

// Real rows (all columns) of 13 fast stations extracted from the deduplicated
// IRVE file downloaded on 10/12/2026 (SPEC.md v5).
const FIXTURE = fileURLToPath(new URL('./fixtures/fr-irve-tarifs.csv', import.meta.url));
const NOW = Date.parse('2026-12-10T12:00:00Z');
// Within a year of the QoWatt / Milence / EKLEO declarations (2025): what they
// would publish if they were still fresh.
const NOW_2025 = Date.parse('2025-09-01T12:00:00Z');

async function build(now) {
  const b = createFranceBuilder();
  await readCsvFile(FIXTURE, b.add);
  const res = b.finish({ now });
  return { ...res, get: (id) => res.stations.find((s) => s.id === `FR:${id}`) };
}

test('Allego : un prix par puissance → paliers, jamais une fourchette', async () => {
  const { get, stats } = await build(NOW);
  assert.deepEqual(get('FRALLPEVCARSHRVIL').tar, { d: '2026-03-05', t: [{ kw: [150], e: 0.49 }, { kw: [300], e: 0.59 }] });
  assert.deepEqual(get('FRALLPEVCARSKLPAU').tar, { d: '2026-03-05', t: [{ kw: [50], e: 0.49 }, { kw: [150, 250], e: 0.59 }] });
  assert.equal(get('FRALLPEVCARSHRVIL').price, undefined, 'jamais price et tar ensemble');
  assert.equal(stats.price.tiered, 2);
});

test('rejets réels : machine HT non dit, nombre nu, JSON, montant non qualifié, conditions', async () => {
  const { get, stats } = await build(NOW);
  for (const id of ['FRECHPCRNXY', 'FRDRVPLMNW', 'FRDRVPCRFMKT293001', 'FRS85P85004001', 'FRBFCPVDXZW', 'FR190P190001SPE24ABB36012']) {
    const s = get(id);
    assert.equal(s.price, undefined, id);
    assert.equal(s.tar, undefined, id);
  }
  // + QoWatt « parking gratuit puis… » : rejeté avant même le contrôle de date.
  assert.deepEqual(stats.price.reasons, { 'machine-grid': 2, 'vat-unclear': 2, json: 1, unrecognised: 1, conditional: 1 });
});

test('déclarations de plus de 365 jours : aucun prix, même bien formées', async () => {
  const { get, stats } = await build(NOW);
  for (const id of ['FRQWTP79079000001', 'FRMILP000003', 'FREKLPMLSL', 'FRS68E93317']) assert.equal(get(id).price ?? get(id).tar, undefined, id);
  assert.equal(get('FRQWTP646754').price ?? get('FRQWTP646754').tar, undefined, 'parking conditionnel');
  assert.equal(stats.price.stale, 4);
  assert.equal(stats.price.priced, 2, 'seulement les deux Allego');
});

test('composantes et « e » : publiées quand la déclaration a moins d’un an', async () => {
  const { get } = await build(NOW_2025);
  assert.deepEqual(get('FRQWTP79079000001').tar, { d: '2025-08-13', t: [{ e: 0.39, s: 1 }] }, 'énergie + session');
  assert.deepEqual(get('FRMILP000003').price, { v: 0.399, u: 'kWh', d: '2025-04-18' }, 'forme simple inchangée');
  assert.deepEqual(get('FREKLPMLSL').price, { v: 1, u: 'kWh', d: '2025-03-02' });
  assert.equal(get('FRQWTP646754').price ?? get('FRQWTP646754').tar, undefined, 'parking conditionnel : toujours rejeté');
});

test('même puissance, deux prix → rejet (pas de paliers devinés)', () => {
  const b = createFranceBuilder();
  const row = (pdc, kw, tarif) => ({ id_station_itinerance: 'FRXXXP1', id_pdc_itinerance: pdc, puissance_nominale: kw, consolidated_latitude: '45', consolidated_longitude: '4', tarification: tarif, date_maj: '2026-11-01', nom_operateur: 'X' });
  b.add(row('FRXXXE1', '150', '0,49 €/kWh'));
  b.add(row('FRXXXE2', '300', '0,59 €/kWh'));
  b.add(row('FRXXXE3', '150', '0,59 €/kWh'));
  const { stations, stats } = b.finish({ now: NOW });
  assert.equal(stations[0].price ?? stations[0].tar, undefined);
  assert.equal(stats.price.inconsistent, 1);
});

test('points sans tarif à une autre puissance → palier étiqueté + « non publié », jamais un prix de station', () => {
  const b = createFranceBuilder();
  const row = (pdc, kw, tarif) => ({ id_station_itinerance: 'FRLDLX1', id_pdc_itinerance: pdc, puissance_nominale: kw, consolidated_latitude: '45', consolidated_longitude: '4', tarification: tarif, date_maj: '2025-12-11', nom_operateur: 'LIDL' });
  b.add(row('FRLDLE1', '120', '0,39€ / kWh'));
  b.add(row('FRLDLE2', '50', ''));
  b.add(row('FRLDLE3', '120', '')); // même puissance qu'un point tarifé : pas listé
  const { stations, stats } = b.finish({ now: NOW });
  assert.equal(stations[0].price, undefined);
  assert.deepEqual(stations[0].tar, { d: '2025-12-11', t: [{ kw: [120], e: 0.39 }], x: [50] });
  assert.equal(stats.price.partial, 1);
  assert.equal(isValidStationPrice(stations[0]), true);
  assert.equal(isValidStationPrice({ tar: { d: '2025-12-11', t: [{ e: 0.39 }], x: [50] } }), false, 'x sans palier étiqueté');
  assert.equal(isValidStationPrice({ tar: { d: '2025-12-11', t: [{ kw: [120], e: 0.39 }], x: [] } }), false);
});

test('validation : les deux formes vérifiées (unités, plages, date, paliers)', () => {
  const ok = [
    {},
    { price: { v: 0.49, u: 'kWh', d: '2026-03-05' } },
    { tar: { d: '2026-03-05', t: [{ e: 0.39, s: 1 }] } },
    { tar: { d: '2026-03-05', t: [{ kw: [150], e: 0.49 }, { kw: [300], e: 0.59 }] } },
  ];
  const bad = [
    { price: { v: 0.49, u: 'kW', d: '2026-03-05' } },
    { price: { v: 4.9, u: 'kWh', d: '2026-03-05' } },
    { price: { u: 'kWh', d: '2026-03-05' } },
    { price: { v: 0.49, u: 'kWh' } },
    { price: { v: 0.49, u: 'kWh', d: '2026-03-05' }, tar: { d: '2026-03-05', t: [{ e: 0.49 }] } },
    { tar: { d: '2026-03-05', t: [] } },
    { tar: { d: '2026-03-05', t: [{ s: 1 }] } },
    { tar: { d: '2026-03-05', t: [{ e: 0.39, s: 50 }] } },
    { tar: { d: '2026-03-05', t: [{ e: 0.49 }, { kw: [300], e: 0.59 }] } },
    { tar: { d: '2026-03-05', t: [{ kw: [], e: 0.49 }] } },
    { tar: { t: [{ e: 0.49 }] } },
  ];
  for (const s of ok) assert.equal(isValidStationPrice(s), true, JSON.stringify(s));
  for (const s of bad) assert.equal(isValidStationPrice(s), false, JSON.stringify(s));
  const many = Array.from({ length: 6000 }, (_, i) => ({ id: `FR:${i}`, lat: 46, lng: 2, kw: 150, n: 2 }));
  assert.equal(validateEvCountry('FR', [...many, { id: 'FR:t', lat: 46, lng: 2, kw: 300, n: 6, tar: ok[3].tar }]).ok, true);
  assert.equal(validateEvCountry('FR', [...many, { id: 'FR:t', lat: 46, lng: 2, kw: 300, n: 6, ...bad[6] }]).ok, false, 'tuile invalide → repli');
});

test('stats : withPrice compte price et tar ; applyAvailability conserve tar', async () => {
  const { stations } = await build(NOW);
  assert.equal(evStats(stations).withPrice, 2);
  const allego = stations.find((s) => s.id === 'FR:FRALLPEVCARSHRVIL');
  const av = new Map([['FRALLEPEVCARSHRVIL1', { s: 'f', t: NOW }]]);
  const { stations: out } = applyAvailability([allego], { [allego.id]: ['FRALLEPEVCARSHRVIL1'] }, av, NOW);
  assert.deepEqual(out[0].tar, allego.tar);
  assert.equal(out[0].av.f, 1);
});
