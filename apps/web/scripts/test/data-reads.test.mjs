import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

/*
 * What a data file read says (SPEC D1-D3): read, absent, or failed with the
 * last good copy. The REAL modules (they read import.meta.env, so Vite loads
 * them), a fake network: `fetch` answers from a script, `caches` plays the
 * service worker's cache. Every test gets fresh modules: an empty memory, like
 * an application that has just started.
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

const REAL = ['fetch', 'caches', 'localStorage'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

/** URLs asked for, in order. */
let requests;
/** Path (after /data/) → list of answers; the last one is repeated. */
let answers;

beforeEach(() => {
  server.moduleGraph.invalidateAll();
  requests = [];
  answers = {};
  setGlobal('localStorage', { getItem: () => 'fr', setItem: () => {} });
  delete globalThis.caches;
  setGlobal('fetch', async (url) => {
    const path = String(url).replace(/^.*\/data\//, '');
    requests.push(path);
    const list = answers[path];
    if (!list) throw new Error(`unexpected request: ${path}`);
    const answer = list.length > 1 ? list.shift() : list[0];
    return answer();
  });
});
afterEach(() => {
  for (const [name, descriptor] of REAL) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

const load = (path) => server.ssrLoadModule(path);
const loadData = () => load('/src/lib/data.ts');

const json = (body) => () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
const html = (status) => () => new Response('<!doctype html><title>Oups</title>', { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const status = (code) => () => new Response('{}', { status: code, headers: { 'content-type': 'application/json' } });
const offline = () => {
  throw new TypeError('Failed to fetch');
};

/** The service worker's cache: path → Response factory. */
const browserCache = (entries, seen = []) =>
  setGlobal('caches', {
    match: async (url, options) => {
      const path = String(url).replace(/^.*\/data\//, '');
      seen.push([path, options]);
      return entries[path]?.();
    },
  });

const STATIONS = [{ id: 1, lat: 43.3, lng: -1.98, addr: '', city: 'Donostia', cp: '20001', fuels: { Gazole: { p: 1.5, d: '2026-12-22' } } }];
const OLDER = [{ ...STATIONS[0], fuels: { Gazole: { p: 1.4, d: '2026-12-20' } } }];
const FILE = 'departments/ES-20.json';

test('les modules sont neufs à chaque test', async () => {
  const first = await loadData();
  server.moduleGraph.invalidateAll();
  assert.notEqual(first, await loadData());
});

// ─── Fichier de stations : échec (S1) ───────────────────

describe('fichier de stations : une réponse en erreur est un échec, un nouvel essai refait la requête', () => {
  const failures = {
    'HTTP 503': status(503),
    'HTTP 503 en HTML (page d’erreur de l’hébergeur)': html(503),
    'HTTP 500': status(500),
    'HTTP 429': status(429),
    'HTTP 403': status(403),
    'JSON illisible': () => new Response('[{"id": 1,', { status: 200, headers: { 'content-type': 'application/json' } }),
    'objet reçu à la place d’un tableau': json({ message: 'maintenance' }),
    'autre type de contenu': () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }),
    'réseau coupé': offline,
  };
  for (const [name, failure] of Object.entries(failures)) {
    test(name, async () => {
      answers[FILE] = [failure, json(STATIONS)];
      const { readDepartment } = await loadData();
      assert.deepEqual(await readDepartment('ES-20'), { status: 'error', cached: null });
      assert.deepEqual(await readDepartment('ES-20'), { status: 'ok', stations: STATIONS });
      assert.deepEqual(requests, [FILE, FILE]);
    });
  }
});

describe('France, Espagne, Portugal : 503 puis 200 = échec puis stations ; 404 = zone sans station', () => {
  for (const key of ['75', '2A', 'ES-28', 'PT-lisboa']) {
    test(key, async () => {
      const file = `departments/${key}.json`;
      answers[file] = [html(503), json(STATIONS), html(404)];
      const { readDepartment, invalidateStations } = await loadData();
      assert.deepEqual(await readDepartment(key), { status: 'error', cached: null });
      assert.deepEqual(await readDepartment(key), { status: 'ok', stations: STATIONS });
      invalidateStations();
      assert.deepEqual(await readDepartment(key), { status: 'absent' });
      assert.deepEqual(requests, [file, file, file]);
    });
  }
});

// ─── Fichier de stations : absent (S2) ──────────────────

describe('fichier inexistant : zone sans station, connue après une seule requête', () => {
  for (const [name, answer] of Object.entries({ 'HTTP 404': html(404), 'page HTML de repli en 200': html(200) })) {
    test(name, async () => {
      answers[FILE] = [answer];
      const { readDepartment } = await loadData();
      assert.deepEqual(await readDepartment('ES-20'), { status: 'absent' });
      assert.deepEqual(await readDepartment('ES-20'), { status: 'absent' });
      assert.deepEqual(requests, [FILE]);
    });
  }

  test('404 puis 503 après un rafraîchissement : échec, l’ancienne absence n’est pas une copie de prix', async () => {
    answers[FILE] = [html(404), status(503)];
    const { readDepartment, invalidateStations, loadedDepartments } = await loadData();
    await readDepartment('ES-20');
    assert.deepEqual(loadedDepartments(), []);
    invalidateStations();
    assert.deepEqual(await readDepartment('ES-20'), { status: 'error', cached: null });
  });
});

test('fichier lu : gardé pour toute la génération ; deux lectures en même temps partagent la requête', async () => {
  answers[FILE] = [json(STATIONS)];
  const { readDepartment } = await loadData();
  const [a, b] = await Promise.all([readDepartment('ES-20'), readDepartment('ES-20')]);
  assert.deepEqual([a.status, b.status], ['ok', 'ok']);
  await readDepartment('ES-20');
  assert.deepEqual(requests, [FILE]);
});

// ─── Dernière bonne copie (S3) ──────────────────────────

test('503 après une lecture réussie : la copie de mémoire est rendue, comme un échec, puis relue', async () => {
  answers[FILE] = [json(OLDER), status(503), json(STATIONS)];
  const { readDepartment, invalidateStations } = await loadData();
  await readDepartment('ES-20');
  invalidateStations();
  assert.deepEqual(await readDepartment('ES-20'), { status: 'error', cached: OLDER });
  assert.deepEqual(await readDepartment('ES-20'), { status: 'ok', stations: STATIONS });
  assert.equal(requests.length, 3);
});

test('503 après un redémarrage : la copie du navigateur est rendue, visible par la fiche, mais toujours relue', async () => {
  const seen = [];
  browserCache({ [FILE]: json(OLDER) }, seen);
  answers[FILE] = [status(503), json(STATIONS)];
  const { readDepartment, loadedDepartments } = await loadData();
  assert.deepEqual(await readDepartment('ES-20'), { status: 'error', cached: OLDER });
  assert.deepEqual(seen, [[FILE, { ignoreVary: true }]]);
  assert.deepEqual(loadedDepartments(), [['ES-20', OLDER]]);
  assert.deepEqual(await readDepartment('ES-20'), { status: 'ok', stations: STATIONS });
  assert.deepEqual(loadedDepartments(), [['ES-20', STATIONS]]);
  assert.equal(requests.length, 2);
});

test('lecture réussie ou fichier absent : le cache du navigateur n’est pas consulté', async () => {
  const seen = [];
  browserCache({ [FILE]: json(OLDER), 'departments/ES-48.json': json(OLDER) }, seen);
  answers[FILE] = [json(STATIONS)];
  answers['departments/ES-48.json'] = [html(404)];
  const { readDepartment } = await loadData();
  assert.equal((await readDepartment('ES-20')).status, 'ok');
  assert.equal((await readDepartment('ES-48')).status, 'absent');
  assert.deepEqual(seen, []);
});

describe('copie du navigateur inutilisable : échec sans copie, sans plantage', () => {
  const caches = {
    'page HTML': { match: async () => html(200)() },
    'objet au lieu d’un tableau': { match: async () => json({})() },
    'JSON illisible': { match: async () => new Response('[', { headers: { 'content-type': 'application/json' } }) },
    'rien en cache': { match: async () => undefined },
    'accès refusé (navigation privée)': {
      match: async () => {
        throw new DOMException('denied', 'SecurityError');
      },
    },
    'API absente': undefined,
  };
  for (const [name, value] of Object.entries(caches)) {
    test(name, async () => {
      if (value) setGlobal('caches', value);
      answers[FILE] = [status(503)];
      const { readDepartment, loadedDepartments } = await loadData();
      assert.deepEqual(await readDepartment('ES-20'), { status: 'error', cached: null });
      assert.deepEqual(loadedDepartments(), []);
    });
  }
});

test('un ancien échec lent n’efface pas une lecture plus récente', async () => {
  let failLate;
  const slow = () => new Promise((_, reject) => (failLate = () => reject(new TypeError('Failed to fetch'))));
  answers[FILE] = [slow, json(STATIONS)];
  const { readDepartment, invalidateStations } = await loadData();
  const old = readDepartment('ES-20');
  invalidateStations();
  assert.equal((await readDepartment('ES-20')).status, 'ok');
  failLate();
  await old;
  assert.deepEqual(await readDepartment('ES-20'), { status: 'ok', stations: STATIONS });
  assert.equal(requests.length, 2, 'la lecture récente reste en mémoire');
});

test('une ancienne lecture lente ne remplace pas une lecture plus récente', async () => {
  let answerLate;
  const slow = () => new Promise((resolve) => (answerLate = () => resolve(json(OLDER)())));
  answers[FILE] = [slow, json(STATIONS)];
  const { readDepartment, invalidateStations } = await loadData();
  const old = readDepartment('ES-20');
  invalidateStations();
  await readDepartment('ES-20');
  answerLate();
  await old;
  assert.deepEqual(await readDepartment('ES-20'), { status: 'ok', stations: STATIONS });
});

// ─── Historiques, méta, index : même règle (S4) ─────────

const DEPT_HISTORY = { 1: { Gazole: [[1766361600000, 1.5]] } };
const NATIONAL = { fuels: { Gazole: [[1766361600000, 1.5]] }, updated: '2026-12-22' };
const COUNTRIES = { countries: { ES: { Gazole: [[1766361600000, 1.5]] } } };
const META = { lastUpdate: '2026-12-24T05:00:00Z' };

describe('historiques et méta : 503 puis 200 = échec, puis lecture, deux requêtes', () => {
  const readers = [
    ['historique d’un département', 'history/64.json', DEPT_HISTORY, (m) => m.readDeptHistory('64'), 'invalidateHistory'],
    ['historique national', 'history.json', NATIONAL, (m) => m.readNationalHistory(), 'invalidateHistory'],
    ['historique par pays', 'history-countries.json', COUNTRIES, (m) => m.readCountriesHistory(), 'invalidateHistory'],
    ['méta', 'meta.json', META, (m) => m.readMeta(), 'invalidateStations'],
  ];
  for (const [name, path, body, read, invalidate] of readers) {
    test(name, async () => {
      answers[path] = [status(503), json(body), html(503)];
      const m = await loadData();
      assert.deepEqual(await read(m), { status: 'error', cached: null });
      assert.deepEqual(await read(m), { status: 'ok', data: body });
      assert.deepEqual(requests, [path, path]);
      m[invalidate]();
      assert.deepEqual(await read(m), { status: 'error', cached: body }, 'dernière bonne copie');
    });

    test(`${name} : 404 = absent ; tableau reçu = échec`, async () => {
      answers[path] = [html(404), json([])];
      const m = await loadData();
      assert.deepEqual(await read(m), { status: 'absent' });
      assert.deepEqual(await read(m), { status: 'absent' });
      assert.equal(requests.length, 1);
      m[invalidate]();
      assert.deepEqual(await read(m), { status: 'error', cached: null });
    });
  }
});

describe('index des zones', () => {
  const INDEX = { 'ES-20': [43, 43.4, -2.6, -1.7] };
  const loadIndex = () => load('/src/lib/deptIndex.ts');

  for (const [name, answer] of Object.entries({ 503: status(503), '404 (il existe toujours)': html(404), 'page HTML': html(200), 'tableau': json([]), 'JSON de maintenance': json({ message: 'maintenance' }), 'index vide': json({}), 'zone incomplète': json({ ...INDEX, 64: [43, 43.5, null, -0.1] }) })) {
    test(`${name} : échec, un nouvel essai refait la requête`, async () => {
      answers['dept-bbox.json'] = [answer, json(INDEX)];
      const { readDeptBbox } = await loadIndex();
      assert.deepEqual(await readDeptBbox(), { status: 'error', cached: null });
      assert.deepEqual(await readDeptBbox(), { status: 'ok', data: INDEX });
      await readDeptBbox();
      assert.equal(requests.length, 2, 'lu : gardé pour la session');
    });
  }

  test('copie du navigateur : rendue, pas mémorisée comme une lecture réussie', async () => {
    browserCache({ 'dept-bbox.json': json(INDEX) });
    answers['dept-bbox.json'] = [status(503)];
    const { readDeptBbox } = await loadIndex();
    assert.deepEqual(await readDeptBbox(), { status: 'error', cached: INDEX });
    assert.deepEqual(await readDeptBbox(), { status: 'error', cached: INDEX });
    assert.equal(requests.length, 2);
  });
});

// ─── meta.json partagé par les écrans (R5) ──────────────

describe('méta partagée (useMeta)', () => {
  const loadMetaHook = () => load('/src/hooks/useMeta.ts');

  test('503 puis 200 : le prochain écran redemande, sans attendre le rafraîchissement', async () => {
    answers['meta.json'] = [status(503), json(META)];
    const { loadMeta, currentMeta } = await loadMetaHook();
    await loadMeta(0);
    assert.equal(currentMeta().meta, null);
    await loadMeta(0);
    assert.deepEqual(currentMeta().meta, META);
    await loadMeta(0);
    assert.deepEqual(requests, ['meta.json', 'meta.json'], 'lue : plus rien à demander');
  });

  test('copie gardée en échec : affichée avec son heure de lecture, puis relue', async () => {
    browserCache({ 'meta.json': json(META) });
    answers['meta.json'] = [status(503), json({ ...META, lastUpdate: '2026-12-24T09:00:00Z' })];
    const { loadMeta, currentMeta } = await loadMetaHook();
    await loadMeta(0);
    assert.deepEqual(currentMeta().meta, META);
    assert.ok(currentMeta().at > 0);
    await loadMeta(0);
    assert.equal(currentMeta().meta.lastUpdate, '2026-12-24T09:00:00Z');
  });

  test('cinquante cartes à l’écran pendant une panne : une seule requête', async () => {
    answers['meta.json'] = [status(503)];
    const { loadMeta } = await loadMetaHook();
    await Promise.all(Array.from({ length: 50 }, () => loadMeta(0)));
    assert.equal(requests.length, 1);
  });

  test('« Réessayer » redemande méta seulement si la dernière lecture a échoué', async () => {
    answers['meta.json'] = [status(503), json(META)];
    const { loadMeta, retryMeta, currentMeta } = await loadMetaHook();
    await loadMeta(3);
    await retryMeta();
    assert.deepEqual(currentMeta().meta, META);
    await retryMeta();
    assert.equal(requests.length, 2);
  });
});

// ─── Bornes (R6) ────────────────────────────────────────

describe('bornes : même règle que les stations', () => {
  const loadEv = () => load('/src/lib/ev.ts');
  const source = { name: 'IRVE', url: 'https://example.test', licence: 'LO', licenceUrl: 'https://example.test' };
  const country = (code, tiles) => ({ country: code, status: 'ok', source, tiles });
  const EV_META = { countries: { FR: country('FR', { a: [43, 44, -2, -1], b: [43, 44, -2, -1] }) } };
  const borne = (id) => ({ id, lat: 43.5, lng: -1.5, kw: 150 });
  const around = (m) => m.fetchEvAround(43.5, -1.5, 10);
  const ids = (r) => r.stations.map((s) => s.id);

  test('tuile en 503 puis 200 : échec annoncé, les autres tuiles restent, puis tout est lu', async () => {
    answers['ev/meta.json'] = [json(EV_META)];
    answers['ev/FR/a.json'] = [json([borne('FR1')])];
    answers['ev/FR/b.json'] = [status(503), json([borne('FR2')])];
    const m = await loadEv();
    const first = await around(m);
    assert.deepEqual([ids(first), first.outcome], [['FR1'], 'failed']);
    const second = await around(m);
    assert.deepEqual([ids(second), second.outcome], [['FR1', 'FR2'], 'ok']);
    assert.equal(requests.filter((r) => r === 'ev/FR/b.json').length, 2);
    assert.equal(requests.filter((r) => r === 'ev/FR/a.json').length, 1, 'la tuile lue n’est pas redemandée');
  });

  test('tuile en 404 : vide, sans échec', async () => {
    answers['ev/meta.json'] = [json(EV_META)];
    answers['ev/FR/a.json'] = [json([borne('FR1')])];
    answers['ev/FR/b.json'] = [html(404)];
    const r = await around(await loadEv());
    assert.deepEqual([ids(r), r.outcome], [['FR1'], 'ok']);
  });

  test('503 après une lecture réussie : dernières données connues', async () => {
    answers['ev/meta.json'] = [json(EV_META)];
    answers['ev/FR/a.json'] = [json([borne('FR1')]), status(503)];
    answers['ev/FR/b.json'] = [json([])];
    const m = await loadEv();
    await around(m);
    m.invalidateEv();
    const r = await around(m);
    assert.deepEqual([ids(r), r.outcome], [['FR1'], 'stale']);
  });

  test('méta des bornes en échec : échec ; servie par une copie : dernières données connues', async () => {
    answers['ev/meta.json'] = [status(503), json(EV_META), html(503)];
    answers['ev/FR/a.json'] = [json([borne('FR1')])];
    answers['ev/FR/b.json'] = [json([])];
    const m = await loadEv();
    const down = await around(m);
    assert.deepEqual([down.meta, down.outcome], [null, 'failed']);
    assert.equal((await around(m)).outcome, 'ok');
    m.invalidateEv();
    const copy = await around(m);
    assert.deepEqual([ids(copy), copy.outcome], [['FR1'], 'stale']);
  });

  test('méta des bornes absente ou sans pays : bornes indisponibles, comme avant', async () => {
    for (const answer of [html(404), json({ version: 1 })]) {
      server.moduleGraph.invalidateAll();
      answers['ev/meta.json'] = [answer];
      const r = await around(await loadEv());
      assert.deepEqual([r.meta, r.stations, r.outcome], [null, [], 'failed']);
    }
  });
});
