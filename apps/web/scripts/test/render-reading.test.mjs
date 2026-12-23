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
