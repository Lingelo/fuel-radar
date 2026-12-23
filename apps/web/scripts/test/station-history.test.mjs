import { test } from 'node:test';
import assert from 'node:assert/strict';
// Pure module, loaded through Node's type stripping.
import { DAY, historyWindow, priceVariation, readingSeries } from '../../src/lib/stationHistory.ts';

/*
 * The station chart only draws real readings, each at its own day (SPEC D1,
 * A1-A4). Fixed clock: 23/12/2026 20:00 UTC, the same day in Paris and UTC.
 */
const NOW = Date.parse('2026-12-23T20:00:00Z');
// Pipeline convention (scripts/lib/history.mjs): one reading per day, at noon UTC.
const noon = (ymd) => Date.parse(`${ymd}T12:00:00Z`);
const days = (series) => series.map((r) => r.day);

// ─── readingSeries (A1) ─────────────────────────────────

test('fiche ES/PT (historique vide) : un seul relevé, daté de son jour d, jamais de NOW', () => {
  const s = readingSeries([], { p: 1.459, d: '2026-12-15' });
  assert.deepEqual(s, [{ t: noon('2026-12-15'), day: '2026-12-15', p: 1.459 }]);
  assert.ok(s.every((r) => r.t !== NOW && r.day !== '2026-12-23'));
});

test('sans historique ni relevé courant : série vide', () => {
  assert.deepEqual(readingSeries(undefined, undefined), []);
  assert.deepEqual(readingSeries([], undefined), []);
});

test('relevé courant plus récent que l’historique : ajouté à son jour, en dernier', () => {
  const s = readingSeries([[noon('2026-12-15'), 1.8], [noon('2026-12-16'), 1.81]], { p: 1.79, d: '2026-12-18' });
  assert.deepEqual(days(s), ['2026-12-15', '2026-12-16', '2026-12-18']);
  assert.equal(s.at(-1).p, 1.79);
});

test('relevé courant du même jour que le dernier point : il l’emporte, un seul point ce jour-là', () => {
  const s = readingSeries([[noon('2026-12-15'), 1.8], [noon('2026-12-16'), 1.81]], { p: 1.85, d: '2026-12-16' });
  assert.deepEqual(days(s), ['2026-12-15', '2026-12-16']);
  assert.equal(s.at(-1).p, 1.85);
});

test('relevé courant plus ancien que le dernier point : placé à son jour, la série reste triée', () => {
  const s = readingSeries([[noon('2026-12-12'), 1.75], [noon('2026-12-16'), 1.81]], { p: 1.7, d: '2026-12-14' });
  assert.deepEqual(days(s), ['2026-12-12', '2026-12-14', '2026-12-16']);
  assert.equal(s[1].p, 1.7);
});

test('le même jour dans l’historique : un seul relevé (le dernier lu), date ramenée à midi UTC', () => {
  const s = readingSeries(
    [[noon('2026-12-10'), 1.8], [Date.parse('2026-12-10T03:00:00Z'), 1.82], [noon('2026-12-11'), 1.83]],
    undefined,
  );
  assert.deepEqual(s, [
    { t: noon('2026-12-10'), day: '2026-12-10', p: 1.82 },
    { t: noon('2026-12-11'), day: '2026-12-11', p: 1.83 },
  ]);
});

test('historique dans le désordre : trié par date', () => {
  const s = readingSeries([[noon('2026-12-11'), 1.83], [noon('2026-12-09'), 1.8]], undefined);
  assert.deepEqual(days(s), ['2026-12-09', '2026-12-11']);
});

test('relevés invalides ignorés : prix ≤ 0 ou non fini, epoch illisible, d illisible ou impossible', () => {
  const s = readingSeries(
    [
      [noon('2026-12-01'), 0],
      [noon('2026-12-02'), -1.2],
      [noon('2026-12-03'), Number.NaN],
      [noon('2026-12-04'), Number.POSITIVE_INFINITY],
      [Number.NaN, 1.8],
      [1e20, 1.8], // fini mais hors des dates : ne doit pas faire planter la fiche
      [noon('2026-12-05'), '1.8'],
      'pas un relevé',
      [noon('2026-12-06'), 1.81],
    ],
    { p: 1.82, d: 'n/a' },
  );
  assert.deepEqual(days(s), ['2026-12-06']);
  assert.deepEqual(days(readingSeries([], { p: 1.82, d: '2026-02-30' })), []);
  assert.deepEqual(days(readingSeries([], { p: 0, d: '2026-12-20' })), []);
  assert.deepEqual(days(readingSeries([], { p: 1.82 })), []);
});

test('relevé courant horodaté (instant ISO) : rangé à son jour, comme le fait le pipeline', () => {
  const s = readingSeries([], { p: 1.79, d: '2026-12-18T09:41:00' });
  assert.deepEqual(s, [{ t: noon('2026-12-18'), day: '2026-12-18', p: 1.79 }]);
});

// ─── historyWindow (A2) ─────────────────────────────────

test('fenêtre de 30 jours : relevés de J−30 à aujourd’hui, aucun point créé', () => {
  const s = readingSeries(
    [[noon('2026-11-20'), 1.9], [noon('2026-11-23'), 1.88], [noon('2026-12-03'), 1.85]],
    { p: 1.82, d: '2026-12-03' },
  );
  const w = historyWindow(s, NOW);
  assert.deepEqual(days(w), ['2026-11-23', '2026-12-03'], '20/11 hors fenêtre, 23/11 = J−30 inclus');
  assert.equal(w.at(-1).p, 1.82);
});

test('dernier relevé vieux de 20 jours : le dernier point reste à sa date, rien après', () => {
  const w = historyWindow(readingSeries([[noon('2026-12-01'), 1.85], [noon('2026-12-03'), 1.84]], undefined), NOW);
  assert.deepEqual(days(w), ['2026-12-01', '2026-12-03']);
  assert.ok(w.every((r) => r.t <= noon('2026-12-03')));
});

test('dernier relevé vieux de 40 jours : fenêtre vide, la série garde le relevé', () => {
  const s = readingSeries([[noon('2026-11-13'), 1.85]], undefined);
  assert.equal(s.length, 1);
  assert.deepEqual(historyWindow(s, NOW), []);
});

// ─── priceVariation (A4) ────────────────────────────────

const SERIE = readingSeries(
  [[noon('2026-12-03'), 1.834], [noon('2026-12-08'), 1.82]],
  { p: 1.789, d: '2026-12-12' },
);

test('variation chiffrée : 12/12 contre le dernier relevé d’au moins 7 jours avant (3/12) → −0,045 €', () => {
  const v = priceVariation(SERIE, NOW);
  assert.equal(v.delta, -0.045);
  assert.equal(v.from.day, '2026-12-03');
  assert.equal(v.to.day, '2026-12-12');
  assert.equal(v.from.p, 1.834);
  assert.equal(v.to.p, 1.789);
});

test('variation : 7 jours pile d’écart suffisent ; le relevé à 4 jours ne compte pas', () => {
  const s = readingSeries([[noon('2026-12-05'), 1.8], [noon('2026-12-08'), 1.85]], { p: 1.81, d: '2026-12-12' });
  const v = priceVariation(s, NOW);
  assert.equal(v.from.day, '2026-12-05');
  assert.equal(v.delta, 0.01);
});

test('variation : un seul relevé → null', () => {
  assert.equal(priceVariation(readingSeries([], { p: 1.459, d: '2026-12-15' }), NOW), null);
  assert.equal(priceVariation([], NOW), null);
});

test('variation : relevés tous à moins de 7 jours du dernier → null', () => {
  const s = readingSeries([[noon('2026-12-10'), 1.8], [noon('2026-12-12'), 1.82]], { p: 1.81, d: '2026-12-15' });
  assert.equal(priceVariation(s, NOW), null);
});

test('variation : delta nul conservé (stable), jamais −0', () => {
  const s = readingSeries([[noon('2026-12-01'), 1.8]], { p: 1.8, d: '2026-12-12' });
  const v = priceVariation(s, NOW);
  assert.equal(v.delta, 0);
  assert.ok(Object.is(v.delta, 0));
});

test('variation : un relevé hors de la fenêtre de 30 jours ne sert pas de départ', () => {
  const s = readingSeries([[noon('2026-11-01'), 1.9]], { p: 1.8, d: '2026-12-20' });
  assert.equal(priceVariation(s, NOW), null);
});

test('DAY vaut 24 h', () => {
  assert.equal(DAY, 86_400_000);
});
