import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module loaded through Node's type stripping (runtime imports carry .ts).
import { cheapestStationId, priceStations, sortStations } from '../../src/lib/stationList.ts';

// Antony (mairie) — the place of the report of 12/12/2026.
const ANTONY = { lat: 48.7543, lng: 2.2976 };
const st = (id, lat, lng, gazole, extra = {}) => ({
  id, lat, lng, addr: '', city: '', cp: '', fuels: gazole === null ? {} : { Gazole: { p: gazole, d: '2026-12-12T08:00:00Z' } }, ...extra,
});
const opts = (o = {}) => ({ fuel: 'Gazole', brands: new Set(), h24Only: false, origin: ANTONY, radiusKm: 10, ...o });

test('rapport du 12/12 : la station à 1,823 € dans les 10 km gagne sur 1,872 €, même hors de la vue', () => {
  // ~0,6 km du centre (dans une vue mobile) et ~7 km (hors vue, dans le rayon).
  const inView = st(1, 48.7580, 2.3040, 1.872);
  const offScreen = st(2, 48.8150, 2.3000, 1.823);
  const priced = priceStations([inView, offScreen], opts());
  assert.deepEqual(priced.map((p) => p.station.id), [2, 1]);
  assert.equal(cheapestStationId(priced), 2);
  assert.ok(priced[0].distance > 6 && priced[0].distance < 8, `distance ${priced[0].distance}`);
});

test('le rayon est un vrai rayon : au-delà de 10 km la station est exclue (même moins chère)', () => {
  const far = st(3, 48.8600, 2.2976, 1.5); // ~11,8 km au nord
  const near = st(4, 48.7600, 2.2976, 1.9);
  const priced = priceStations([far, near], opts());
  assert.deepEqual(priced.map((p) => p.station.id), [4]);
  assert.equal(cheapestStationId(priced), 4);
  assert.deepEqual(priceStations([far, near], opts({ radiusKm: 15 })).map((p) => p.station.id), [3, 4]);
});

test('filtres : carburant absent, marque, 24/7 ; prix illisible ignoré', () => {
  const a = st(5, 48.755, 2.298, 1.8, { brand: 'Total' });
  const b = st(6, 48.756, 2.299, 1.7, { brand: 'Esso', h24: true });
  const noFuel = st(7, 48.757, 2.297, null);
  const nan = st(8, 48.757, 2.297, Number.NaN);
  assert.deepEqual(priceStations([a, b, noFuel, nan], opts()).map((p) => p.station.id), [6, 5]);
  assert.deepEqual(priceStations([a, b], opts({ brands: new Set(['Total']) })).map((p) => p.station.id), [5]);
  assert.deepEqual(priceStations([a, b], opts({ h24Only: true })).map((p) => p.station.id), [6]);
});

test('égalité de prix : la plus proche est « moins chère » ; liste vide → null', () => {
  const farther = st(9, 48.79, 2.2976, 1.8);
  const closer = st(10, 48.76, 2.2976, 1.8);
  const priced = priceStations([farther, closer], opts());
  assert.equal(cheapestStationId(priced), 10);
  assert.equal(cheapestStationId([]), null);
  assert.deepEqual(priceStations([], opts()), []);
});

test('tri par distance : même ensemble, ordre différent, moins cher inchangé', () => {
  const s = [st(11, 48.80, 2.2976, 1.70), st(12, 48.755, 2.2976, 1.95), st(13, 48.77, 2.2976, 1.80)];
  const priced = priceStations(s, opts());
  const byDistance = sortStations(priced, 'distance');
  assert.deepEqual(byDistance.map((p) => p.station.id), [12, 13, 11]);
  assert.deepEqual(sortStations(byDistance, 'price').map((p) => p.station.id), [11, 13, 12]);
  assert.equal(cheapestStationId(byDistance), 11);
  // Couleurs calculées sur l'ensemble du rayon : extrêmes différents.
  assert.notEqual(priced[0].color, priced[2].color);
});
