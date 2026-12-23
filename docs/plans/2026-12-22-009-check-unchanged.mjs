#!/usr/bin/env node
// ARCHIVED (23/12/2026) from tasks/check-unchanged.mjs: paths below resolve from
// tasks/, so it no longer runs from here. Kept as a record of the 22/12 proof.
// One-off proof of R3 (SPEC.md, S4 + S5): compared with the base commit, the
// only changes in .github/workflows/ are, in update-data.yml,
//   - permissions.contents,
//   - the `with` of the Checkout step of update-and-deploy,
//   - the single `git commit` line of the commit step (= old line + ` -m "[skip ci]"`);
// YAML comments are free. Every other workflow is byte-identical.
// Not a permanent test: a future cron change is legitimate.
//
// Usage: node tasks/check-unchanged.mjs
//   CHECK_BASE=<ref>              base commit (default abc8ca2)
//   CHECK_UNCHANGED_FILE=<file>   read this file instead of the current update-data.yml
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BASE = process.env.CHECK_BASE || 'abc8ca2';
const DIR = '.github/workflows';
const DATA = 'update-data.yml';
const JOB = 'update-and-deploy';
const COMMIT_STEP = 'Commit brands cache and country history if changed';

let yaml;
try {
  yaml = createRequire(new URL('../apps/web/package.json', import.meta.url))('js-yaml');
} catch {
  console.error('js-yaml introuvable : lancer npm ci dans apps/web');
  process.exit(2);
}

const atBase = (rel) => execFileSync('git', ['show', `${BASE}:${rel}`], { cwd: ROOT, encoding: 'utf8' });
const baseFiles = execFileSync('git', ['ls-tree', '--name-only', `${BASE}:${DIR}`], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .sort();
const curFiles = readdirSync(path.join(ROOT, DIR)).sort();

// S4: same set of workflows, all but update-data.yml byte-identical.
assert.deepEqual(curFiles, baseFiles, 'S4 : liste des workflows');
for (const f of curFiles.filter((f) => f !== DATA)) {
  assert.equal(readFileSync(path.join(ROOT, DIR, f), 'utf8'), atBase(`${DIR}/${f}`), `S4 : ${f} modifié`);
}

// S5: structural comparison of update-data.yml.
const base = yaml.load(atBase(`${DIR}/${DATA}`));
const cur = yaml.load(readFileSync(process.env.CHECK_UNCHANGED_FILE || path.join(ROOT, DIR, DATA), 'utf8'));

function strip(doc, label) {
  const steps = doc?.jobs?.[JOB]?.steps;
  assert.ok(Array.isArray(steps), `${label} : job ${JOB} sans steps`);
  const checkout = steps.find((s) => s.name === 'Checkout');
  const commit = steps.find((s) => s.name === COMMIT_STEP);
  assert.ok(checkout && commit, `${label} : step Checkout ou « ${COMMIT_STEP} » introuvable`);
  delete doc.permissions.contents;
  delete checkout.with;
  const run = commit.run.split('\n');
  commit.run = null;
  return run;
}
// The Checkout `with` may only gain the two keys of R1 (no stray ref:, fetch-depth:…).
const curCheckout = cur.jobs[JOB].steps.find((s) => s.name === 'Checkout');
assert.deepEqual(Object.keys(curCheckout?.with ?? {}).sort(), ['persist-credentials', 'ssh-key'], 'S5 : clés du with du Checkout');
assert.equal(base.jobs[JOB].steps.find((s) => s.name === 'Checkout')?.with, undefined, `S5 : Checkout de ${BASE} sans with`);

const baseRun = strip(base, BASE);
const curRun = strip(cur, 'courant');

assert.equal(curRun.length, baseRun.length, 'S5 : nombre de lignes du step de commit');
const diffs = baseRun.flatMap((line, i) => (line === curRun[i] ? [] : [i]));
assert.equal(diffs.length, 1, `S5 : une seule ligne du step de commit doit changer (lignes : ${diffs.map((i) => i + 1).join(', ')})`);
const [i] = diffs;
assert.match(baseRun[i].trim(), /^git commit /, 'S5 : la ligne modifiée doit être le git commit');
assert.equal(curRun[i], `${baseRun[i]} -m "[skip ci]"`, 'S5 : git commit = ancienne ligne + -m "[skip ci]"');

assert.deepStrictEqual(cur, base, 'S5 : update-data.yml diffère ailleurs');
console.log('OK');
