import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { groupByDepartment, parseFranceLines } from '../lib/france.mjs';
import {
  RETENTION_DAYS,
  annualArchiveUrl,
  archiveYearCandidates,
  computeAverages,
  mergeDeptHistory,
  mergeNationalHistory,
  mergeSeries,
  parseHistoryLines,
  stationHistoryByDept,
} from '../lib/history.mjs';

const DAY = 86400_000;
const at = (ymd) => Date.parse(`${ymd}T12:00:00Z`);
const NOW = new Date('2026-11-30T12:00:00Z');

test('année de l’archive dérivée de la date UTC, repli sur l’année précédente', () => {
  assert.deepEqual(archiveYearCandidates(new Date('2026-11-30T12:00:00Z')), [2026, 2025]);
  // Le 1er janvier, l'archive 2027 n'existe pas encore : 2026 en second choix.
  assert.deepEqual(archiveYearCandidates(new Date('2027-01-01T00:30:00Z')), [2027, 2026]);
  assert.equal(annualArchiveUrl(2027), 'https://donnees.roulez-eco.fr/opendata/annee/2027');
});

test('parseHistoryLines sur le flux réel : moyennes par jour et prix par station', async () => {
  const lines = createInterface({ input: createReadStream(fileURLToPath(new URL('./fixtures/fr-instantane.xml', import.meta.url)), { encoding: 'latin1' }) });
  const { daily, stations } = await parseHistoryLines(lines);
  assert.equal(stations.get(5100009).cp, '05100');
  assert.equal(stations.get(5100009).fuels.get('Gazole').get('2026-11-27'), 2.09);
  // Prix vide et 17.89 écartés.
  assert.equal(stations.get(99000001).fuels.has('SP95'), false);
  assert.ok(daily.get('2026-11-27').get('Gazole').count >= 1);
});

test('computeAverages : au moins 10 prix par point', async () => {
  const mk = (n) => Array.from({ length: n }, (_, i) =>
    [`<pdv id="${i + 1}" latitude="4800000" longitude="200000" cp="75001" pop="R">`, `<prix nom="Gazole" id="1" maj="2026-11-29 08:00:00" valeur="${i % 2 ? '1.702' : '1.700'}"/>`, '</pdv>']).flat();
  assert.deepEqual(computeAverages((await parseHistoryLines(mk(9))).daily).Gazole, []);
  const ten = computeAverages((await parseHistoryLines(mk(10))).daily).Gazole;
  assert.deepEqual(ten, [[at('2026-11-29'), 1.701]]);
});

test('mergeSeries : nouveau point remplace la même date, tri, rétention', () => {
  const old = [[at('2026-11-28'), 1.7], [at('2026-11-29'), 1.71], [NOW.getTime() - (RETENTION_DAYS + 5) * DAY, 1.5]];
  const merged = mergeSeries(old, [[at('2026-11-29'), 1.72], [at('2026-11-30'), 1.73]], NOW);
  assert.deepEqual(merged, [[at('2026-11-28'), 1.7], [at('2026-11-29'), 1.72], [at('2026-11-30'), 1.73]]);
});

test('changement d’année : l’historique publié de 2026 survit à une archive 2027 quasi vide', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const previous = { fuels: { Gazole: [[at('2026-06-01'), 1.8], [at('2026-12-31'), 1.9]] }, updated: '2026-12-31T22:00:00Z' };
  const merged = mergeNationalHistory(previous, { Gazole: [[at('2027-01-01'), 1.91]], SP95: [] }, now);
  assert.equal(merged.fuels.Gazole.length, 3);
  assert.equal(merged.updated, now.toISOString());
  assert.deepEqual(merged.fuels.SP95, []);
});

test('historique par station : fusion par département, stations anciennes conservées, ≥ 2 points', () => {
  const stations = new Map([
    [1, { cp: '75001', fuels: new Map([['Gazole', new Map([['2026-11-29', 1.7], ['2026-11-30', 1.71]])]]) }],
    [2, { cp: '20137', fuels: new Map([['SP98', new Map([['2026-11-30', 2.0]])]]) }],
  ]);
  const byDept = stationHistoryByDept(stations);
  assert.deepEqual([...byDept.keys()].sort(), ['2A', '75']);

  const existing = { 1: { Gazole: [[at('2026-11-29'), 1.69]] }, 3: { E10: [[at('2026-10-01'), 1.6], [at('2026-10-02'), 1.61]] } };
  const merged = mergeDeptHistory(existing, byDept.get('75'), NOW);
  assert.deepEqual(merged[1].Gazole, [[at('2026-11-29'), 1.7], [at('2026-11-30'), 1.71]]);
  assert.ok(merged[3], 'station absente de la nouvelle archive gardée');
  // Une seule mesure : pas de courbe, station non publiée.
  assert.equal(mergeDeptHistory({}, byDept.get('2A'), NOW)[2], undefined);
});

test('code postal entouré d’espaces : l’historique est rangé sous le même département que la station', async () => {
  const pdv = (id, cp) => [`<pdv id="${id}" latitude="4885000" longitude="235000" cp="${cp}" pop="R">`, '<prix nom="Gazole" id="1" maj="2026-11-29 08:00:00" valeur="1.6"/>', '</pdv>'];
  const lines = [...pdv(1, ' 1000'), ...pdv(2, '75001 '), ...pdv(3, '1000')];
  const history = stationHistoryByDept((await parseHistoryLines(lines)).stations);
  const { stations } = await parseFranceLines(lines, { now: NOW });
  const ids = (entries) => Object.fromEntries([...entries].map(([dept, list]) => [dept, list]));
  assert.deepEqual(
    ids([...history].map(([dept, byId]) => [dept, Object.keys(byId).map(Number)])),
    ids(Object.entries(groupByDepartment(stations)).map(([dept, list]) => [dept, list.map((s) => s.id)])),
  );
  assert.deepEqual([...history.keys()].sort(), ['01', '75']);
});
