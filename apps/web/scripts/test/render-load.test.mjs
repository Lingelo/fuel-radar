import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { LOCALE_TAGS, MESSAGES } from '../../src/i18n/messages.ts';
import { historyChartView, readingSeries } from '../../src/lib/stationHistory.ts';
import { favoritesNotice, findFavorites, trendsNotice } from '../../src/lib/loadNotices.ts';

/*
 * What the user reads when a file could not be loaded (SPEC D4): a failure, or
 * the last known prices, always with « Réessayer ». Same rendering setup as
 * render-age.test.mjs.
 */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let server;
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
});
after(async () => {
  await server?.close();
});

const LOCALES = Object.keys(MESSAGES);
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll("'", '&#x27;');

async function renderNotice(props) {
  const { LoadNotice } = await server.ssrLoadModule('/src/components/LoadNotice.tsx');
  return renderToString(createElement(LoadNotice, { onRetry: () => {}, ...props }));
}

for (const locale of LOCALES) {
  const m = MESSAGES[locale];
  test(`LoadNotice (${locale}) : l’échec est une alerte, avec le bouton pour réessayer`, async () => {
    const html = await renderNotice({ kind: 'error', text: m['map.viewportError'], retryLabel: m['common.retry'] });
    assert.match(html, /role="alert"/);
    assert.ok(html.includes(escape(m['map.viewportError'])), html);
    assert.match(html, new RegExp(`<button[^>]*>${m['common.retry']}</button>`));
  });

  test(`LoadNotice (${locale}) : « derniers prix connus » est neutre, avec le même bouton`, async () => {
    const html = await renderNotice({ kind: 'stale', text: m['load.stale'], retryLabel: m['common.retry'] });
    assert.doesNotMatch(html, /role="alert"/);
    assert.doesNotMatch(html, /error/, 'pas de couleur d’erreur');
    assert.match(html, /role="status"/);
    assert.ok(html.includes(escape(m['load.stale'])), html);
    assert.match(html, new RegExp(`<button[^>]*>${m['common.retry']}</button>`));
  });
}

test('textes : le message français est celui de la spec, chaque langue a le sien', () => {
  assert.equal(MESSAGES.fr['load.stale'], 'Mise à jour impossible : derniers prix connus.');
  assert.equal(new Set(LOCALES.map((l) => MESSAGES[l]['load.stale'])).size, LOCALES.length);
});

// ─── Historique d'une station (SPEC R4) ─────────────────

for (const locale of LOCALES) {
  test(`historique en échec (${locale}) : message dédié et bouton, ni « un seul relevé » ni cercle`, async () => {
    const m = MESSAGES[locale];
    const { StationHistoryChart } = await server.ssrLoadModule('/src/components/StationHistoryChart.tsx');
    const now = Date.parse('2026-12-23T20:00:00Z');
    const series = readingSeries([], { p: 1.459, d: '2026-12-15' });
    const view = historyChartView(series, now, LOCALE_TAGS[locale], m, { historyFailed: true });
    const html = renderToString(createElement(StationHistoryChart, { view, retryLabel: m['common.retry'], onRetry: () => {} }));
    assert.ok(html.includes(escape(m['load.historyError'])), html);
    assert.match(html, /role="alert"/);
    assert.match(html, new RegExp(`<button[^>]*>${m['common.retry']}</button>`));
    assert.doesNotMatch(html, /<circle/);
    assert.ok(!html.includes(m['station.historySingle'].split('{')[0]), html);
  });
}

// ─── Favoris (SPEC R4) ──────────────────────────────────

test('favoris : après un échec, ni « Chargement… » sans fin ni manque silencieux', () => {
  const s = { total: 3, resolved: 0, failed: false, stale: false };
  assert.equal(favoritesNotice({ ...s, failed: true }), 'error', 'aucun favori lu');
  assert.equal(favoritesNotice({ ...s, resolved: 2, failed: true }), 'error', 'un favori manque');
  assert.equal(favoritesNotice({ ...s, resolved: 0, stale: true }), 'error', 'absents d’une ancienne copie : on ne sait pas');
  assert.equal(favoritesNotice({ ...s, resolved: 2, stale: true }), 'stale');
  assert.equal(favoritesNotice({ ...s, resolved: 3, stale: true }), 'stale');
  assert.equal(favoritesNotice({ ...s, resolved: 3, failed: true }), null, 'rien ne manque : le fichier en échec ne les concerne pas');
  assert.equal(favoritesNotice({ ...s, resolved: 3, failed: true, stale: true }), 'stale');
  assert.equal(favoritesNotice(s), null, 'sans panne : comportement inchangé');
  assert.equal(favoritesNotice({ total: 0, resolved: 0, failed: true, stale: false }), null);
});

// ─── Tendances (SPEC R4) ────────────────────────────────

const POINTS = { Gazole: [[1766361600000, 1.5]] };
const read = (data) => ({ status: 'ok', data });
const failure = (cached = null) => ({ status: 'error', cached });

test('tendances : un échec est dit, au lieu de « historique jeune »', () => {
  const countries = { countries: { ES: POINTS, FR: POINTS } };
  assert.equal(trendsNotice('ES', read({ fuels: POINTS }), failure()), 'error');
  assert.equal(trendsNotice('ES', read({ fuels: POINTS }), failure(countries)), 'stale');
  assert.equal(trendsNotice('ES', failure(), read(countries)), null, 'l’archive française ne concerne pas l’Espagne');
  assert.equal(trendsNotice('FR', read({ fuels: POINTS }), failure()), null, 'l’archive française suffit');
  assert.equal(trendsNotice('FR', failure(), read(countries)), 'error', 'série courte affichée, mais l’archive manque');
  assert.equal(trendsNotice('FR', failure({ fuels: POINTS }), read(countries)), 'stale');
  assert.equal(trendsNotice('FR', { status: 'absent' }, read(countries)), null, 'fichier inexistant : pas une panne');
  assert.equal(trendsNotice('FR', { status: 'absent' }, failure()), 'error', 'ni archive ni série de secours');
  assert.equal(trendsNotice('FR', null, null), null, 'chargement en cours');
});

test('favoris : une station lue dans deux fichiers compte une fois, et ne cache pas un favori manquant', () => {
  // It moved from PT-outros (a copy, that file is down) to PT-lisboa (just read).
  const copy = { id: 1, fuels: { Gazole: { p: 1.4 } } };
  const fresh = { id: 1, fuels: { Gazole: { p: 1.5 } } };
  const read = [copy, { id: 7, fuels: {} }, fresh];
  assert.deepEqual(findFavorites(read, new Set([1])), [fresh], 'la dernière lue');
  const found = findFavorites(read, new Set([1, 2]));
  assert.equal(favoritesNotice({ total: 2, resolved: found.length, failed: true, stale: true }), 'error');
  assert.deepEqual(findFavorites([], new Set([1])), []);
});
