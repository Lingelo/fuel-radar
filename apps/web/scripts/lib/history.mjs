/**
 * French price history (pure part): parse the yearly/daily archive, compute
 * national daily averages, and MERGE into the last published history.
 *
 * Merging (instead of rebuilding from the current year's archive) is what
 * makes the 1st of January safe: the 2027 archive starts nearly empty, and a
 * rebuild would wipe the 2026 curve shown by the "1 an" view.
 */

import { FUEL_MAP, getDepartment } from './france.mjs';
import { isPlausiblePrice } from './validate.mjs';

export const FUELS_TO_TRACK = Object.freeze(['Gazole', 'SP95', 'SP98', 'E10', 'E85']);

/** 730 days = 2 years, covers the "1 an" view of TrendsScreen with margin. */
export const RETENTION_DAYS = 730;

/** Minimum number of prices for a national average to be meaningful. */
export const MIN_PRICES_PER_POINT = 10;

export const DAILY_URL = 'https://donnees.roulez-eco.fr/opendata/jour';
export const annualArchiveUrl = (year) => `https://donnees.roulez-eco.fr/opendata/annee/${year}`;

/** Current UTC year first; the previous one covers the days before the new archive exists. */
export function archiveYearCandidates(now = new Date()) {
  const y = now.getUTCFullYear();
  return [y, y - 1];
}

const toEpoch = (ymd) => Date.parse(`${ymd}T12:00:00Z`);
const round3 = (n) => Math.round(n * 1000) / 1000;

const RE_PDV = /<pdv\s+id="(\d+)"[^>]*cp="([^"]*?)"/;
const RE_PRIX = /<prix\s+nom="[^"]*?"\s+id="(\d+)"\s+maj="([^"]*?)"\s+valeur="([^"]*?)"/;

/**
 * One pass over the archive lines.
 * @returns {Promise<{ daily: Map<string, Map<string, {sum:number,count:number}>>, stations: Map<number, {cp:string, fuels: Map<string, Map<string, number>>}> }>}
 * `stations` keeps the latest price of each day per fuel.
 */
export async function parseHistoryLines(lines) {
  const daily = new Map();
  const stations = new Map();
  let current = null;

  for await (const line of lines) {
    const pdv = RE_PDV.exec(line);
    if (pdv) {
      const id = parseInt(pdv[1], 10);
      current = stations.get(id);
      if (!current) {
        current = { cp: pdv[2].trim().padStart(5, '0'), fuels: new Map() };
        stations.set(id, current);
      }
      continue;
    }
    if (line.includes('</pdv>')) { current = null; continue; }

    const prix = RE_PRIX.exec(line);
    if (!prix) continue;
    const [, fuelId, majStr, valeur] = prix;
    const fuel = FUEL_MAP[parseInt(fuelId, 10)];
    if (!fuel || !FUELS_TO_TRACK.includes(fuel)) continue;
    const price = parseFloat(valeur);
    if (!isPlausiblePrice(price)) continue;
    const date = majStr.split(/[T ]/)[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    let day = daily.get(date);
    if (!day) daily.set(date, (day = new Map()));
    const acc = day.get(fuel) ?? { sum: 0, count: 0 };
    acc.sum += price;
    acc.count++;
    day.set(fuel, acc);

    if (current) {
      let series = current.fuels.get(fuel);
      if (!series) current.fuels.set(fuel, (series = new Map()));
      series.set(date, price); // later lines of the same day win
    }
  }
  return { daily, stations };
}

/** daily accumulators → { fuel: [[epoch, avg], ...] } sorted by date. */
export function computeAverages(daily) {
  const fuels = Object.fromEntries(FUELS_TO_TRACK.map((f) => [f, []]));
  for (const date of [...daily.keys()].sort()) {
    const day = daily.get(date);
    for (const fuel of FUELS_TO_TRACK) {
      const acc = day.get(fuel);
      if (!acc || acc.count < MIN_PRICES_PER_POINT) continue;
      fuels[fuel].push([toEpoch(date), round3(acc.sum / acc.count)]);
    }
  }
  return fuels;
}

/** Merge two [[epoch, price]] series: incoming wins on equal epochs; sorted; retention applied. */
export function mergeSeries(existing = [], incoming = [], now = new Date()) {
  const cutoff = now.getTime() - RETENTION_DAYS * 86400_000;
  const byEpoch = new Map();
  for (const [e, p] of existing) byEpoch.set(e, p);
  for (const [e, p] of incoming) byEpoch.set(e, p);
  return [...byEpoch.entries()].filter(([e]) => e >= cutoff).sort((a, b) => a[0] - b[0]);
}

/** history.json = { fuels: { fuel: series }, updated } */
export function mergeNationalHistory(previous, newFuels, now = new Date()) {
  const fuels = {};
  const names = new Set([...Object.keys(previous?.fuels ?? {}), ...Object.keys(newFuels)]);
  for (const fuel of names) fuels[fuel] = mergeSeries(previous?.fuels?.[fuel], newFuels[fuel], now);
  return { fuels, updated: now.toISOString() };
}

/** stations map → Map<dept, { [stationId]: { fuel: [[epoch, price]] } }> */
export function stationHistoryByDept(stations) {
  const byDept = new Map();
  for (const [id, { cp, fuels }] of stations) {
    const dept = getDepartment(cp);
    if (!byDept.has(dept)) byDept.set(dept, {});
    const entry = {};
    for (const [fuel, dates] of fuels) {
      entry[fuel] = [...dates.keys()].sort().map((d) => [toEpoch(d), round3(dates.get(d))]);
    }
    if (Object.keys(entry).length > 0) byDept.get(dept)[id] = entry;
  }
  return byDept;
}

/**
 * Merge one department's new station series into the published file.
 * Stations missing from the new archive are kept (subject to retention);
 * only stations with ≥ 2 points in some fuel are published (no curve otherwise).
 */
export function mergeDeptHistory(existing = {}, incoming = {}, now = new Date()) {
  const out = {};
  const ids = new Set([...Object.keys(existing), ...Object.keys(incoming)]);
  for (const id of ids) {
    const fuels = new Set([...Object.keys(existing[id] ?? {}), ...Object.keys(incoming[id] ?? {})]);
    const entry = {};
    for (const fuel of fuels) {
      const series = mergeSeries(existing[id]?.[fuel], incoming[id]?.[fuel], now);
      if (series.length > 0) entry[fuel] = series;
    }
    if (Object.values(entry).some((s) => s.length >= 2)) out[id] = entry;
  }
  return out;
}
