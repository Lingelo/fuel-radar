import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calendarDaysAgo, isDateOnly, localDay } from '../../src/lib/dayLabel.ts';
import { banToResults, rankFrenchResults } from '../../src/lib/geocode.ts';
import { fuelPriceColor, fuelReferencePrices } from '../../src/lib/stationList.ts';
import { getPriceColor } from '../../src/lib/priceColor.ts';

// ─── Dates sans heure ───────────────────────────────────

test('date sans heure : jours calendaires locaux, jamais des heures', () => {
  const now = new Date(2026, 11, 13, 22, 0); // 13/12 22:00 locale : « il y a 22 h » pour 2026-12-13 avant
  assert.equal(isDateOnly('2026-12-13'), true);
  assert.equal(isDateOnly('2026-12-13T08:00:00Z'), false);
  assert.equal(calendarDaysAgo('2026-12-13', now), 0, 'aujourd\'hui');
  assert.equal(calendarDaysAgo('2026-12-12', now), 1, 'hier');
  assert.equal(calendarDaysAgo('2026-12-08', now), 5);
  assert.equal(calendarDaysAgo('2026-12-13', new Date(2026, 11, 13, 0, 5)), 0, 'juste après minuit');
  assert.equal(calendarDaysAgo('2026-03-28', new Date(2026, 2, 30, 12)), 2, 'passage à l\'heure d\'été');
  assert.equal(calendarDaysAgo('2026-12-14', now), -1, 'futur');
  assert.equal(calendarDaysAgo('2026-02-30', now), null, 'date impossible');
  assert.equal(calendarDaysAgo('2026-12-13T08:00:00Z', now), null, 'instant : géré ailleurs');
  assert.equal(localDay('2026-12-08')?.getDate(), 8);
});

// ─── Couleur d'un carburant ─────────────────────────────

test('fiche espagnole : le gazole le moins cher du coin est vert, même s\'il coûte plus que le SP95', () => {
  // Arbo (Pontevedra), prix du 12/12/2026 : gazole 1,698 > SP95 1,496 dans la même station.
  const origin = { lat: 42.111722, lng: -8.300528 };
  const st = (id, lat, lng, gazole, sp95) => ({ id, lat, lng, addr: '', city: '', cp: '', fuels: { Gazole: { p: gazole, d: '2026-12-12' }, SP95: { p: sp95, d: '2026-12-12' } } });
  const around = [
    st(1, 42.111722, -8.300528, 1.698, 1.496),
    st(2, 42.105444, -8.322472, 1.698, 1.496),
    st(3, 42.16675, -8.272528, 1.689, 1.489),
    st(4, 42.207083, -8.267611, 1.765, 1.519),
    st(5, 42.137472, -8.186667, 1.699, 1.499),
  ];
  const refs = fuelReferencePrices(around, 'Gazole', origin, 15);
  assert.deepEqual(refs.sort(), [1.689, 1.698, 1.698, 1.699, 1.765]);
  const cheapest = fuelPriceColor(1.689, refs);
  assert.equal(cheapest, getPriceColor(0, 0, 1), 'le moins cher du coin : vert');
  assert.notEqual(fuelPriceColor(1.765, refs), cheapest);
  // L'ancienne règle comparait les carburants de la station : gazole = le plus cher → rouge.
  assert.equal(getPriceColor(1.698, 1.496, 1.698), getPriceColor(1, 0, 1));
});

test('couleur neutre sans référence (moins de 2 prix du même carburant) ; hors rayon ignoré', () => {
  assert.equal(fuelPriceColor(1.7, []), null);
  assert.equal(fuelPriceColor(1.7, [1.7]), null);
  const far = { id: 9, lat: 43, lng: -8.3, addr: '', city: '', cp: '', fuels: { Gazole: { p: 1.5, d: '2026-12-12' } } };
  assert.deepEqual(fuelReferencePrices([far], 'Gazole', { lat: 42.11, lng: -8.3 }, 10), []);
  assert.deepEqual(fuelReferencePrices([far], 'SP98', { lat: 43, lng: -8.3 }, 10), [], 'carburant absent');
});

// ─── Recherche « Antony » ───────────────────────────────

const BAN_ANTONY = JSON.parse(readFileSync(new URL('./fixtures/ban-search-antony-2026-12-13.json', import.meta.url), 'utf8'));

test('recherche « Antony » (réponse BAN réelle du 13/12/2026) : la commune passe devant la voie du Maine-et-Loire', () => {
  const raw = banToResults(BAN_ANTONY);
  assert.equal(raw[0].kind, 'street', 'ordre BAN : la voie de Beaupréau d\'abord');
  assert.match(raw[0].label, /49510/);
  const ranked = rankFrenchResults(raw, 'antony ');
  assert.equal(ranked[0].kind, 'municipality');
  assert.equal(ranked[0].postcode, '92160');
  assert.equal(ranked[0].population, 64263);
  assert.equal(ranked.length, raw.length, 'aucun résultat perdu');
  assert.deepEqual(ranked.slice(1).map((r) => r.label), raw.filter((r) => r !== ranked[0]).map((r) => r.label), 'reste dans l\'ordre BAN');
});

test('classement : plusieurs communes homonymes par population ; requête d\'adresse inchangée', () => {
  const town = (name, population, postcode) => ({ label: `${name} ${postcode}`, city: name, name, postcode, kind: 'municipality', population, lat: 0, lng: 0 });
  const street = { label: 'Rue de Lyon', city: 'Paris', name: 'Rue de Lyon', postcode: '75012', kind: 'street', lat: 0, lng: 0 };
  const ranked = rankFrenchResults([street, town('Lyon', 500, '00000'), town('Lyon', 520000, '69001')], 'Lyon');
  assert.deepEqual(ranked.map((r) => r.postcode), ['69001', '00000', '75012']);
  const addr = [street, town('Lyon', 520000, '69001')];
  assert.deepEqual(rankFrenchResults(addr, 'rue de lyon'), addr, 'pas une commune : ordre BAN');
  assert.deepEqual(rankFrenchResults([], 'Antony'), []);
  assert.equal(rankFrenchResults([town('Évry', 1, '91000')], 'evry')[0].name, 'Évry', 'accents ignorés');
});
