import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'generate-history-countries.mjs');
const NOON = (day) => Date.parse(`${day}T12:00:00Z`);

// Dates relatives à l'horloge : le script élague les points de plus de 730 jours.
const isoDay = (daysAgo) => new Date(Date.now() - daysAgo * 86400_000).toISOString().slice(0, 10);
const TODAY = isoDay(0);
const YESTERDAY = isoDay(1);

/** Lance le vrai script sur ces prix espagnols ([prix, d]) et rend history-countries.json. */
function historyFor(prices) {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-history-countries-'));
  try {
    mkdirSync(join(dir, 'data', 'departments'), { recursive: true });
    writeFileSync(join(dir, 'data', 'departments', 'ES-28.json'), JSON.stringify(prices.map(([p, d], i) => ({ id: 100_000_001 + i, fuels: { Gazole: { p, d } } }))));
    const env = { ...process.env, FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline') };
    const res = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(readFileSync(join(dir, 'data', 'history-countries.json'), 'utf8')).countries;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const fresh = (n, price = 1.5) => Array.from({ length: n }, () => [price, TODAY]);

test('historique national : sans instant ISO, un point ES et un point ALL à midi UTC du jour', () => {
  const h = historyFor(fresh(12));
  assert.deepEqual(h.ES.Gazole, [[NOON(TODAY), 1.5]]);
  assert.deepEqual(h.ALL.Gazole, [[NOON(TODAY), 1.5]]);
});

test('historique national : une station gardée avec un instant ISO du même jour ne supprime pas le point', () => {
  const h = historyFor([...fresh(12), [1.5, `${TODAY}T02:00:00.000Z`]]);
  assert.deepEqual(h.ES.Gazole, [[NOON(TODAY), 1.5]]);
  assert.deepEqual(h.ALL.Gazole, [[NOON(TODAY), 1.5]]);
});

test('historique national : un instant ISO plus ancien ne change pas le jour du point', () => {
  const h = historyFor([[1.5, `${YESTERDAY}T12:00:00.000Z`], ...fresh(12)]);
  assert.deepEqual(h.ES.Gazole, [[NOON(TODAY), 1.5]]);
});
