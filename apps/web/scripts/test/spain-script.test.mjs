/** Le vrai process-data-iberia.mjs, de l'option du workflow au statut écrit. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { formatMadridFecha } from '../lib/iberia.mjs';
import { published, stations, workbook } from './tools/es-workbook.mjs';

const SCRIPT = fileURLToPath(new URL('../process-data-iberia.mjs', import.meta.url));
const LIVE = 'https://live.test/data/';

/** Lance le vrai process-data-iberia.mjs, réseau remplacé : le site en ligne et le classeur, 404 ailleurs. */
async function runScript(list, online, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'es-script-'));
  try {
    // Horloge réelle du script : relevé d'il y a une heure, publication d'il y a deux jours.
    const [snapshot, before] = [1, 48].map((h) => Math.floor(Date.now() / 60_000) * 60_000 - h * 3600_000);
    const reference = published(online, formatMadridFecha(before));
    const lastUpdate = new Date(before).toISOString();
    writeFileSync(join(dir, 'book.xls'), workbook(list, formatMadridFecha(snapshot)));
    writeFileSync(join(dir, 'live.json'), JSON.stringify({
      'meta.json': { lastUpdate, countries: { ES: { lastUpdate, stations: online.length, status: 'ok' } } },
      'dept-bbox.json': Object.fromEntries(Object.keys(reference).map((k) => [k, [0, 0, 0, 0]])),
      ...Object.fromEntries(Object.entries(reference).map(([k, l]) => [`departments/${k}.json`, l])),
    }));
    writeFileSync(join(dir, 'network.mjs'), `
      import { readFileSync } from 'node:fs';
      const book = readFileSync(new URL('./book.xls', import.meta.url));
      const live = JSON.parse(readFileSync(new URL('./live.json', import.meta.url), 'utf8'));
      globalThis.fetch = async (url) => {
        const path = String(url).startsWith('${LIVE}') ? String(url).slice(${LIVE.length}) : null;
        if (path !== null && path in live) return new Response(JSON.stringify(live[path]));
        return String(url).includes('preciosEESS_es.xls') ? new Response(book) : new Response('', { status: 404 });
      };`);
    // Rejette si le script ne sort pas en 0.
    await promisify(execFile)(process.execPath, ['--import', pathToFileURL(join(dir, 'network.mjs')).href, SCRIPT], {
      env: { ...process.env, FUEL_DATA_DIR: join(dir, 'data'), FUEL_PIPELINE_DIR: join(dir, 'pipeline'), FUEL_LIVE_BASE_URL: LIVE, FUEL_ACCEPT_COUNT_CHANGE: '', FUEL_ES_THIRD_PARTY: '', ...env },
    });
    return JSON.parse(readFileSync(join(dir, 'pipeline', 'status', 'ES.json'), 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('script réel : FUEL_ACCEPT_COUNT_CHANGE=ES atteint le contrôle du classeur', async () => {
  const [refused, accepted] = await Promise.all([ // 98 %
    runScript(stations(5194), stations(5300)),
    runScript(stations(5194), stations(5300), { FUEL_ACCEPT_COUNT_CHANGE: 'ES' }),
  ]);
  assert.equal(refused.status, 'stale');
  assert.match(refused.error, /geoportalgasolineras\.es: only 5194 of the 5300 published stations found \(98 %, min 99 %/);
  assert.equal(accepted.status, 'ok', accepted.error);
  assert.equal(accepted.stations, 5194);
  assert.equal(accepted.feed.id, 'geoportalgasolineras.es');
});
