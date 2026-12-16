import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIT_NEAREST, nearestFitBox } from '../../src/lib/mapFit.ts';
import { haversineKm } from '../../src/lib/distance.ts';

// Melgaço (PT), point returned by Photon for « Melgaço » on 13/12/2026, and
// the stations published online that day (coordinates from the live files).
const MELGACO = { lat: 42.1130412, lng: -8.2593422 };
const AROUND = [
  { name: 'Avia Arbo (ES, 12/12)', lat: 42.111722, lng: -8.300528 },
  { name: 'Repsol Arbo (ES, 12/12)', lat: 42.105444, lng: -8.322472 },
  { name: 'E.S. Valeixe (ES, 12/12)', lat: 42.16675, lng: -8.272528 },
  { name: 'Galp Pontebarxas (ES, 12/12)', lat: 42.137472, lng: -8.186667 },
  { name: 'Freitas Alcobaça (PT, 08/12)', lat: 42.05189, lng: -8.194456 },
];
const inBox = (b, p) => p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;

test('Melgaço : le cadrage contient la position et les 3 stations les plus proches', () => {
  const box = nearestFitBox(MELGACO, AROUND);
  assert.ok(box);
  assert.ok(inBox(box, MELGACO), 'position');
  for (const p of AROUND.slice(0, 3)) assert.ok(inBox(box, p), p.name);
  assert.equal(FIT_NEAREST, 3);
  // Constat du rapport : à zoom 13, un mobile couvre ≈ ±2,6 km ; la 3e station
  // est au-delà, donc la vue par défaut était vide.
  const third = AROUND.map((p) => haversineKm(MELGACO.lat, MELGACO.lng, p.lat, p.lng)).sort((a, b) => a - b)[2];
  assert.ok(third > 2.6, `3e station à ${third.toFixed(1)} km`);
});

test('ordre des points indifférent ; k borne le cadrage', () => {
  const shuffled = [...AROUND].reverse();
  assert.deepEqual(nearestFitBox(MELGACO, shuffled), nearestFitBox(MELGACO, AROUND));
  const one = nearestFitBox(MELGACO, AROUND, 1);
  assert.ok(inBox(one, AROUND[0]));
  assert.ok(!inBox(one, AROUND[4]), 'Alcobaça (8,8 km) hors du cadrage à 1 station');
});

test('aucun point (ou coordonnées illisibles) : pas de cadrage', () => {
  assert.equal(nearestFitBox(MELGACO, []), null);
  assert.equal(nearestFitBox(MELGACO, [{ lat: Number.NaN, lng: 1 }]), null);
  assert.equal(nearestFitBox(MELGACO, AROUND, 0), null);
});
