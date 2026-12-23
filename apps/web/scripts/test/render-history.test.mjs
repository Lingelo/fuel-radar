import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { historyChartView, readingSeries } from '../../src/lib/stationHistory.ts';
import { LOCALE_TAGS, MESSAGES } from '../../src/i18n/messages.ts';

/*
 * Render of the station chart (SPEC A5, S4), same harness as
 * render-age.test.mjs: Vite compiles the TSX through ssrLoadModule,
 * react-dom/server renders it. The component takes an already formatted view
 * (no useI18n), so no provider is needed.
 */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let server;
let Chart;

before(async () => {
  server = await createServer({
    configFile: false,
    root: ROOT,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
  });
  ({ StationHistoryChart: Chart } = await server.ssrLoadModule('/src/components/StationHistoryChart.tsx'));
});

after(async () => {
  await server?.close();
});

const NOW = Date.parse('2026-12-23T20:00:00Z');
const noon = (ymd) => Date.parse(`${ymd}T12:00:00Z`);
const render = (series, lang = 'fr') =>
  renderToString(createElement(Chart, { view: historyChartView(series, NOW, LOCALE_TAGS[lang], MESSAGES[lang]) }));
const circles = (html) => (html.match(/<circle/g) ?? []).length;
const TODAY_WORDS = /Aujourd&#x27;hui|Aujourd'hui|Today|Hoy|Hoje/;

const OLD_FR = readingSeries(
  [[noon('2026-12-02'), 1.834], [noon('2026-12-08'), 1.82], [noon('2026-12-15'), 1.789]],
  { p: 1.789, d: '2026-12-15' },
);

test('rendu : un cercle par relevé, chacun avec sa date et son prix en <title>', () => {
  const html = render(OLD_FR);
  assert.equal(circles(html), 3);
  assert.match(html, /<title>2 déc\. : 1,834 €<\/title>/);
  assert.match(html, /<title>15 déc\. : 1,789 €<\/title>/);
});

test('rendu : bornes de l’axe en vraies dates, aucun « aujourd’hui » dans les 4 langues', () => {
  assert.match(render(OLD_FR), /23 nov\./);
  assert.match(render(OLD_FR), /23 déc\./);
  for (const lang of ['fr', 'es', 'pt', 'en']) assert.doesNotMatch(render(OLD_FR, lang), TODAY_WORDS, lang);
});

test('rendu : premier et dernier prix écrits, résumé sr-only', () => {
  const html = render(OLD_FR);
  assert.match(html, />1,834 €</);
  assert.match(html, />1,789 €</);
  assert.match(html, /<p class="sr-only">3 relevés du 2 déc\. au 15 déc\., de 1,834 € à 1,789 €<\/p>/);
});

test('rendu : un seul relevé (fiche ES/PT) → un cercle et la note « Un seul relevé sur 30 jours »', () => {
  const html = render(readingSeries([], { p: 1.459, d: '2026-12-15' }));
  assert.equal(circles(html), 1);
  assert.match(html, /Un seul relevé sur 30 jours : 15 déc\./);
  assert.doesNotMatch(html, TODAY_WORDS);
});

test('rendu : états vides (aucun relevé ; aucun dans les 30 jours), sans cercle', () => {
  const none = render([]);
  assert.equal(circles(none), 0);
  assert.match(none, /Pas d&#x27;historique disponible/);
  const stale = render(readingSeries([[noon('2026-11-13'), 1.85]], undefined));
  assert.equal(circles(stale), 0);
  assert.match(stale, /Aucun relevé sur 30 jours \(dernier : 13 nov\.\)/);
});
