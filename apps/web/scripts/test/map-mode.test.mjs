import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module with type-only imports, loaded through Node's type stripping.
import { EV_DEFAULTS, modeOf, modeView, otherMode, parseEvPrefs, withMode } from '../../src/lib/mapMode.ts';

test('mode par défaut : carburants (rien de stocké, JSON illisible, valeur non objet)', () => {
  for (const raw of [null, '', '{', 'null', '42', '"ev"', '[]']) {
    assert.equal(modeOf(parseEvPrefs(raw)), 'fuel', JSON.stringify(raw));
  }
  assert.deepEqual(parseEvPrefs(null), EV_DEFAULTS);
});

test('mode mémorisé : enabled=true (couche v2 allumée) rouvre en mode Bornes, seulement true strict', () => {
  assert.equal(modeOf(parseEvPrefs('{"enabled":true}')), 'ev');
  assert.equal(modeOf(parseEvPrefs('{"enabled":"true"}')), 'fuel');
  assert.equal(modeOf(parseEvPrefs('{"enabled":1}')), 'fuel');
  assert.equal(modeOf(parseEvPrefs('{"enabled":false,"network":"tesla"}')), 'fuel');
});

test('bascule : aller-retour par la persistance, filtres bornes conservés', () => {
  const start = { ...parseEvPrefs('{"enabled":false,"network":"tesla","minKw":150,"connectors":["ccs","bogus"]}') };
  assert.deepEqual(start.connectors, ['ccs'], 'prise inconnue écartée');
  const ev = withMode(start, otherMode(modeOf(start)));
  assert.equal(modeOf(ev), 'ev');
  const reloaded = parseEvPrefs(JSON.stringify(ev));
  assert.equal(modeOf(reloaded), 'ev', 'mode relu après rechargement');
  assert.equal(reloaded.network, 'tesla');
  assert.equal(reloaded.minKw, 150);
  const back = withMode(reloaded, otherMode(modeOf(reloaded)));
  assert.equal(modeOf(back), 'fuel');
  assert.equal(back.minKw, 150, 'revenir aux carburants ne perd pas les filtres bornes');
  assert.equal(otherMode(otherMode('ev')), 'ev');
});

test('mode exclusif : exactement une famille d\'épingles et un groupe de filtres', () => {
  for (const mode of ['fuel', 'ev']) {
    const v = modeView(mode);
    assert.equal(v.fuelPins !== v.evPins, true, `${mode} : une seule famille d'épingles`);
    assert.equal(v.fuelFilters, v.fuelPins, `${mode} : filtres carburants ⇔ épingles carburants`);
    assert.equal(v.evFilters, v.evPins, `${mode} : filtres bornes ⇔ épingles bornes`);
    assert.equal(v.radius, true, 'rayon commun');
  }
  assert.deepEqual(modeView('ev'), { fuelPins: false, evPins: true, fuelFilters: false, evFilters: true, radius: true, shareZone: false });
  assert.deepEqual(modeView('fuel'), { fuelPins: true, evPins: false, fuelFilters: true, evFilters: false, radius: true, shareZone: true });
});

test('prefs : valeurs hors domaine ramenées aux défauts', () => {
  const p = parseEvPrefs('{"enabled":true,"network":"x","minKw":100,"operators":["ionity","",3],"freeNow":"yes","connectors":"ccs"}');
  assert.deepEqual(p, { enabled: true, network: 'all', minKw: 50, operators: ['ionity'], freeNow: false, connectors: [] });
  const many = parseEvPrefs(JSON.stringify({ operators: Array.from({ length: 80 }, (_, i) => `op${i}`) }));
  assert.equal(many.operators.length, 50, 'liste d\'opérateurs bornée');
});
