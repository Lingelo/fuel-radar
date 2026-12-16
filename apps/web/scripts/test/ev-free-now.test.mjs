import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module with type-only imports, loaded through Node's type stripping.
import {
  EV_AVAILABILITY_FRESH_MS,
  EV_FREE_NOW_MAX_AGE_MS,
  evAvailabilityAgeHours,
  evAvailabilityFreshness,
  evFreeNowState,
  isAvailabilityRecent,
  isFreeNow,
} from '../../src/lib/evFreeNow.ts';
import { AVAILABILITY_MAX_AGE_MS } from '../../scripts/lib/ev-france.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const at = (msAgo) => new Date(NOW - msAgo).toISOString();
const st = (av) => ({ id: 'x', lat: 0, lng: 0, kw: 50, ...(av ? { av } : {}) });
const av = (f, msAgo) => ({ f, o: 0, x: 0, u: 0, t: at(msAgo) });

test('isFreeNow : point libre dans un relevé récent seulement', () => {
  assert.equal(isFreeNow(st(av(1, 10 * 60_000)), NOW), true);
  assert.equal(isFreeNow(st(av(0, 10 * 60_000)), NOW), false, 'aucun point libre');
  assert.equal(isFreeNow(st(av(2, EV_FREE_NOW_MAX_AGE_MS + 60_000)), NOW), false, 'relevé trop ancien');
  assert.equal(isFreeNow(st(av(2, -60 * 60_000)), NOW), false, 'relevé daté d\'1 h dans le futur');
  assert.equal(isFreeNow(st(av(2, -2 * 60_000)), NOW), true, 'léger décalage d\'horloge toléré');
  assert.equal(isFreeNow(st({ f: 1, o: 0, x: 0, u: 0, t: 'n/a' }), NOW), false, 'date illisible');
  assert.equal(isFreeNow(st(), NOW), false, 'pas de disponibilité publiée');
});

test('evFreeNowState : none sans donnée, stale si tous les relevés sont trop anciens, ok sinon', () => {
  assert.equal(evFreeNowState([], NOW), 'none');
  assert.equal(evFreeNowState([st(), st()], NOW), 'none', 'Espagne / Portugal');
  const old = av(3, EV_FREE_NOW_MAX_AGE_MS + 60_000);
  assert.equal(evFreeNowState([st(), st(old), st(old)], NOW), 'stale', 'robot en retard');
  // Un relevé récent sans point libre suffit : le filtre fonctionne (il masque tout, à raison).
  assert.equal(evFreeNowState([st(old), st(av(0, 60_000))], NOW), 'ok');
  // Les mêmes données 4 h plus tard deviennent « stale ».
  const fresh = [st(av(1, 30 * 60_000))];
  assert.equal(evFreeNowState(fresh, NOW), 'ok');
  assert.equal(evFreeNowState(fresh, NOW + 4 * 3600_000), 'stale');
});

test('règle unique : le filtre, son état et la fiche utilisent la même borne (SPEC R3)', () => {
  assert.equal(EV_FREE_NOW_MAX_AGE_MS, EV_AVAILABILITY_FRESH_MS);
  // Invariant : coupure du robot (3 h) + intervalle nominal entre deux relevés (1 h).
  assert.equal(EV_AVAILABILITY_FRESH_MS, AVAILABILITY_MAX_AGE_MS + 3600_000);
  for (const age of [0, 30 * 60_000, EV_AVAILABILITY_FRESH_MS, EV_AVAILABILITY_FRESH_MS + 1, 5 * 3600_000]) {
    const s = st(av(2, age));
    const fresh = evAvailabilityFreshness(s, NOW) === 'fresh';
    assert.equal(isAvailabilityRecent(s, NOW), fresh, `âge ${age}`);
    assert.equal(isFreeNow(s, NOW), fresh, `âge ${age}`);
    assert.equal(evFreeNowState([s], NOW), fresh ? 'ok' : 'stale', `âge ${age}`);
  }
});

test('fiche du rapport : « 4 libres » sur un relevé de 5 h n\'est plus présenté comme actuel', () => {
  const s = st({ f: 4, o: 1, x: 0, u: 0, t: at(5 * 3600_000) });
  assert.equal(evAvailabilityFreshness(s, NOW), 'old');
  assert.equal(evAvailabilityAgeHours(s, NOW), 5);
  assert.equal(isFreeNow(s, NOW), false);
});

test('fraîcheur : relevé publié juste après un run (p95 mesuré 172 min) encore frais 1 h plus tard', () => {
  const s = st(av(1, 172 * 60_000));
  assert.equal(evAvailabilityFreshness(s, NOW), 'fresh');
  assert.equal(evAvailabilityFreshness(s, NOW + 60 * 60_000), 'fresh');
  assert.equal(evAvailabilityFreshness(s, NOW + 2 * 3600_000), 'old', 'robot en retard d\'1 h');
});

test('fraîcheur : rien publié, date illisible ou future → none ; âge minimal affiché 1 h', () => {
  assert.equal(evAvailabilityFreshness(st(), NOW), 'none');
  assert.equal(evAvailabilityFreshness(st({ f: 1, o: 0, x: 0, u: 0, t: 'n/a' }), NOW), 'none');
  assert.equal(evAvailabilityFreshness(st(av(1, -60 * 60_000)), NOW), 'none');
  assert.equal(evAvailabilityFreshness(st(av(1, -2 * 60_000)), NOW), 'fresh', 'décalage d\'horloge toléré');
  assert.equal(evAvailabilityAgeHours(st(), NOW), null);
  assert.equal(evAvailabilityAgeHours(st(av(1, 10 * 60_000)), NOW), 1);
  assert.equal(evAvailabilityAgeHours(st(av(1, 4 * 3600_000 + 59 * 60_000)), NOW), 4);
});
