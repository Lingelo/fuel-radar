import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError, USER_AGENT, fetchJson, fetchWithRetry, retryDelayMs } from '../lib/http.mjs';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OVERPASS_URL, fetchOSMBrands, mergeBrands, parseOverpassBrands, refreshBrands } from '../lib/overpass.mjs';

const silent = { log() {}, warn() {} };
const noSleep = async () => {};

/** Fake fetch answering from a list of responses (or errors) and recording calls. */
function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (next instanceof Error) throw next;
    return next();
  };
  return { impl, calls };
}
const json = (body, status = 200, headers = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const text = (body, status) => () => new Response(body, { status });

test('fetchWithRetry envoie un User-Agent descriptif (le UA « node » par défaut reçoit 406)', async () => {
  const { impl, calls } = fakeFetch([json({ ok: true })]);
  await fetchWithRetry('https://example.test/x', { fetchImpl: impl, sleep: noSleep, log: silent });
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get('user-agent'), USER_AGENT);
  assert.match(USER_AGENT, /github\.com\/lingelo\/fuel-radar/);
  assert.doesNotMatch(USER_AGENT, /@/, 'pas d’e-mail dans le UA');
});

test('fetchWithRetry : 406 non relancé (erreur client définitive)', async () => {
  const { impl, calls } = fakeFetch([text('Not Acceptable', 406)]);
  await assert.rejects(
    fetchWithRetry('https://example.test/x', { fetchImpl: impl, sleep: noSleep, log: silent, attempts: 4 }),
    (err) => err instanceof HttpError && err.status === 406 && err.retryable === false,
  );
  assert.equal(calls.length, 1);
});

test('fetchWithRetry : 503 puis 200 → relancé avec délai, réussit', async () => {
  const delays = [];
  const { impl, calls } = fakeFetch([text('busy', 503), json({ ok: 1 })]);
  const res = await fetchWithRetry('https://example.test/x', {
    fetchImpl: impl, log: silent, baseDelayMs: 1000, sleep: async (ms) => { delays.push(ms); },
  });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [1000]);
});

test('fetchWithRetry : erreur réseau relancée, abandon après N tentatives', async () => {
  const { impl, calls } = fakeFetch([new TypeError('fetch failed')]);
  await assert.rejects(fetchWithRetry('https://example.test/x', { fetchImpl: impl, sleep: noSleep, log: silent, attempts: 3 }), /fetch failed/);
  assert.equal(calls.length, 3);
});

test('retryDelayMs : exponentiel, plafonné, respecte Retry-After', () => {
  assert.equal(retryDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 10_000 }), 1000);
  assert.equal(retryDelayMs(3, { baseDelayMs: 1000, maxDelayMs: 10_000 }), 4000);
  assert.equal(retryDelayMs(10, { baseDelayMs: 1000, maxDelayMs: 10_000 }), 10_000);
  assert.equal(retryDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 60_000, retryAfter: '7' }), 7000);
  assert.equal(retryDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 5000, retryAfter: '120' }), 5000);
});

test('fetchJson : JSON invalide relancé puis erreur explicite', async () => {
  const { impl, calls } = fakeFetch([text('<html>maintenance</html>', 200)]);
  await assert.rejects(fetchJson('https://example.test/x', { fetchImpl: impl, sleep: noSleep, log: silent, attempts: 2 }), /JSON/);
  assert.equal(calls.length, 2);
});

test('Overpass : requête POST form-encoded, Accept JSON, UA descriptif', async () => {
  const { impl, calls } = fakeFetch([json({ elements: [] })]);
  await fetchOSMBrands({ fetchImpl: impl, sleep: noSleep, log: silent });
  const { url, init } = calls[0];
  const headers = new Headers(init.headers);
  assert.equal(url, OVERPASS_URL);
  assert.equal(init.method, 'POST');
  assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded');
  assert.equal(headers.get('accept'), 'application/json');
  assert.equal(headers.get('user-agent'), USER_AGENT);
  assert.match(decodeURIComponent(init.body), /^data=\[out:json\]/);
});

test('Overpass en 406 : pas d’exception, une seule tentative, ok=false', async () => {
  const { impl, calls } = fakeFetch([text('Not Acceptable', 406)]);
  const r = await fetchOSMBrands({ fetchImpl: impl, sleep: noSleep, log: silent });
  assert.equal(r.ok, false);
  assert.equal(r.brands.size, 0);
  assert.match(r.error, /406/);
  assert.equal(calls.length, 1);
});

test('Overpass en 504 répété : relances puis ok=false, sans exception', async () => {
  const { impl, calls } = fakeFetch([text('timeout', 504)]);
  const r = await fetchOSMBrands({ fetchImpl: impl, sleep: noSleep, log: silent });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 2, "2 tentatives : le budget Overpass tient dans l’échéance FR");
});

test('Overpass : réponse sans « elements » = échec (pas une carte vide silencieuse)', async () => {
  const { impl } = fakeFetch([json({ remark: 'runtime error: Query timed out' })]);
  const r = await fetchOSMBrands({ fetchImpl: impl, sleep: noSleep, log: silent, attempts: 1 });
  assert.equal(r.ok, false);
});

test('parseOverpassBrands normalise et ignore les refs invalides', () => {
  const brands = parseOverpassBrands({
    elements: [
      { tags: { 'ref:FR:prix-carburants': '18200011', brand: 'Total Access' } },
      { tags: { 'ref:FR:prix-carburants': '5100009', operator: 'E.Leclerc' } },
      { tags: { 'ref:FR:prix-carburants': 'abc', brand: 'Shell' } },
      { tags: { brand: 'BP' } },
    ],
  });
  assert.deepEqual([...brands], [[18200011, 'TotalEnergies'], [5100009, 'Leclerc']]);
});

test('mergeBrands : le cache est réutilisé, OSM prioritaire', () => {
  const cached = new Map([[1, 'Esso'], [2, 'BP']]);
  const merged = mergeBrands(cached, new Map([[2, 'Shell'], [3, 'Avia']]));
  assert.deepEqual([...merged].sort(), [[1, 'Esso'], [2, 'Shell'], [3, 'Avia']]);
  assert.deepEqual([...mergeBrands(cached, new Map())], [...cached]);
});

test('fetchWithRetry : l’échéance globale (signal) arrête les relances et l’attente', async () => {
  const ctrl = new AbortController();
  const { impl, calls } = fakeFetch([text('busy', 503)]);
  const sleep = async () => { ctrl.abort(new Error('deadline')); };
  await assert.rejects(fetchWithRetry('https://example.test/x', { fetchImpl: impl, sleep, log: silent, attempts: 5, signal: ctrl.signal }), /deadline/);
  assert.equal(calls.length, 1);
});

test('refreshBrands : Overpass en 406 → cache réutilisé, fichier inchangé ; succès → fusion écrite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-brands-'));
  try {
    const file = join(dir, 'brands-cache.json');
    const original = JSON.stringify({ 18200011: 'TotalEnergies', 5100009: 'Esso' });
    writeFileSync(file, original);

    const down = await refreshBrands(file, { fetchImpl: fakeFetch([text('Not Acceptable', 406)]).impl, sleep: noSleep, log: silent });
    assert.equal(down.status.status, 'stale');
    assert.match(down.status.error, /406/);
    assert.equal(down.brands.get(18200011), 'TotalEnergies');
    assert.equal(readFileSync(file, 'utf8'), original, 'pas de réécriture → pas de commit');

    const up = await refreshBrands(file, { fetchImpl: fakeFetch([json({ elements: [{ tags: { 'ref:FR:prix-carburants': '5100009', brand: 'SHELL' } }] })]).impl, sleep: noSleep, log: silent });
    assert.equal(up.status.status, 'ok');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { 18200011: 'TotalEnergies', 5100009: 'Shell' });

    writeFileSync(file, '{corrupt');
    const corrupt = await refreshBrands(file, { fetchImpl: fakeFetch([text('x', 406)]).impl, sleep: noSleep, log: silent });
    assert.equal(corrupt.brands.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
