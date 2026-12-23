import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
// Pure modules, loaded through Node's type stripping (same fixtures as price-age.test.mjs).
import { priceAge, priceAgeView } from '../../src/lib/priceAge.ts';
import { sourceLineView } from '../../src/lib/source.ts';
import { MESSAGES } from '../../src/i18n/messages.ts';

/*
 * Render of the age and source components (SPEC A7, S7), with no component
 * test library: Vite (a direct dependency) compiles the TSX through
 * ssrLoadModule, react-dom/server renders it. configFile: false keeps the PWA
 * and Tailwind plugins out; react stays external, so the components and
 * renderToString share one React.
 */
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let server;
let load;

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
  load = (path) => server.ssrLoadModule(path);
});

after(async () => {
  await server?.close();
});

const NOW = Date.parse('2026-12-22T20:00:00Z');
const H = 3600_000;
const TZ = 'Europe/Paris';
const fr = MESSAGES.fr;
const ago = (ms) => new Date(NOW - ms).toISOString();
const META_PANNE = {
  lastUpdate: ago(32 * H),
  countries: {
    FR: { lastUpdate: ago(1 * H), stations: 9000, status: 'ok', feed: { id: 'donnees.roulez-eco.fr', official: true } },
    ES: { lastUpdate: ago(32 * H), stations: 12000, status: 'stale', feed: { id: 'energia.serviciosmin.gob.es', official: true } },
    PT: { lastUpdate: ago(1 * H), stations: 3000, status: 'ok', feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } },
  },
};
const ON = { showStaleWarning: true, countryShownElsewhere: false };
const BURGOS = { id: 100_009_001, fuels: { Gazole: { p: 1.459, d: '2026-12-21' } } };
const PT_FRAICHE = { id: 200_000_003, fuels: { Gazole: { p: 1.719, d: '2026-12-22' } } };
const viewOf = (s, opts = ON, meta = META_PANNE) => priceAgeView(priceAge(s.id, s.fuels.Gazole, meta, NOW), opts, fr, 'fr-FR', TZ);
const SR = /<span class="sr-only">/;
const WARNING_ICON = />warning<\/span>/;

// ─── PriceAgeText ───────────────────────────────────────

test('PriceAgeText (Burgos) : « il y a 32 h », icône d’alerte, couleur d’erreur et raison sr-only', async () => {
  const { PriceAgeText } = await load('/src/components/PriceAgeText.tsx');
  const html = renderToString(createElement(PriceAgeText, { view: viewOf(BURGOS) }));
  assert.match(html, /il y a 32 h/);
  assert.match(html, WARNING_ICON);
  assert.match(html, /text-error/);
  assert.match(html, /data-warn="countryLate"/);
  assert.match(html, SR);
  assert.ok(html.includes(fr['stale.country'].replaceAll("'", '&#x27;')), 'raison lisible par lecteur d’écran');
  assert.match(html, /title="21\/12\/2026 13:00/);
  assert.match(html, /aria-hidden="true"/, 'le nom de l’icône n’est pas lu');
});

test('PriceAgeText (PT du jour) : « aujourd’hui », ni icône ni raison', async () => {
  const { PriceAgeText } = await load('/src/components/PriceAgeText.tsx');
  const html = renderToString(createElement(PriceAgeText, { view: viewOf(PT_FRAICHE) }));
  assert.match(html, /aujourd&#x27;hui/);
  assert.doesNotMatch(html, WARNING_ICON);
  assert.doesNotMatch(html, /text-error/);
  assert.doesNotMatch(html, SR);
  assert.doesNotMatch(html, /data-warn/);
});

test('PriceAgeText : icône neutre facultative, remplacée par l’alerte quand il y en a une', async () => {
  const { PriceAgeText } = await load('/src/components/PriceAgeText.tsx');
  assert.match(renderToString(createElement(PriceAgeText, { view: viewOf(PT_FRAICHE), icon: 'schedule' })), />schedule<\/span>/);
  const late = renderToString(createElement(PriceAgeText, { view: viewOf(BURGOS), icon: 'schedule' }));
  assert.doesNotMatch(late, />schedule<\/span>/);
  assert.match(late, WARNING_ICON);
});

// ─── StationListItem : la liste de la carte (T5) ────────

/*
 * StationListItem translates its own buttons (useI18n), so it is wrapped in the
 * real provider. Its locale is read from localStorage: a stub holding 'fr'
 * makes it deterministic (and spares Node's « localStorage is not available »
 * warning) instead of depending on the runner's `navigator.language`.
 */
const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
before(() => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'fr', setItem: () => {} } });
});
after(() => {
  if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage);
  else delete globalThis.localStorage;
});

async function renderListItem(station, age) {
  const { StationListItem } = await load('/src/components/StationListItem.tsx');
  const { I18nProvider } = await load('/src/i18n/index.tsx');
  const noop = () => {};
  const item = createElement(StationListItem, {
    station: { lat: 42.34, lng: -3.7, addr: '', city: 'Burgos', cp: '09001', brand: 'Repsol', ...station },
    price: station.fuels.Gazole.p,
    distanceKm: 1,
    priceColor: '#fff',
    selected: false,
    cheapest: false,
    isFavorite: false,
    age,
    onSelect: noop,
    onToggleFavorite: noop,
    onLocate: noop,
  });
  return renderToString(createElement(I18nProvider, null, item));
}

test('StationListItem (Burgos) : « hier à 13:00 · il y a 32 h », icône d’alerte et raison sr-only dans la ligne de liste', async () => {
  const html = await renderListItem(BURGOS, viewOf(BURGOS));
  assert.match(html, /hier à 13:00 · il y a 32 h/);
  assert.doesNotMatch(html, /hier(?! à 13:00 · il y a 32 h)/, 'jamais « hier » sans l’heure ni l’âge exact');
  assert.match(html, /data-warn="countryLate"/);
  assert.match(html, WARNING_ICON);
  assert.match(html, SR);
  assert.match(html, /aria-label="Ajouter aux favoris"/, 'rendu dans le vrai provider, en français');
});

test('StationListItem (PT du jour) : « aujourd’hui », aucune alerte', async () => {
  const html = await renderListItem(PT_FRAICHE, viewOf(PT_FRAICHE));
  assert.match(html, /aujourd&#x27;hui/);
  assert.doesNotMatch(html, WARNING_ICON);
  assert.doesNotMatch(html, /data-warn/);
});

test('StationListItem (Melgaço, PT du 14/12) : « 14 déc. · il y a 8 j » en alerte 72 h', async () => {
  const beq = { id: 200_000_001, fuels: { Gazole: { p: 1.689, d: '2026-12-14' } } };
  const html = await renderListItem(beq, viewOf(beq));
  assert.match(html, /14 déc\. · il y a 8 j/);
  assert.match(html, /data-warn="old"/);
  assert.match(html, WARNING_ICON);
});

// ─── PriceSourceLine ────────────────────────────────────

test('PriceSourceLine (ES stale) : MITECO, l’hôte, « il y a 32 h », alerte et raison', async () => {
  const { PriceSourceLine } = await load('/src/components/PriceSourceLine.tsx');
  const html = renderToString(createElement(PriceSourceLine, { view: sourceLineView(META_PANNE, 'ES', NOW, fr, 'fr-FR', TZ) }));
  assert.match(html, /MITECO/);
  assert.match(html, /energia\.serviciosmin\.gob\.es/);
  assert.match(html, /il y a 32 h/);
  assert.match(html, /21\/12\/2026 13:00/);
  assert.match(html, WARNING_ICON);
  assert.match(html, /text-error/);
  assert.match(html, SR);
});

test('PriceSourceLine (PT à jour) : DGEG, sans alerte', async () => {
  const { PriceSourceLine } = await load('/src/components/PriceSourceLine.tsx');
  const html = renderToString(createElement(PriceSourceLine, { view: sourceLineView(META_PANNE, 'PT', NOW, fr, 'fr-FR', TZ) }));
  assert.match(html, /DGEG/);
  assert.match(html, /precoscombustiveis\.dgeg\.gov\.pt/);
  assert.doesNotMatch(html, WARNING_ICON);
  assert.doesNotMatch(html, /text-error/);
});

test('PriceSourceLine (preciosgasolina.es) : « source non officielle »', async () => {
  const { PriceSourceLine } = await load('/src/components/PriceSourceLine.tsx');
  const meta = { ...META_PANNE, countries: { ES: { ...META_PANNE.countries.ES, status: 'ok', lastUpdate: ago(1 * H), feed: { id: 'preciosgasolina.es', official: false } } } };
  const html = renderToString(createElement(PriceSourceLine, { view: sourceLineView(meta, 'ES', NOW, fr, 'fr-FR', TZ) }));
  assert.match(html, /preciosgasolina\.es/);
  assert.match(html, /source non officielle/);
  assert.doesNotMatch(html, /MITECO/);
});
