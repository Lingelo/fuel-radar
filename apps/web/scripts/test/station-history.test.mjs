import { test } from 'node:test';
import assert from 'node:assert/strict';
// Pure module, loaded through Node's type stripping.
import {
  DAY,
  historyChartView,
  historyWindow,
  priceVariation,
  readingSeries,
  variationView,
} from '../../src/lib/stationHistory.ts';
import { LOCALE_TAGS, MESSAGES } from '../../src/i18n/messages.ts';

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

// ─── historyChartView (A2, A3, A5) ──────────────────────

const fr = MESSAGES.fr;
const TODAY_WORDS = /Aujourd'hui|Today|Hoy|Hoje/;

test('rejeu D1 : dernier relevé du 15/12, NOW le 23/12 → dernier point au 15/12, bornes 23 nov. et 23 déc.', () => {
  const s = readingSeries(
    [[noon('2026-12-02'), 1.834], [noon('2026-12-08'), 1.82], [noon('2026-12-15'), 1.789]],
    { p: 1.789, d: '2026-12-15' },
  );
  const v = historyChartView(s, NOW, 'fr-FR', fr);
  assert.equal(v.kind, 'chart');
  assert.deepEqual(v.points.map((p) => p.day), ['2026-12-02', '2026-12-08', '2026-12-15']);
  assert.equal(v.axisStart, '23 nov.');
  assert.equal(v.axisEnd, '23 déc.');
  assert.equal(v.points.at(-1).date, '15 déc.');
  // The gap between the last point and the right edge IS the age of the reading.
  assert.ok(v.points.at(-1).x < 0.8, `x = ${v.points.at(-1).x}`);
  assert.ok(v.points.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));
  for (const lang of ['fr', 'es', 'pt', 'en']) {
    const view = historyChartView(s, NOW, LOCALE_TAGS[lang], MESSAGES[lang]);
    assert.doesNotMatch(JSON.stringify(view), TODAY_WORDS, `aucune étiquette « aujourd’hui » (${lang})`);
    assert.ok(!JSON.stringify(view).includes(MESSAGES[lang]['time.today']));
  }
});

test('vue : chaque point porte sa date et son prix ; résumé lisible par lecteur d’écran', () => {
  const v = historyChartView(SERIE, NOW, 'fr-FR', fr);
  assert.deepEqual(v.points.map((p) => p.title), ['3 déc. : 1,834 €', '8 déc. : 1,820 €', '12 déc. : 1,789 €']);
  assert.equal(v.summary, '3 relevés du 3 déc. au 12 déc., de 1,834 € à 1,789 €');
  assert.equal(v.note, null);
  // y = 1 at the highest price, 0 at the lowest.
  assert.equal(v.points[0].y, 1);
  assert.equal(v.points[2].y, 0);
});

test('vue : 40 jours sans relevé → état « aucun relevé sur 30 jours », avec la date du dernier', () => {
  const v = historyChartView(readingSeries([[noon('2026-11-13'), 1.85]], undefined), NOW, 'fr-FR', fr);
  assert.deepEqual(v, { kind: 'empty', reason: 'noneRecent', message: 'Aucun relevé sur 30 jours (dernier : 13 nov.)' });
});

test('vue : dernier relevé d’une autre année → la date porte l’année', () => {
  const v = historyChartView(readingSeries([], { p: 1.7, d: '2025-11-02' }), NOW, 'fr-FR', fr);
  assert.equal(v.message, 'Aucun relevé sur 30 jours (dernier : 2 nov. 2025)');
});

test('vue : aucun relevé du tout → « Pas d’historique disponible »', () => {
  const v = historyChartView([], NOW, 'fr-FR', fr);
  assert.deepEqual(v, { kind: 'empty', reason: 'none', message: fr['station.noHistory'] });
});

test('vue : un seul relevé (fiche ES/PT) → le point seul, centré en hauteur, et la note datée', () => {
  const v = historyChartView(readingSeries([], { p: 1.459, d: '2026-12-15' }), NOW, 'fr-FR', fr);
  assert.equal(v.kind, 'chart');
  assert.equal(v.points.length, 1);
  assert.equal(v.points[0].y, 0.5);
  assert.equal(v.note, 'Un seul relevé sur 30 jours : 15 déc.');
  assert.equal(v.summary, v.note);
});

test('vue : prix tous égaux → points centrés en hauteur', () => {
  const s = readingSeries([[noon('2026-12-01'), 1.8]], { p: 1.8, d: '2026-12-12' });
  assert.deepEqual(historyChartView(s, NOW, 'fr-FR', fr).points.map((p) => p.y), [0.5, 0.5]);
});

test('vue : relevé daté d’après aujourd’hui (horloge) → l’axe s’étend jusqu’à lui, aucun point hors cadre', () => {
  const v = historyChartView(readingSeries([], { p: 1.7, d: '2026-12-24' }), NOW, 'fr-FR', fr);
  assert.equal(v.points[0].x, 1);
  assert.equal(v.axisEnd, '24 déc.');
});

test('vue : historique en échec → « indisponible pour le moment », jamais « un seul relevé » (4 langues)', () => {
  const currentOnly = readingSeries([], { p: 1.459, d: '2026-12-15' });
  for (const lang of ['fr', 'es', 'pt', 'en']) {
    const v = historyChartView(currentOnly, NOW, LOCALE_TAGS[lang], MESSAGES[lang], { historyFailed: true });
    assert.deepEqual(v, { kind: 'empty', reason: 'unavailable', message: MESSAGES[lang]['load.historyError'] }, lang);
  }
  assert.equal(fr['load.historyError'], 'Historique indisponible pour le moment.');
});

// ─── variationView (A4) ─────────────────────────────────

test('libellé de variation : « −0,045 € du 3 déc. au 12 déc. », en baisse', () => {
  assert.deepEqual(variationView(priceVariation(SERIE, NOW), 'fr-FR', fr), {
    text: '-0,045 € du 3 déc. au 12 déc.',
    trend: 'down',
  });
});

test('libellé de variation : hausse et stable', () => {
  const up = readingSeries([[noon('2026-12-01'), 1.8]], { p: 1.82, d: '2026-12-12' });
  assert.deepEqual(variationView(priceVariation(up, NOW), 'fr-FR', fr), { text: '+0,020 € du 1 déc. au 12 déc.', trend: 'up' });
  const flat = readingSeries([[noon('2026-12-01'), 1.8]], { p: 1.8, d: '2026-12-12' });
  assert.deepEqual(variationView(priceVariation(flat, NOW), 'fr-FR', fr), { text: 'Stable du 1 déc. au 12 déc.', trend: 'flat' });
  assert.equal(variationView(null, 'fr-FR', fr), null);
});

// ─── i18n (R6, S10) ─────────────────────────────────────

const R6_KEYS = [
  'station.trend30d',
  'station.variation',
  'station.variationStable',
  'station.historySingle',
  'station.historyNoneRecent',
  'station.historySummary',
  'map.viewportTooWide',
  'map.viewportError',
  // « Réessayer » : the existing common.retry, not a duplicate map.retry.
  'common.retry',
];
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('R6 : les clés de l’ancien graphique « 7 jours » sont retirées des 4 langues', () => {
  for (const lang of ['fr', 'es', 'pt', 'en']) {
    assert.equal(MESSAGES[lang]['station.trend7d'], undefined, `station.trend7d (${lang})`);
    assert.equal(MESSAGES[lang]['station.perWeek'], undefined, `station.perWeek (${lang})`);
  }
});

test('R6 : chaque clé existe dans les 4 langues, avec les mêmes placeholders', () => {
  for (const key of R6_KEYS) {
    const ref = placeholders(MESSAGES.fr[key] ?? '');
    assert.ok(MESSAGES.fr[key], `${key} (fr)`);
    for (const lang of ['es', 'pt', 'en']) {
      assert.ok(MESSAGES[lang][key], `${key} (${lang})`);
      assert.deepEqual(placeholders(MESSAGES[lang][key]), ref, `${key} (${lang})`);
    }
  }
});
