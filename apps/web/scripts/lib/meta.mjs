/**
 * meta.json is a stable public contract (web app + Android read
 * `lastUpdate`). This module only ADDS fields:
 *
 *   {
 *     lastUpdate:  ISO,  // the OLDEST country update — never claims more freshness than the data has
 *     generatedAt: ISO,  // when this publication was assembled
 *     countries: { FR|ES|PT: { lastUpdate, stations, status: 'ok'|'stale'|'unknown',
 *                              feed: { id, official } | null } }
 *   }
 *
 * `feed` is the upstream source of the files actually published: this run's
 * when the country was updated, the previous meta's otherwise (the kept files
 * come from that publication), null when unknown.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRIES, countryOfKey } from './config.mjs';
import { previousCountryInfo, readJsonFile } from './publish.mjs';
import { isPlausiblePrice } from './validate.mjs';

export function buildMeta({ statuses, previousMeta, now = new Date() }) {
  const countries = {};
  for (const c of COUNTRIES) {
    const st = statuses?.[c];
    const prev = previousCountryInfo(previousMeta, c);
    countries[c] = st
      ? {
          lastUpdate: st.lastUpdate ?? prev.lastUpdate,
          stations: st.stations ?? prev.stations,
          status: st.status,
          feed: st.status === 'ok' ? (st.feed ?? null) : prev.feed,
        }
      : { lastUpdate: prev.lastUpdate, stations: prev.stations, status: 'unknown', feed: prev.feed };
  }
  const times = Object.values(countries)
    .map((c) => c.lastUpdate)
    .filter((t) => t && Number.isFinite(Date.parse(t)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return {
    lastUpdate: times[0] ?? previousMeta?.lastUpdate ?? now.toISOString(),
    generatedAt: now.toISOString(),
    countries,
  };
}

/**
 * Run-level conditions that must block the deploy (the site then keeps the
 * previous publication, which is strictly better):
 *  - a country without status: its script did not complete, the files on
 *    disk are the checkout's and nothing vouches for them;
 *  - a country or the history served from the checkout while a live site is
 *    configured: deploying would replace yesterday's data with the months-old
 *    snapshot tracked by git — and the next run would restore THAT as "last
 *    published" (permanent loss for the history).
 * @returns {string[]}
 */
export function runBlockers(statuses, { liveConfigured = true } = {}) {
  const errors = [];
  for (const c of COUNTRIES) {
    const st = statuses?.[c];
    if (!st) errors.push(`${c}: no status for this run (script did not complete) — refusing to publish unverified files`);
    else if (liveConfigured && st.source === 'checkout') errors.push(`${c}: only the checkout files are available (live site unreachable) — not deploying months-old data`);
  }
  if (liveConfigured && statuses?.history?.source === 'checkout') {
    errors.push('history: the published history could not be restored — not deploying the checkout copy');
  }
  return errors;
}

/**
 * Whole-publication coherence, run right before the build. Errors block the
 * deploy (the previous site stays online); warnings are only reported.
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function checkPublication(cfg, { now = new Date(), maxMetaAgeDays = 30 } = {}) {
  const errors = [];
  const warnings = [];

  const meta = readJsonFile(join(cfg.dataDir, 'meta.json'));
  const metaTime = Date.parse(meta?.lastUpdate ?? '');
  if (!meta || !Number.isFinite(metaTime)) {
    errors.push('meta.json missing, unreadable or without a valid lastUpdate');
  } else {
    if (metaTime > now.getTime() + 5 * 60_000) errors.push(`meta.json lastUpdate ${meta.lastUpdate} is in the future`);
    if (now.getTime() - metaTime > maxMetaAgeDays * 86400_000) warnings.push(`meta.json lastUpdate ${meta.lastUpdate} is older than ${maxMetaAgeDays} days`);
  }

  const bbox = readJsonFile(join(cfg.dataDir, 'dept-bbox.json'));
  if (!bbox || typeof bbox !== 'object') {
    errors.push('dept-bbox.json missing or unreadable');
    return { errors, warnings };
  }

  const files = existsSync(cfg.deptDir) ? readdirSync(cfg.deptDir).filter((f) => f.endsWith('.json')) : [];
  const fileKeys = new Set(files.map((f) => f.slice(0, -5)));
  for (const key of Object.keys(bbox)) {
    if (!fileKeys.has(key)) errors.push(`dept-bbox.json lists ${key} but departments/${key}.json is missing`);
  }

  const seen = new Map();
  const perCountry = Object.fromEntries(COUNTRIES.map((c) => [c, 0]));
  let duplicates = 0;
  let badPrices = 0;
  for (const f of files) {
    const key = f.slice(0, -5);
    const list = readJsonFile(join(cfg.deptDir, f));
    if (!Array.isArray(list)) { errors.push(`departments/${f} is not a JSON array`); continue; }
    if (list.length === 0) { errors.push(`departments/${f} is empty`); continue; }
    if (!(key in bbox)) warnings.push(`departments/${f} has no dept-bbox.json entry (never loaded by the app)`);
    perCountry[countryOfKey(key)] += list.length;
    for (const s of list) {
      if (seen.has(s.id)) {
        if (duplicates++ < 5) errors.push(`duplicate station id ${s.id} in ${seen.get(s.id)} and ${f}`);
      } else {
        seen.set(s.id, f);
      }
      for (const fp of Object.values(s.fuels ?? {})) if (!isPlausiblePrice(fp?.p)) badPrices++;
    }
  }
  if (duplicates > 5) errors.push(`… ${duplicates} duplicate station ids in total`);
  for (const c of COUNTRIES) if (perCountry[c] === 0) errors.push(`no ${c} station published`);
  // Files restored from an older publication may predate the per-line price
  // filter: worth knowing, not worth taking the whole site down.
  if (badPrices > 0) warnings.push(`${badPrices} implausible prices in published files`);

  return { errors, warnings, perCountry };
}
