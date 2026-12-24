import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipelineConfig } from '../lib/config.mjs';
import { COUNTRY_STALE_MS, buildMeta, sourceReport, splitSourceReasons, unofficialKeysReport, workbookSummary } from '../lib/meta.mjs';
import { writeStatus } from '../lib/publish.mjs';

const NOW = new Date('2026-12-23T12:00:00Z');
const hoursAgo = (h, now = NOW) => new Date(now.getTime() - h * 3600_000).toISOString();
const ok = (feed = { id: 'x.gob', official: true }) => ({ status: 'ok', lastUpdate: NOW.toISOString(), stations: 9000, feed });
// Forme réelle de l'erreur ES du 22/12 (fetchSpain → runCountry).
const ES_ERROR = 'no usable Spanish source — energia.serviciosmin.gob.es: time budget of 300 s exceeded (The operation was aborted due to timeout) ; sedeaplicaciones.minetur.gob.es: HTTP 503 for https://sedeaplicaciones.minetur.gob.es/x ; geoportalgasolineras.es: HTTP 503 for https://geoportalgasolineras.es/y ; preciosgasolina.es: disabled (set FUEL_ES_THIRD_PARTY=1 to allow this non-official source)';
const esStale = (h) => ({ country: 'ES', status: 'stale', source: 'live', lastUpdate: hoursAgo(h), stations: 11300, error: ES_ERROR });

// ─── sourceReport (D4) ──────────────────────────────────

test('sourceReport : seuil partagé avec le site, 48 h', () => {
  assert.equal(COUNTRY_STALE_MS, 48 * 3600_000);
});

test('sourceReport : tout à jour → ni avertissement, ni erreur, ni section de résumé', () => {
  const r = sourceReport({ FR: ok(), ES: ok(), PT: ok() }, { now: NOW });
  assert.deepEqual(r, { warnings: [], errors: [], summary: [] });
});

test('sourceReport : ES non mis à jour, données de 47 h → 1 avertissement, 0 erreur', () => {
  const r = sourceReport({ FR: ok(), ES: esStale(47), PT: ok() }, { now: NOW });
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /^ES: prices not updated this run/);
  assert.match(r.warnings[0], /47\.0 h/);
});

test('sourceReport : ES non mis à jour, données de 49 h → 1 erreur', () => {
  const r = sourceReport({ FR: ok(), ES: esStale(49), PT: ok() }, { now: NOW });
  assert.equal(r.warnings.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^ES: published prices are 49\.0 h old \(more than 48 h\)/);
});

test('sourceReport : 48 h pile n’est pas encore une erreur (seuil strict, comme le site)', () => {
  const r = sourceReport({ FR: ok(), ES: esStale(48), PT: ok() }, { now: NOW });
  assert.equal(r.errors.length, 0);
  assert.equal(r.warnings.length, 1);
});

test('sourceReport : pays sans statut ou statut sans date → erreur', () => {
  const missing = sourceReport({ FR: ok(), ES: ok() }, { now: NOW });
  assert.equal(missing.errors.length, 1);
  assert.match(missing.errors[0], /^PT: no status/);
  const undated = sourceReport({ FR: ok(), ES: { ...esStale(1), lastUpdate: null }, PT: ok() }, { now: NOW });
  assert.equal(undated.errors.length, 1);
  assert.match(undated.errors[0], /^ES: .*no valid date/);
  const garbage = sourceReport({ FR: ok(), ES: { ...esStale(1), lastUpdate: 'hier' }, PT: ok() }, { now: NOW });
  assert.equal(garbage.errors.length, 1);
});

test('sourceReport : le résumé nomme le pays, chaque source et sa raison, la date gardée et l’âge', () => {
  const st = esStale(47);
  const text = sourceReport({ FR: ok(), ES: st, PT: ok() }, { now: NOW }).summary.join('\n');
  assert.match(text, /^### Pays non mis à jour/m);
  assert.match(text, /\*\*ES\*\*/);
  assert.match(text, new RegExp(st.lastUpdate.replace(/[.]/g, '\\.')));
  assert.match(text, /47\.0 h/);
  assert.match(text, /avertissement/);
  for (const src of ['energia.serviciosmin.gob.es: time budget', 'sedeaplicaciones.minetur.gob.es: HTTP 503', 'geoportalgasolineras.es: HTTP 503', 'preciosgasolina.es: disabled']) {
    assert.ok(text.includes(src), `source absente du résumé : ${src}`);
  }
  assert.doesNotMatch(text, /\*\*(FR|PT)\*\*/, 'les pays à jour ne sont pas listés');
});

test('sourceReport : le résumé marque l’erreur au-delà de 48 h et le pays sans statut', () => {
  const text = sourceReport({ FR: ok(), ES: esStale(49) }, { now: NOW }).summary.join('\n');
  assert.match(text, /\*\*ES\*\*.*erreur/);
  assert.match(text, /\*\*PT\*\*.*aucun statut/);
});

test('sourceReport : le texte distant ne casse pas le markdown du résumé', () => {
  const st = { ...esStale(1), error: 'boom\n### injecté | <script>' };
  const text = sourceReport({ FR: ok(), ES: st, PT: ok() }, { now: NOW }).summary.join('\n');
  assert.doesNotMatch(text, /^### injecté/m);
  assert.doesNotMatch(text, /<script>/);
});

test('sourceReport : avertissements existants gardés (brands/history, source non officielle)', () => {
  const r = sourceReport({
    FR: ok(), ES: ok({ id: 'preciosgasolina.es', official: false }), PT: ok(),
    brands: { status: 'stale', error: 'Overpass 504' }, history: { status: 'ok' },
  }, { now: NOW });
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.warnings, [
    'brands: Overpass 504 (previous data kept)',
    'ES: published from the NON-OFFICIAL source preciosgasolina.es (official sources unavailable)',
  ]);
  assert.deepEqual(r.summary, []);
});

test('sourceReport : la commande de validation manuelle arrive entière dans le résumé', () => {
  const command = 'gh workflow run update-data.yml -f accept_count_change=ES';
  const error = `rejected by publication guards: 11900 stations vs 9500 previously (×1.25, allowed 0.8–1.2) — check the source, then run: ${command}`;
  const r = sourceReport({ FR: ok(), ES: { ...esStale(1), error }, PT: ok() }, { now: NOW });
  const line = r.summary.find((l) => l.startsWith('  - '));
  assert.ok(line.endsWith(command), line);
  assert.equal(r.errors.length, 0, 'le job reste vert avant 48 h');
});

test('splitSourceReasons : une raison par source, échéance du pays comprise', () => {
  assert.deepEqual(splitSourceReasons('no usable Spanish source — a: x (ECONNRESET) ; b: HTTP 503'), ['a: x (ECONNRESET)', 'b: HTTP 503']);
  assert.deepEqual(
    splitSourceReasons('source deadline of 1020 s exceeded (no usable Spanish source — a: HTTP 503 ; b: not tried (country deadline reached))'),
    ['source deadline of 1020 s exceeded', 'a: HTTP 503', 'b: not tried (country deadline reached)'],
  );
  assert.deepEqual(splitSourceReasons('HTTP 503 for DGEG'), ['HTTP 503 for DGEG']);
  assert.deepEqual(splitSourceReasons(undefined), ['unknown reason']);
});

// ─── Classeur du Geoportal dans le résumé du job (A7) ───

/** Statut ES publié depuis le classeur, avec les nombres mesurés le 24/12/2026. */
const fromWorkbook = (xls = {}) => ({
  ...ok({ id: 'geoportalgasolineras.es', official: true }),
  stats: { badId: 1486, xls: { rows: 11_569, reference: 'live', ids: { reference: 9920, byPosition: 9904, byAddress: 0, matched: 9904 }, kept: 16, keptOldest: '2026-12-21T12:00:00.000Z', retired: 0, ...xls } },
});
/** Espaces insécables des nombres français ramenées à des espaces simples. */
const plain = (lines) => lines.join('\n').replace(/[\u00a0\u202f]/g, ' ');

test('workbookSummary : couverture, lignes sans identifiant, stations gardées et retirées, zéro compris', () => {
  const text = plain(workbookSummary({ FR: ok(), ES: fromWorkbook(), PT: ok() }));
  assert.match(text, /^### Espagne : classeur du Geoportal$/m);
  assert.match(text, /^- Stations publiées retrouvées : 9 904 sur 9 920 \(99,8 %\)$/m);
  assert.match(text, /^- Lignes sans identifiant sûr, non publiées : 1 486$/m);
  assert.match(text, /^- Stations absentes gardées avec leur ancien prix : 16 \(relevé le plus ancien : 2026-12-21T12:00:00\.000Z\)$/m);
  assert.match(text, /^- Stations absentes retirées : 0$/m);
  const none = plain(workbookSummary({ ES: fromWorkbook({ kept: 0, keptOldest: null, retired: 3 }) }));
  assert.match(none, /^- Stations absentes gardées avec leur ancien prix : 0$/m);
  assert.match(none, /^- Stations absentes retirées : 3$/m);
});

test('workbookSummary : dit quand les identifiants viennent des fichiers du dépôt', () => {
  assert.doesNotMatch(plain(workbookSummary({ ES: fromWorkbook() })), /dépôt/);
  assert.match(plain(workbookSummary({ ES: fromWorkbook({ reference: 'checkout' }) })), /fichiers du dépôt/);
});

test('workbookSummary : rien si la source est l’API, si l’Espagne n’a pas été mise à jour ou sans statut', () => {
  assert.deepEqual(workbookSummary({ ES: { ...ok(), stats: { badId: 0 } } }), []);
  assert.deepEqual(workbookSummary({ ES: ok() }), []);
  assert.deepEqual(workbookSummary({ ES: { ...fromWorkbook(), status: 'stale' } }), []);
  assert.deepEqual(workbookSummary({}), []);
});

test('les nombres du classeur ne font échouer ni avertir aucun job', () => {
  const es = { ...fromWorkbook({ kept: 90, retired: 400 }), lastUpdate: NOW.toISOString() };
  assert.deepEqual(sourceReport({ FR: ok(), ES: es, PT: ok() }, { now: NOW }), { warnings: [], errors: [], summary: [] });
});

// ─── Clés non officielles (D12, S11) ────────────────────

const UNOFFICIAL = {
  present: [{ key: 'PT-outros', stations: 3 }],
  gone: [
    { key: 'PT-lisbon', stations: 4, moved: { 'PT-lisboa': 2, 'PT-porto': 1 }, missing: [200_000_042] },
    { key: 'PT-x', unknown: true },
  ],
};

test('unofficialKeysReport : clés présentes et disparues, devenir des stations, « devenir inconnu »', () => {
  const { notices, summary } = unofficialKeysReport({ FR: ok(), ES: ok(), PT: { ...ok(), unofficialKeys: UNOFFICIAL } });
  const text = plain(summary);
  assert.match(text, /^### Clés non officielles$/m);
  assert.match(text, /^- \*\*PT-outros\*\* — publiée : 3 stations, à leur vraie position\.$/m);
  assert.match(text, /^- \*\*PT-lisbon\*\* — disparue : 2 stations rangées sous PT-lisboa, 1 station rangée sous PT-porto, 1 station absente des données publiées \(200000042\)\.$/m);
  assert.match(text, /^- \*\*PT-x\*\* — disparue : devenir inconnu/m);
  assert.equal(notices.length, 3);
  assert.match(notices[1], /PT-lisbon.*PT-lisboa.*200000042/);
});

test('unofficialKeysReport : longue liste d’absentes coupée, avec le total', () => {
  const missing = Array.from({ length: 25 }, (_, i) => i + 1);
  const { summary } = unofficialKeysReport({ FR: { ...ok(), unofficialKeys: { present: [], gone: [{ key: '00', stations: 25, moved: {}, missing }] } } });
  assert.match(plain(summary), /25 stations absentes des données publiées \(1, 2, .*20, \+5\)/);
});

test('unofficialKeysReport : rien quand tout est officiel ou que le pays n’a pas été publié', () => {
  assert.deepEqual(unofficialKeysReport({ FR: ok(), ES: ok(), PT: ok() }), { notices: [], summary: [] });
  assert.deepEqual(unofficialKeysReport({}), { notices: [], summary: [] });
  assert.deepEqual(unofficialKeysReport({ PT: { ...ok(), status: 'stale', unofficialKeys: UNOFFICIAL } }), { notices: [], summary: [] });
});

test('unofficialKeysReport : le texte distant ne casse pas le markdown', () => {
  const key = 'x|<img src=x>\n# titre';
  const { summary } = unofficialKeysReport({ FR: { ...ok(), unofficialKeys: { present: [{ key, stations: 1 }], gone: [{ key, stations: 1, moved: {}, missing: ['<b>|\n7'] }] } } });
  const items = summary.filter((l) => l.startsWith('- '));
  assert.equal(items.length, 2);
  for (const line of items) assert.doesNotMatch(line, /[<|\n]/);
});

test('meta.json : contrat public sans nouveau champ', () => {
  const meta = buildMeta({ statuses: { FR: ok(), ES: ok(), PT: { ...ok(), unofficialKeys: UNOFFICIAL } }, previousMeta: null, now: NOW });
  assert.deepEqual(Object.keys(meta).sort(), ['countries', 'generatedAt', 'lastUpdate']);
  assert.deepEqual(Object.keys(meta.countries.PT).sort(), ['feed', 'lastUpdate', 'stations', 'status']);
});

// ─── finalize-meta.mjs --check-sources (S3) ─────────────

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'finalize-meta.mjs');

test('finalize-meta.mjs : la section du classeur est écrite dans le résumé du job, sortie 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-finalize-'));
  try {
    const env = { ...process.env, FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: '', GITHUB_STEP_SUMMARY: join(dir, 'summary.md') };
    delete env.GITHUB_ACTIONS;
    const cfg = pipelineConfig(env);
    const now = new Date().toISOString();
    for (const [name, st] of Object.entries({ FR: ok(), ES: fromWorkbook(), PT: ok() })) writeStatus(cfg, name, { ...st, lastUpdate: now });
    mkdirSync(cfg.deptDir, { recursive: true });
    const keys = ['75', 'ES-28', 'PT-lisboa'];
    keys.forEach((k, i) => writeFileSync(join(cfg.deptDir, `${k}.json`), JSON.stringify([{ id: i + 1, lat: 40, lng: -3, fuels: { Gazole: { p: 1.5, d: '2026-12-24' } } }])));
    writeFileSync(join(cfg.dataDir, 'dept-bbox.json'), JSON.stringify(Object.fromEntries(keys.map((k) => [k, [0, 0, 0, 0]]))));

    const res = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    const text = plain([readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')]);
    assert.match(text, /### Données publiées[\s\S]*\n\n### Espagne : classeur du Geoportal\n\n- Stations publiées retrouvées : 9 904 sur 9 920/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('finalize-meta.mjs : clés non officielles dans le résumé et en notice, sortie 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-finalize-'));
  try {
    const env = { ...process.env, FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: '', GITHUB_STEP_SUMMARY: join(dir, 'summary.md'), GITHUB_ACTIONS: 'true' };
    const cfg = pipelineConfig(env);
    const now = new Date().toISOString();
    for (const [name, st] of Object.entries({ FR: ok(), ES: ok(), PT: { ...ok(), unofficialKeys: UNOFFICIAL } })) writeStatus(cfg, name, { ...st, lastUpdate: now });
    mkdirSync(cfg.deptDir, { recursive: true });
    const keys = ['75', 'ES-28', 'PT-outros'];
    keys.forEach((k, i) => writeFileSync(join(cfg.deptDir, `${k}.json`), JSON.stringify([{ id: i + 1, lat: 40, lng: -3, fuels: { Gazole: { p: 1.5, d: '2026-12-24' } } }])));
    writeFileSync(join(cfg.dataDir, 'dept-bbox.json'), JSON.stringify(Object.fromEntries(keys.map((k) => [k, [0, 0, 0, 0]]))));
    const res = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /\n\n### Clés non officielles\n\n[\s\S]*- \*\*PT-outros\*\*/);
    assert.match(res.stderr + res.stdout, /^::notice::PT: unofficial key PT-outros/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function runCheckSources(statuses) {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-check-sources-'));
  try {
    const env = { ...process.env, FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: '', GITHUB_STEP_SUMMARY: join(dir, 'summary.md') };
    delete env.GITHUB_ACTIONS;
    const cfg = pipelineConfig(env);
    // writtenAt = maintenant (readStatuses ignore les statuts de plus de 6 h).
    for (const [name, st] of Object.entries(statuses)) writeStatus(cfg, name, st);
    writeFileSync(env.GITHUB_STEP_SUMMARY, '');
    const res = spawnSync(process.execPath, [SCRIPT, '--check-sources'], { env, encoding: 'utf8' });
    return { ...res, summary: readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('--check-sources : panne ES de moins de 48 h → avertissement, résumé écrit, sortie 0', () => {
  const now = new Date();
  const fresh = { status: 'ok', lastUpdate: now.toISOString(), stations: 9000 };
  const res = runCheckSources({ FR: fresh, ES: { ...esStale(0), lastUpdate: hoursAgo(47, now) }, PT: fresh });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /\[warning\] ES: prices not updated this run/);
  assert.match(res.summary, /### Pays non mis à jour/);
  assert.match(res.summary, /sedeaplicaciones\.minetur\.gob\.es: HTTP 503/);
});

test('--check-sources : données ES de plus de 48 h → erreur, sortie 1', () => {
  const now = new Date();
  const fresh = { status: 'ok', lastUpdate: now.toISOString(), stations: 9000 };
  const res = runCheckSources({ FR: fresh, ES: { ...esStale(0), lastUpdate: hoursAgo(49, now) }, PT: fresh });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\[error\] ES: published prices are 49\.0 h old/);
  assert.match(res.summary, /\*\*ES\*\*.*erreur/);
});

test('--check-sources : tout à jour → sortie 0, aucune section de panne', () => {
  const fresh = { status: 'ok', lastUpdate: new Date().toISOString(), stations: 9000 };
  const res = runCheckSources({ FR: fresh, ES: fresh, PT: fresh });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.summary, '');
});
