import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * scripts/ci/*.sh with a fake `gh` on PATH (the GitHub API cannot be called
 * from tests): latest Pages artifact → site extracted; carry-over of data/ev
 * into FUEL_DATA_DIR; no artifact → live mirror fallback, never a failure.
 */

const CI = join(dirname(fileURLToPath(import.meta.url)), '..', 'ci');
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fuel-ci-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Built site + its artifact.tar, and a fake gh serving it as run 4242 (or nothing). */
function fakeGh({ withArtifact = true, withEv = true } = {}) {
  const site = join(dir, 'built');
  mkdirSync(join(site, 'data', 'ev', 'FR'), { recursive: true });
  writeFileSync(join(site, 'index.html'), '<!doctype html>');
  writeFileSync(join(site, 'data', 'meta.json'), '{"lastUpdate":"2026-12-09T20:00:00Z"}');
  if (withEv) {
    writeFileSync(join(site, 'data', 'ev', 'meta.json'), '{"version":1,"countries":{}}');
    writeFileSync(join(site, 'data', 'ev', 'FR', 'index.json'), '{"country":"FR"}');
  } else {
    rmSync(join(site, 'data', 'ev'), { recursive: true });
  }
  const store = join(dir, 'store');
  mkdirSync(store);
  const tar = spawnSync('tar', ['-cf', join(store, 'artifact.tar'), '-C', site, '.']);
  assert.equal(tar.status, 0, String(tar.stderr));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env bash
echo "$*" >> "${join(dir, 'gh.log')}"
case "$1" in
  api) ${withArtifact ? 'echo 4242' : 'echo ""'} ;;
  run) while [ $# -gt 0 ]; do if [ "$1" = "-D" ]; then mkdir -p "$2"; cp "${join(store, 'artifact.tar')}" "$2/"; fi; shift; done ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'owner/repo', GH_TOKEN: 'x', FUEL_LIVE_BASE_URL: '' } };
}

test('last-pages-site : dernier artefact github-pages extrait (site complet)', () => {
  const { env } = fakeGh();
  const dest = join(dir, 'site');
  const r = spawnSync('bash', [join(CI, 'last-pages-site.sh'), dest], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dest, 'index.html')));
  assert.ok(existsSync(join(dest, 'data', 'ev', 'FR', 'index.json')));
  assert.match(readFileSync(join(dir, 'gh.log'), 'utf8'), /run download 4242 --repo owner\/repo -n github-pages/);
});

test('last-pages-site : aucun artefact → code 1 (l\'appelant décide), rien d\'extrait', () => {
  const { env } = fakeGh({ withArtifact: false });
  const dest = join(dir, 'site');
  const r = spawnSync('bash', [join(CI, 'last-pages-site.sh'), dest], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(existsSync(join(dest, 'index.html')), false);
});

test('carry-ev : data/ev du dernier artefact copié dans FUEL_DATA_DIR, ancien contenu remplacé', () => {
  const { env } = fakeGh();
  const data = join(dir, 'data');
  mkdirSync(join(data, 'ev', 'ES'), { recursive: true });
  writeFileSync(join(data, 'ev', 'ES', 'stale.json'), '[]');
  const r = spawnSync('bash', [join(CI, 'carry-ev.sh')], { env: { ...env, FUEL_DATA_DIR: data }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(data, 'ev', 'meta.json')));
  assert.ok(existsSync(join(data, 'ev', 'FR', 'index.json')));
  assert.equal(existsSync(join(data, 'ev', 'ES', 'stale.json')), false);
});

test('carry-ev : pas d\'artefact ni de site en ligne → avertissement, code 0 (le déploiement carburants continue)', () => {
  const { env } = fakeGh({ withArtifact: false });
  const data = join(dir, 'data');
  const r = spawnSync('bash', [join(CI, 'carry-ev.sh')], { env: { ...env, FUEL_DATA_DIR: data }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /no charging data carried over/);
});

test('check-site : base carburants complète + data/ev → 0 ; base cassée → 1 (rien n\'est déployé)', () => {
  const site = join(dir, 'site');
  const data = join(site, 'data');
  mkdirSync(join(data, 'departments'), { recursive: true });
  mkdirSync(join(data, 'ev'), { recursive: true });
  writeFileSync(join(site, 'index.html'), '<!doctype html>');
  writeFileSync(join(data, 'meta.json'), JSON.stringify({ lastUpdate: new Date().toISOString() }));
  const bbox = {};
  for (const [key, id] of [['75', 1], ['ES-28', 100000001], ['PT-lisboa', 200000001]]) {
    bbox[key] = [0, 1, 0, 1];
    writeFileSync(join(data, 'departments', `${key}.json`), JSON.stringify([{ id, fuels: { Gazole: { p: 1.8 } } }]));
  }
  writeFileSync(join(data, 'dept-bbox.json'), JSON.stringify(bbox));
  writeFileSync(join(data, 'ev', 'meta.json'), JSON.stringify({ version: 1, countries: {} }));
  const script = join(CI, '..', 'check-site.mjs');
  const ok = spawnSync(process.execPath, [script, site], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  rmSync(join(data, 'departments', 'PT-lisboa.json'));
  rmSync(join(data, 'ev', 'meta.json'));
  const ko = spawnSync(process.execPath, [script, site], { encoding: 'utf8' });
  assert.equal(ko.status, 1);
  assert.match(ko.stdout + ko.stderr, /PT-lisboa\.json is missing/);
  assert.match(ko.stdout + ko.stderr, /data\/ev\/meta\.json missing/);
});

test('carry-ev : artefact sans data/ev (avant le premier run bornes) → repli, code 0', () => {
  const { env } = fakeGh({ withEv: false });
  const r = spawnSync('bash', [join(CI, 'carry-ev.sh')], { env: { ...env, FUEL_DATA_DIR: join(dir, 'data') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /copying the live site/);
});
