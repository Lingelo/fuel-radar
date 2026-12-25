/**
 * Publication guards. Two levels on purpose:
 *  - per line (parsers): an implausible price is dropped and counted, because
 *    the official feeds routinely carry a few typos and rejecting a whole
 *    country for one station would block it forever;
 *  - per country (validateCountry): only aggregate signals reject a publication.
 */

import { isOfficialKey } from './config.mjs';

/** €/L. Covers E85/GPL (~0,7) up to motorway premium fuel, rejects unit slips (1789). */
export const PRICE_BOUNDS = Object.freeze({ min: 0.2, max: 5 });

/** Bounds for a country's median price — a shifted median means a broken feed. */
export const MEDIAN_BOUNDS = Object.freeze({ min: 0.5, max: 4 });

/** Absolute floors (stations published on 30/11/2026: FR 9 623, ES ~11 300, PT ~3 100). */
export const MIN_STATIONS = Object.freeze({ FR: 5000, ES: 5000, PT: 1500 });

/** Allowed ratio of the new station count to the previous publication. */
export const COUNT_RATIO = Object.freeze({ min: 0.8, max: 1.2 });

/** Max share of price lines dropped by the parsers. */
export const MAX_REJECTED_PRICE_RATIO = 0.02;

/**
 * Escape hatch for a LEGITIMATE lasting change of a feed's size (new
 * coverage, new fuel): without it the ±20 % guard would reject that country
 * on every run, since the baseline is the last published count. Set
 * FUEL_ACCEPT_COUNT_CHANGE=PT (comma-separated) for ONE manual run; it skips
 * the ratio check and the missing-department check (a province really
 * removed upstream) — floor, prices, median and duplicates still apply. For
 * ES it also lowers the bar of the Geoportal workbook (MIN_COVERAGE_ACCEPTED
 * in geoportal-xls.mjs).
 */
export function acceptedCountChanges(env = process.env) {
  const known = new Set(Object.keys(MIN_STATIONS));
  return new Set(String(env.FUEL_ACCEPT_COUNT_CHANGE ?? '').split(',').map((c) => c.trim().toUpperCase()).filter((c) => known.has(c)));
}

/**
 * End of a refusal that the escape hatch above would lift: what to run, ready
 * to paste. Only for those — next to any other reason it would send someone
 * to a run that is refused again. No « ; » surrounded by spaces: the job summary
 * splits the reasons on it (splitSourceReasons).
 */
export function acceptCountChangeHint(country) {
  return `check the source, then run: gh workflow run update-data.yml -f accept_count_change=${country}`;
}

export function isPlausiblePrice(p) {
  return typeof p === 'number' && Number.isFinite(p) && p >= PRICE_BOUNDS.min && p <= PRICE_BOUNDS.max;
}

function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Aggregate numbers of a { dept: Station[] } map. */
export function summarizeGroups(groups) {
  const ids = new Set();
  const duplicates = [];
  const prices = [];
  let stations = 0;
  let invalidStations = 0;
  let invalidPrices = 0;
  for (const list of Object.values(groups)) {
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      stations++;
      if (ids.has(s.id)) duplicates.push(s.id);
      ids.add(s.id);
      const fuels = Object.values(s.fuels ?? {});
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng) || fuels.length === 0) invalidStations++;
      for (const f of fuels) {
        if (isPlausiblePrice(f?.p)) prices.push(f.p);
        else invalidPrices++;
      }
    }
  }
  return { stations, departments: Object.keys(groups).length, duplicates, invalidStations, invalidPrices, priceCount: prices.length, medianPrice: median(prices) };
}

/**
 * Decide whether a freshly parsed country may replace the published one.
 * @param {'FR'|'ES'|'PT'} country
 * @param {Record<string, object[]>} groups
 * `previousKeys`: department/province keys of the last publication (null =
 * unknown, check skipped). A key missing — or empty — in the new set is a
 * hole in the feed, not a normal change (the smallest key holds 10 stations,
 * measured 23/12/2026): publishing would DELETE that key's files, i.e. a
 * partial country, even when the station count stays within the ratio.
 * Only official keys count: a key made from a mistyped field (« PT-outros »)
 * disappears as soon as the source is corrected, and that must not freeze the
 * prices of the whole country.
 * @param {{ previousStations?: number|null, previousKeys?: string[]|null, rejectedPrices?: number, acceptCountChange?: boolean }} context
 * @returns {{ ok: boolean, reasons: string[], acceptable: boolean, summary: ReturnType<typeof summarizeGroups> }}
 *   `acceptable`: refused, and `acceptCountChange` would lift EVERY reason.
 */
export function validateCountry(country, groups, { previousStations = null, previousKeys = null, rejectedPrices = 0, acceptCountChange = false } = {}) {
  const summary = summarizeGroups(groups);
  const reasons = [];
  let liftable = 0; // reasons acceptCountChange would skip
  const floor = MIN_STATIONS[country] ?? 1;

  if (summary.stations < floor) {
    reasons.push(`${summary.stations} stations, below the floor of ${floor}`);
  }
  if (!acceptCountChange && Number.isFinite(previousStations) && previousStations > 0) {
    const ratio = summary.stations / previousStations;
    if (ratio < COUNT_RATIO.min || ratio > COUNT_RATIO.max) {
      reasons.push(`${summary.stations} stations vs ${previousStations} previously (×${ratio.toFixed(2)}, allowed ${COUNT_RATIO.min}–${COUNT_RATIO.max})`);
      liftable++;
    }
  }
  if (!acceptCountChange && Array.isArray(previousKeys)) {
    const missing = previousKeys.filter((k) => isOfficialKey(k) && (!Array.isArray(groups[k]) || groups[k].length === 0)).sort();
    if (missing.length > 0) {
      const more = missing.length > 5 ? ` +${missing.length - 5}` : '';
      reasons.push(`missing departments vs the last publication: ${missing.slice(0, 5).join(', ')}${more}`);
      liftable++;
    }
  }
  const totalPriceLines = summary.priceCount + summary.invalidPrices + rejectedPrices;
  const rejectedRatio = totalPriceLines ? (summary.invalidPrices + rejectedPrices) / totalPriceLines : 0;
  if (rejectedRatio > MAX_REJECTED_PRICE_RATIO) {
    reasons.push(`${(rejectedRatio * 100).toFixed(1)} % of price lines implausible (max ${MAX_REJECTED_PRICE_RATIO * 100} %)`);
  }
  if (summary.priceCount > 0 && !(summary.medianPrice >= MEDIAN_BOUNDS.min && summary.medianPrice <= MEDIAN_BOUNDS.max)) {
    reasons.push(`median price ${summary.medianPrice} €/L outside ${MEDIAN_BOUNDS.min}–${MEDIAN_BOUNDS.max}`);
  }
  if (summary.duplicates.length > 0) {
    reasons.push(`${summary.duplicates.length} duplicate station ids (e.g. ${summary.duplicates.slice(0, 3).join(', ')})`);
  }
  if (summary.invalidStations > 0) {
    reasons.push(`${summary.invalidStations} stations without coordinates or prices`);
  }
  return { ok: reasons.length === 0, reasons, acceptable: reasons.length > 0 && liftable === reasons.length, summary };
}
