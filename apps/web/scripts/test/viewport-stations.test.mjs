import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// Pure module, loaded through Node's type stripping.
import {
  MAX_VIEWPORT_FILES,
  chargerStatus,
  emptyListReason,
  findLoadedStation,
  fitStep,
  loadFiles,
  loadOutcome,
  mapStatus,
  viewportPins,
  viewportPlan,
  visibleCountries,
} from '../../src/lib/viewportStations.ts';

/*
 * The map loads the stations of the visible area when it is moved (SPEC D2,
 * A6-A10, A13). The repository's own dept-bbox.json is the real index.
 */
const REPO_INDEX = JSON.parse(readFileSync(new URL('../../public/data/dept-bbox.json', import.meta.url), 'utf8'));

// Visible area of a 1280×800 map at zoom 13 around a point (~±0.03° lat, ±0.11° lng).
const viewAround = (lat, lng) => ({ south: lat - 0.03, north: lat + 0.03, west: lng - 0.11, east: lng + 0.11 });
const BAYONNE = viewAround(43.4929, -1.4748);
const SAN_SEBASTIAN = viewAround(43.3183, -1.9812);
const FRANCE = { south: 41.3, north: 51.1, west: -5.2, east: 9.6 };

// ─── viewportPlan (A8) ──────────────────────────────────

test('vue de Bayonne → le fichier 64, sans fichier espagnol', () => {
  const plan = viewportPlan(REPO_INDEX, BAYONNE);
  assert.equal(plan.kind, 'files');
  assert.ok(plan.keys.includes('64'), plan.keys.join(','));
  assert.ok(!plan.keys.some((k) => k.startsWith('ES-')), plan.keys.join(','));
});

test('vue décalée sur Saint-Sébastien → ES-20 (la frontière ne bloque rien)', () => {
  const plan = viewportPlan(REPO_INDEX, SAN_SEBASTIAN);
  assert.equal(plan.kind, 'files');
  assert.ok(plan.keys.includes('ES-20'), plan.keys.join(','));
});

test('France entière → tooWide (plus de 12 fichiers), rien à charger', () => {
  const plan = viewportPlan(REPO_INDEX, FRANCE);
  assert.equal(plan.kind, 'tooWide');
  assert.ok(plan.count > MAX_VIEWPORT_FILES);
  assert.equal(MAX_VIEWPORT_FILES, 12);
});

test('seuil : 12 fichiers se chargent, 13 non ; clés triées (même liste = même vue)', () => {
  const index = {};
  for (let i = 0; i < 13; i += 1) index[`D${String(i).padStart(2, '0')}`] = [0, 1, i, i + 0.5];
  const twelve = viewportPlan(index, { south: 0, north: 1, west: 0, east: 11.2 });
  assert.equal(twelve.kind, 'files');
  assert.equal(twelve.keys.length, 12);
  assert.deepEqual(twelve.keys, [...twelve.keys].sort());
  assert.deepEqual(viewportPlan(index, { south: 0, north: 1, west: 0, east: 12.2 }), { kind: 'tooWide', count: 13 });
});

test('vue hors de toute couverture (mer) → aucun fichier, pas tooWide', () => {
  assert.deepEqual(viewportPlan(REPO_INDEX, viewAround(46, -10)), { kind: 'files', keys: [] });
});

test('bornes illisibles → aucun fichier', () => {
  assert.deepEqual(viewportPlan(REPO_INDEX, { south: Number.NaN, north: 1, west: 0, east: 1 }), { kind: 'files', keys: [] });
});

// ─── visibleCountries (bandeau « prix non rafraîchis ») ─

const FR_ID = 64_000_001;
const ES_ID = 100_000_001;
const PT_ID = 200_000_001;
const pos = (id, lat, lng) => ({ id, lat, lng });

test('visibleCountries : les pays des stations DANS la vue, ordre FR, ES, PT, sans doublon', () => {
  const all = [pos(PT_ID, 43.5, -1.5), pos(ES_ID, 43.49, -1.47), pos(ES_ID + 1, 43.49, -1.46), pos(FR_ID, 43.5, -1.47)];
  assert.deepEqual(visibleCountries(REPO_INDEX, BAYONNE, all), ['FR', 'ES', 'PT']);
});

test('visibleCountries : une station chargée mais hors de la vue ne compte pas', () => {
  assert.deepEqual(visibleCountries(REPO_INDEX, BAYONNE, [pos(FR_ID, 43.5, -1.47), pos(ES_ID, 43.338, -1.789)]), ['FR']);
});

test('visibleCountries : zone ES touchée par son seul rectangle, stations françaises en vue → FR (Saint-Jean-Pied-de-Port)', () => {
  const view = viewAround(43.163, -1.237);
  assert.ok(viewportPlan(REPO_INDEX, view).keys.includes('ES-31'), 'le rectangle de la Navarre touche la vue');
  assert.deepEqual(visibleCountries(REPO_INDEX, view, [pos(FR_ID, 43.163, -1.237)]), ['FR']);
});

test('visibleCountries : aucune station en vue, ou stations inconnues (trop large, échec) → les zones', () => {
  const campo = { south: 41.44, north: 41.46, west: -0.17, east: -0.13 };
  assert.deepEqual(visibleCountries(REPO_INDEX, campo, []), ['ES']);
  assert.deepEqual(visibleCountries(REPO_INDEX, SAN_SEBASTIAN, null), ['ES']);
  assert.deepEqual(visibleCountries(REPO_INDEX, viewAround(48.7533, 2.2967), null), ['FR'], 'Antony');
  assert.deepEqual(visibleCountries(REPO_INDEX, FRANCE, null), ['FR', 'ES'], 'vue large : le nord de l’Espagne est à l’écran');
  assert.ok(visibleCountries(REPO_INDEX, viewAround(38.72, -9.14), null).includes('PT'), 'Lisbonne');
});

test('visibleCountries : aucune station en vue → les pays précédents encore plausibles restent (pas de clignotement)', () => {
  const luchon = { south: 42.78, north: 42.8, west: 0.58, east: 0.6 };
  assert.deepEqual(visibleCountries(REPO_INDEX, luchon, []), ['FR', 'ES'], 'les rectangles se chevauchent');
  assert.deepEqual(visibleCountries(REPO_INDEX, luchon, [], ['FR']), ['FR']);
  const campo = { south: 41.44, north: 41.46, west: -0.17, east: -0.13 };
  assert.deepEqual(visibleCountries(REPO_INDEX, campo, [], ['FR']), ['ES'], 'précédent impossible ici : les zones');
});

test('visibleCountries : mer ou bornes illisibles → aucun pays', () => {
  assert.deepEqual(visibleCountries(REPO_INDEX, viewAround(46, -10), []), []);
  assert.deepEqual(visibleCountries(REPO_INDEX, { south: Number.NaN, north: 1, west: 0, east: 1 }, null), []);
});

// ─── loadFiles (A9) ─────────────────────────────────────

const st = (id, extra = {}) => ({
  id,
  lat: 43.3,
  lng: -1.98,
  addr: '',
  city: 'Donostia',
  cp: '20001',
  brand: 'Repsol',
  fuels: { Gazole: { p: 1.5, d: '2026-12-22' } },
  ...extra,
});

test('loadFiles : succès, fichier absent (404) et erreur avec copie en cache ne sont pas des échecs', async () => {
  const reads = {
    'ES-20': { status: 'ok', stations: [st(1), st(2)] },
    'ES-48': { status: 'absent' },
    64: { status: 'error', cached: [st(3)] },
  };
  const r = await loadFiles(['ES-20', 'ES-48', '64'], async (k) => reads[k]);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(r.stations.map((s) => s.id), [1, 2, 3]);
});

test('loadFiles : erreur réseau sans copie → le fichier est en échec, les autres restent', async () => {
  const r = await loadFiles(['ES-20', '64'], async (k) =>
    k === 'ES-20' ? { status: 'error', cached: null } : { status: 'ok', stations: [st(3)] },
  );
  assert.deepEqual(r.failed, ['ES-20']);
  assert.deepEqual(r.stations.map((s) => s.id), [3]);
});

test('loadFiles : une lecture qui lève compte comme un échec sans copie', async () => {
  const r = await loadFiles(['ES-20'], async () => {
    throw new Error('boom');
  });
  assert.deepEqual(r.failed, ['ES-20']);
  assert.deepEqual(r.stations, []);
});

// ─── viewportPins (A6) ──────────────────────────────────

const BASE_OPTS = {
  fuel: 'Gazole',
  brands: new Set(),
  h24Only: false,
  origin: { lat: 43.4929, lng: -1.4748 }, // Bayonne
  radiusKm: 10,
  excludeIds: new Set(),
};

test('viewportPins : les stations du rayon ne sont jamais en double', () => {
  const inRadius = st(10, { lat: 43.49, lng: -1.47 });
  const listed = st(11, { lat: 43.3, lng: -1.98 });
  const far = st(12, { lat: 43.31, lng: -1.99 });
  const pins = viewportPins([inRadius, listed, far], { ...BASE_OPTS, excludeIds: new Set([11]) });
  assert.deepEqual(pins.map((p) => p.station.id), [12]);
});

test('viewportPins : mêmes filtres que la liste (carburant, marques, 24 h/24, prix illisible)', () => {
  const stations = [
    st(1),
    st(2, { fuels: { SP95: { p: 1.6, d: '2026-12-22' } } }),
    st(3, { brand: 'Cepsa' }),
    st(4, { h24: true }),
    st(5, { fuels: { Gazole: { p: Number.NaN, d: '2026-12-22' } } }),
  ];
  assert.deepEqual(viewportPins(stations, BASE_OPTS).map((p) => p.station.id), [1, 3, 4]);
  assert.deepEqual(viewportPins(stations, { ...BASE_OPTS, brands: new Set(['Cepsa']) }).map((p) => p.station.id), [3]);
  assert.deepEqual(viewportPins(stations, { ...BASE_OPTS, h24Only: true }).map((p) => p.station.id), [4]);
});

test('viewportPins : distance depuis la position recherchée, null sans position ; couleurs sur l’ensemble de la vue', () => {
  const cheap = st(1, { fuels: { Gazole: { p: 1.4, d: '2026-12-22' } } });
  const dear = st(2, { fuels: { Gazole: { p: 1.6, d: '2026-12-22' } } });
  const pins = viewportPins([cheap, dear], BASE_OPTS);
  assert.ok(pins.every((p) => p.distance > 40 && p.distance < 50), pins.map((p) => p.distance).join(','));
  const noLoc = viewportPins([cheap, dear], { ...BASE_OPTS, origin: null });
  assert.deepEqual(noLoc.map((p) => p.distance), [null, null]);
  assert.notEqual(noLoc[0].color, noLoc[1].color, 'les deux bouts de l’échelle ont deux couleurs');
});

// ─── mapStatus (A10) ────────────────────────────────────

const IDLE = { viewport: 'idle', loading: false, hasLocation: true, noStationsForFuel: false };

test('mapStatus : une seule puce, par priorité échec > chargement > bienvenue > tooWide > messages existants', () => {
  assert.equal(mapStatus({ ...IDLE, viewport: 'error', loading: true, hasLocation: false, noStationsForFuel: true }), 'viewportError');
  assert.equal(mapStatus({ ...IDLE, viewport: 'loading', hasLocation: false }), 'loading');
  assert.equal(mapStatus({ ...IDLE, loading: true, viewport: 'tooWide' }), 'loading');
  assert.equal(mapStatus({ ...IDLE, viewport: 'tooWide', hasLocation: false }), 'welcome', 'premier lancement à zoom 6');
  assert.equal(mapStatus({ ...IDLE, viewport: 'tooWide', noStationsForFuel: true }), 'tooWide');
  assert.equal(mapStatus({ ...IDLE, noStationsForFuel: true }), 'noStationsFuel');
  assert.equal(mapStatus({ ...IDLE, viewport: 'ready' }), null);
  assert.equal(mapStatus(IDLE), null);
});

// ─── findLoadedStation (A13) ────────────────────────────

test('findLoadedStation : trouve une station ES dans les fichiers chargés, avec la clé de son fichier', () => {
  const files = new Map([
    ['64', [st(64000009)]],
    ['ES-20', [st(100014195), st(100014196)]],
  ]);
  const hit = findLoadedStation(files, 100014196);
  assert.equal(hit.key, 'ES-20');
  assert.equal(hit.station.id, 100014196);
  assert.equal(findLoadedStation(files, 42), null);
  assert.equal(findLoadedStation(new Map(), 42), null);
});

// ─── Échec et derniers prix connus (SPEC D4, D5) ────────

test('loadFiles : une copie est signalée (stale), sans être un échec ; une absence n’est ni l’un ni l’autre', async () => {
  const reads = {
    'ES-20': { status: 'ok', stations: [st(1)] },
    'ES-31': { status: 'error', cached: null },
    'ES-48': { status: 'absent' },
    64: { status: 'error', cached: [st(3)] },
  };
  const r = await loadFiles(['ES-20', 'ES-31', 'ES-48', '64'], async (k) => reads[k]);
  assert.deepEqual(r.failed, ['ES-31']);
  assert.deepEqual(r.stale, ['64']);
  assert.deepEqual(r.stations.map((s) => s.id), [1, 3]);
});

test('loadOutcome : échec (même partiel, ou index illisible) > copie (fichier ou index) > tout est lu', () => {
  const read = { failed: [], stale: [] };
  assert.equal(loadOutcome('ok', read), 'ok');
  assert.equal(loadOutcome('ok', { failed: [], stale: ['64'] }), 'stale');
  assert.equal(loadOutcome('ok', { failed: ['40'], stale: ['64'] }), 'failed');
  assert.equal(loadOutcome('copy', read), 'stale');
  assert.equal(loadOutcome('copy', { failed: ['40'], stale: [] }), 'failed');
  // Fallback geocoding found one department: its neighbours are still unknown.
  assert.equal(loadOutcome('failed', read), 'failed');
});

test('mapStatus : un échec du rayon seul s’affiche, même pendant le chargement de la vue', () => {
  assert.equal(mapStatus({ ...IDLE, viewport: 'ready', radius: 'failed' }), 'viewportError');
  assert.equal(mapStatus({ ...IDLE, viewport: 'loading', radius: 'failed' }), 'viewportError');
  assert.equal(mapStatus({ ...IDLE, viewport: 'error', radius: 'stale' }), 'viewportError', 'échec de la vue seule');
});

test('mapStatus : « derniers prix connus » passe après l’échec et le chargement, avant bienvenue, zoomez et « aucun prix »', () => {
  assert.equal(mapStatus({ ...IDLE, viewport: 'ready', radius: 'stale' }), 'stalePrices');
  assert.equal(mapStatus({ ...IDLE, viewport: 'ready', viewportStale: true }), 'stalePrices');
  assert.equal(mapStatus({ ...IDLE, viewport: 'ready', viewportStale: true, hasLocation: false }), 'stalePrices', 'la bienvenue ne le cache pas');
  assert.equal(mapStatus({ ...IDLE, viewport: 'tooWide', radius: 'stale', noStationsForFuel: true }), 'stalePrices');
  assert.equal(mapStatus({ ...IDLE, loading: true, radius: 'stale' }), 'loading');
  assert.equal(mapStatus({ ...IDLE, viewport: 'error', radius: 'stale', viewportStale: true }), 'viewportError');
});

test('mapStatus : en mode Bornes, l’état du rayon carburant est ignoré', () => {
  assert.equal(mapStatus({ ...IDLE, fuelMode: false, radius: 'failed' }), null);
  assert.equal(mapStatus({ ...IDLE, fuelMode: false, radius: 'stale' }), null);
  assert.equal(mapStatus({ ...IDLE, fuelMode: false, radius: 'failed', loading: true }), 'loading', 'chargement des bornes');
});

// ─── Liste vide (bureau et téléphone) ───────────────────

test('emptyListReason : après un échec, la liste vide ne dit jamais « aucune station »', () => {
  const list = { hasLocation: true, loading: false, failed: false };
  assert.equal(emptyListReason({ ...list, failed: true }), 'failed');
  assert.equal(emptyListReason(list), 'none');
  assert.equal(emptyListReason({ ...list, loading: true }), 'loading');
  assert.equal(emptyListReason({ ...list, loading: true, failed: true }), 'loading', 'nouvel essai en cours');
  assert.equal(emptyListReason({ hasLocation: false, loading: false, failed: false }), 'welcome');
});

// ─── Cadrage automatique (SPEC D5) ──────────────────────

test('fitStep : cadre dès que le chargement est fini, même partiel, ou sans aucune station', () => {
  const load = { ready: true, failed: false, points: 5, movedSinceFailure: false };
  assert.equal(fitStep({ ...load, ready: false }), 'wait');
  assert.equal(fitStep(load), 'fit');
  assert.equal(fitStep({ ...load, failed: true }), 'fit', 'échec partiel : il y a de quoi cadrer');
  assert.equal(fitStep({ ...load, points: 0 }), 'fit', 'zone vraiment vide : rien à attendre');
});

test('fitStep : après un échec total, attend « Réessayer », sauf si l’utilisateur a déplacé la carte', () => {
  const failure = { ready: true, failed: true, points: 0, movedSinceFailure: false };
  assert.equal(fitStep(failure), 'hold');
  // « Réessayer », then the stations.
  assert.equal(fitStep({ ...failure, ready: false }), 'wait');
  assert.equal(fitStep({ ...failure, failed: false, points: 5 }), 'fit');
  // Moved in between: the map must not jump back.
  assert.equal(fitStep({ ...failure, movedSinceFailure: true }), 'drop');
  assert.equal(fitStep({ ready: true, failed: false, points: 5, movedSinceFailure: true }), 'drop');
});

// ─── Puce des bornes (SPEC D6) ──────────────────────────

test('chargerStatus : échec même partiel > dernières données connues > aucune borne ; rien pendant le chargement', () => {
  const s = { loading: false, outcome: 'ok', visible: 4 };
  assert.equal(chargerStatus(s), null);
  assert.equal(chargerStatus({ ...s, visible: 0 }), 'none');
  assert.equal(chargerStatus({ ...s, outcome: 'failed', visible: 0 }), 'failed');
  assert.equal(chargerStatus({ ...s, outcome: 'failed' }), 'failed', 'échec partiel');
  assert.equal(chargerStatus({ ...s, outcome: 'stale' }), 'stale');
  assert.equal(chargerStatus({ ...s, outcome: 'stale', visible: 0 }), 'stale');
  assert.equal(chargerStatus({ ...s, loading: true, outcome: 'failed' }), null);
});
