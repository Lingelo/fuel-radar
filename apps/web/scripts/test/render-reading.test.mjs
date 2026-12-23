import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

/*
 * The components read the DEVICE's zone at render (« heure locale », SPEC A2).
 * This file runs in its own process: the device is a phone set to Paris,
 * whatever the machine's zone, except where a test says otherwise.
 */
process.env.TZ = 'Europe/Paris';

/** Runs `fn` with the device in another zone. */
function onDevice(timeZone, fn) {
  process.env.TZ = timeZone;
  try {
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, timeZone, 'le fuseau de l’appareil simulé est bien pris');
    return fn();
  } finally {
    process.env.TZ = 'Europe/Paris';
  }
}

// Same harness as render-age.test.mjs: Vite compiles the TSX, react-dom/server renders it.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
let server;
let load;
const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

before(async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'fr', setItem: () => {} } });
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
  if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage);
  else delete globalThis.localStorage;
});

/** What a reader sees: tags dropped, entities decoded. */
const textOf = (html) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ');

const noop = () => {};

// ─── Fiche d'une borne (A3, S3) ─────────────────────────

const NOW = Date.parse('2026-12-23T13:05:00Z'); // 14:05 à Paris
const borne = (t, extra = {}) => ({
  id: 'FR-TEST-1',
  lat: 43.49,
  lng: -1.47,
  name: 'Borne de test',
  city: 'Bayonne',
  kw: 150,
  n: 4,
  ...(t ? { av: { f: 2, o: 1, x: 0, u: 0, t } } : {}),
  ...extra,
});

async function evCard() {
  const { EvStationCard } = await load('/src/components/ev/EvStationCard.tsx');
  const { I18nProvider } = await load('/src/i18n/index.tsx');
  return (station) =>
    textOf(
      renderToString(
        createElement(I18nProvider, null, createElement(EvStationCard, { station, distanceKm: null, source: null, now: NOW, onRoute: noop, onClose: noop })),
      ),
    );
}

test('borne, relevé récent : l’heure exacte puis la durée', async () => {
  const render = await evCard();
  assert.match(render(borne('2026-12-23T12:40:00Z')), /Relevé à 13:40 · il y a 25 min/);
  // 1 h 35 : l'ancien arrondi disait « 2 h ».
  assert.match(render(borne('2026-12-23T11:30:00Z')), /Relevé à 12:30 · il y a 1 h(?! \d)/);
});

test('borne, relevé de plus de 4 h : l’heure, la durée et « peut avoir changé »', async () => {
  const render = await evCard();
  assert.match(render(borne('2026-12-23T07:10:00Z')), /Disponibilité relevée à 08:10 \(il y a 5 h\), peut avoir changé/);
  assert.match(render(borne('2026-12-22T07:10:00Z')), /Disponibilité relevée hier à 08:10 \(il y a 29 h\), peut avoir changé/);
  assert.match(render(borne('2026-12-14T07:05:00Z')), /Disponibilité relevée le 14 déc\. à 08:05 \(il y a 9 j\), peut avoir changé/);
});

test('borne sans disponibilité : texte inchangé, aucune heure', async () => {
  const text = (await evCard())(borne(null));
  assert.match(text, /Disponibilité non publiée par l'opérateur/);
  assert.doesNotMatch(text, /\d{2}:\d{2}/);
});

test('borne vue depuis un téléphone à l’heure du Portugal : heure de la borne, signalée « heure locale »', async () => {
  const render = await evCard();
  const text = onDevice('Europe/Lisbon', () => render(borne('2026-12-23T12:40:00Z')));
  assert.match(text, /Relevé à 13:40 \(heure locale\) · il y a 25 min/);
  const old = onDevice('Europe/Lisbon', () => render(borne('2026-12-23T07:10:00Z')));
  assert.match(old, /Disponibilité relevée à 08:10 \(heure locale, il y a 5 h\), peut avoir changé/);
});

test('i18n borne : mêmes paramètres dans les 4 langues, plus de durée seule', async () => {
  const { MESSAGES } = await load('/src/i18n/messages.ts');
  const params = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    assert.deepEqual(params(messages['ev.readingAt']), ['reading'], locale);
    assert.deepEqual(params(messages['ev.availabilityOld']), ['ago', 'when'], locale);
  }
});

// ─── En-tête de la fiche carburant (A4, S4) ─────────────

const DGEG = { id: 'precoscombustiveis.dgeg.gov.pt', official: true };
const metaPt = { lastUpdate: 'x', countries: { PT: { lastUpdate: '2026-12-23T12:05:00Z', stations: 1, status: 'ok', feed: DGEG } } };
const melgaco = { id: 200_000_001, lat: 42.11, lng: -8.26, fuels: { Gazole: { p: 1.689, d: '2026-12-14' } } };

async function headerHtml(station, meta) {
  const { PriceSourceLine } = await load('/src/components/PriceSourceLine.tsx');
  const { detailHeaderView } = await load('/src/lib/source.ts');
  const { MESSAGES } = await load('/src/i18n/messages.ts');
  const { lead, note, line } = detailHeaderView({ station, selectedFuel: 'Gazole', meta, now: NOW, showStaleWarning: true }, MESSAGES.fr, 'fr-FR');
  return renderToString(createElement(PriceSourceLine, { view: line, lead, note }));
}

test('en-tête, fiche de Melgaço : la date du tarif vient avant celle du fichier national', async () => {
  const text = textOf(await headerHtml(melgaco, metaPt));
  const tarif = text.indexOf('Tarif Gazole mis à jour par la station le 14 déc. · il y a 9 j');
  const fichier = text.indexOf('fichier national récupéré le 23/12/2026 12:05 (il y a 1 h)');
  assert.ok(tarif >= 0 && fichier > tarif, text);
  assert.match(text, /Donnée non rafraîchie depuis plus de 72 h/, 'raison de l’alerte lue par les lecteurs d’écran');
});

test('en-tête espagnol : relevé national nommé, puis sa note, puis la source sans date répétée', async () => {
  const meta = { lastUpdate: 'x', countries: { ES: { lastUpdate: '2026-12-23T12:00:00Z', stations: 1, status: 'ok', feed: { id: 'energia.serviciosmin.gob.es', official: true } } } };
  const text = textOf(await headerHtml({ id: 100_009_001, lat: 42.34, lng: -3.7, fuels: { Gazole: { p: 1.4, d: '2026-12-23' } } }, meta));
  assert.match(text, /Prix relevés à 13:00 · il y a 1 h.*Relevé national : la date de chaque tarif n'est pas publiée\..*Source : .*MITECO/);
  assert.doesNotMatch(text, /mis à jour par la station|fichier national/);
});

// ─── « €/L » et source dès la bulle (A5, A6, S7) ────────

/** The real providers a map component needs, without the map. */
async function withProviders(element) {
  const { I18nProvider } = await load('/src/i18n/index.tsx');
  const { SettingsProvider } = await load('/src/state/SettingsContext.tsx');
  return textOf(renderToString(createElement(I18nProvider, null, createElement(SettingsProvider, null, element))));
}

/** Every price of the text, with what follows it. */
const amounts = (text) => (text.match(/\d,\d{3}\s*\S+/g) ?? []).map((s) => s.replace(/\s+/g, ' '));
const troisCarburants = {
  ...melgaco,
  addr: 'Avenida 1',
  cp: '4960',
  city: 'Melgaço',
  brand: 'Beq',
  fuels: { Gazole: { p: 1.689, d: '2026-12-14' }, SP95: { p: 1.799, d: '2026-12-14' }, SP98: { p: 1.899, d: '2026-12-14' } },
};

test('bulle : « €/L » sur chaque montant, organisme source, pas de date du fichier national', async () => {
  const { StationPopover } = await load('/src/components/StationPopover.tsx');
  const text = await withProviders(
    createElement(StationPopover, {
      station: troisCarburants,
      distanceKm: 1,
      selectedFuel: 'Gazole',
      isFavorite: false,
      onToggleFavorite: noop,
      onOpenDetails: noop,
      onRoute: noop,
      onClose: noop,
    }),
  );
  assert.deepEqual(amounts(text), ['1,689 €/L', '1,799 €/L', '1,899 €/L']);
  assert.match(text, /Source : Direção-Geral de Energia e Geologia \(DGEG\)/);
  assert.doesNotMatch(text, /fichier national|dgeg\.gov\.pt/);
});

test('liste : « €/L » sur le prix', async () => {
  const { StationListItem } = await load('/src/components/StationListItem.tsx');
  const text = await withProviders(
    createElement(StationListItem, {
      station: troisCarburants,
      price: 1.689,
      distanceKm: 1,
      priceColor: '#fff',
      selected: false,
      cheapest: false,
      isFavorite: false,
      age: { label: 'hier', sentence: 'hier', title: '', warn: null, reason: null },
      onSelect: noop,
      onToggleFavorite: noop,
      onLocate: noop,
    }),
  );
  assert.deepEqual(amounts(text), ['1,689 €/L']);
});

test('carte des favoris : « Mis à jour » au Portugal ; en Espagne « Prix relevés », la date du tarif n’étant pas publiée', async () => {
  const { StationCard } = await load('/src/components/StationCard.tsx');
  const card = (station) => withProviders(createElement(StationCard, { station, selectedFuel: 'Gazole', distanceKm: 1 }));
  assert.match(await card(troisCarburants), /Mis à jour le 14 déc\./);
  const es = await card({ ...troisCarburants, id: 100_000_001 });
  assert.match(es, /Prix relevés le 14 déc\./);
  assert.doesNotMatch(es, /Mis à jour/);
});

test('carte des favoris : « €/L » sur chaque prix, l’écart reste en « € »', async () => {
  const { StationCard } = await load('/src/components/StationCard.tsx');
  const text = await withProviders(createElement(StationCard, { station: troisCarburants, selectedFuel: 'Gazole', distanceKm: 1, savings: -0.05 }));
  assert.deepEqual(amounts(text), ['1,799 €/L', '1,899 €/L', '1,689 €/L']);
  assert.match(text, /-0,05 €(?!\/L)/);
});
