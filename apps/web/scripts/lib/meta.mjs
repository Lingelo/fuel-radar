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
import { floorPercent } from './geoportal-xls.mjs';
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
 * Age beyond which a country's published prices are "old" — the same 48 h
 * threshold as the web app's banner (src/lib/freshness.ts), so the run turns
 * red exactly when users start seeing the warning. Strict: 48 h is not old.
 */
export const COUNTRY_STALE_MS = 48 * 3600_000;

/**
 * One reason per source out of a country's status error. Spain's chain
 * reports "no usable Spanish source — a: … ; b: …", possibly wrapped by the
 * country deadline ("source deadline of N s exceeded (…)").
 * @returns {string[]}
 */
export function splitSourceReasons(error) {
  const text = String(error ?? '').trim();
  if (!text) return ['unknown reason'];
  const wrapped = /^(source deadline of \d+ s exceeded) \(no usable \w+ source — (.*)\)$/s.exec(text);
  if (wrapped) return [wrapped[1], ...wrapped[2].split(' ; ')];
  const chain = /^no usable \w+ source — (.*)$/s.exec(text);
  return chain ? chain[1].split(' ; ') : [text];
}

/** Remote text inside a markdown list item: one line, no HTML, no table pipes. */
function mdSafe(text) {
  return String(text).replace(/\s+/g, ' ').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '/').trim();
}

/**
 * End-of-run report (finalize-meta.mjs --check-sources), run AFTER the deploy
 * — it guards no merge and no publication, it only tells:
 *  - a country not updated whose published data is at most COUNTRY_STALE_MS
 *    old → warning (a source outage: the other countries were deployed and
 *    the next cron retries);
 *  - older data, a country without status or a status without a valid date
 *    → error (red run: users now see the "old prices" banner).
 * Optional sources (brands, history) and a non-official feed stay warnings.
 * @returns {{ warnings: string[], errors: string[], summary: string[] }}
 *   `summary`: markdown lines of the « Pays non mis à jour » section, empty when every country was updated.
 */
export function sourceReport(statuses, { now = new Date(), maxAgeMs = COUNTRY_STALE_MS } = {}) {
  const warnings = [];
  const errors = [];
  const items = [];
  for (const optional of ['brands', 'history']) {
    if (statuses?.[optional] && statuses[optional].status !== 'ok') {
      warnings.push(`${optional}: ${statuses[optional].error ?? 'not updated'} (previous data kept)`);
    }
  }
  for (const c of COUNTRIES) {
    const feed = statuses?.[c]?.status === 'ok' ? statuses[c].feed : null;
    if (feed && feed.official === false) warnings.push(`${c}: published from the NON-OFFICIAL source ${feed.id} (official sources unavailable)`);
  }
  const limitH = maxAgeMs / 3600_000;
  for (const c of COUNTRIES) {
    const st = statuses?.[c];
    if (st?.status === 'ok') continue;
    if (!st) {
      errors.push(`${c}: no status — script did not run`);
      items.push(`- **${c}** — erreur : aucun statut, le script du pays n’a pas tourné.`);
      continue;
    }
    const reasons = splitSourceReasons(st.error);
    const kept = `kept ${st.source ?? 'unknown'} files from ${st.lastUpdate ?? 'an unknown date'}`;
    const time = Date.parse(st.lastUpdate ?? '');
    let level;
    let ageText;
    if (!Number.isFinite(time)) {
      level = 'erreur';
      ageText = 'âge inconnu';
      errors.push(`${c}: prices not updated this run and the kept data has no valid date (${st.error ?? 'unknown reason'}; ${kept})`);
    } else {
      const ageH = ((now.getTime() - time) / 3600_000).toFixed(1);
      ageText = `${ageH} h`;
      if (now.getTime() - time > maxAgeMs) {
        level = 'erreur';
        errors.push(`${c}: published prices are ${ageH} h old (more than ${limitH} h) — ${st.error ?? 'unknown reason'}; ${kept}`);
      } else {
        level = 'avertissement';
        warnings.push(`${c}: prices not updated this run, published data ${ageH} h old (red beyond ${limitH} h) — ${st.error ?? 'unknown reason'}; ${kept}`);
      }
    }
    items.push(`- **${c}** — ${level} : données gardées du ${mdSafe(st.lastUpdate ?? '—')} (${ageText}, fichiers ${mdSafe(st.source ?? 'inconnus')}).`);
    for (const r of reasons) items.push(`  - ${mdSafe(r)}`);
  }
  const summary = items.length
    ? ['### Pays non mis à jour', '', `Rouge au-delà de ${limitH} h ; avant, la mise à jour suivante (toutes les 30 min environ) réessaie.`, '', ...items]
    : [];
  return { warnings, errors, summary };
}

/**
 * What the Geoportal workbook gave, when it is the source Spain was published
 * from: markdown lines of the job summary, empty otherwise (API, or Spain not
 * updated — sourceReport then says why). Information only: none of these
 * numbers makes a job fail, the guards have already accepted the publication.
 * @returns {string[]}
 */
export function workbookSummary(statuses) {
  const es = statuses?.ES;
  const xls = es?.status === 'ok' ? es.stats?.xls : undefined;
  if (!xls) return [];
  const n = (value) => (value ?? 0).toLocaleString('fr-FR');
  const { reference, byPosition } = xls.ids;
  const origin = xls.reference === 'live' ? '' : ' — comparées aux fichiers du dépôt, site en ligne injoignable';
  const oldest = xls.keptOldest ? ` (relevé le plus ancien : ${xls.keptOldest})` : '';
  return [
    '### Espagne : classeur du Geoportal',
    '',
    `- Stations publiées retrouvées : ${n(byPosition)} sur ${n(reference)} (${n(floorPercent(byPosition, reference))} %)${origin}`,
    `- Lignes sans identifiant sûr, non publiées : ${n(es.stats.badId)}`,
    `- Stations absentes gardées avec leur ancien prix : ${n(xls.kept)}${oldest}`,
    `- Stations absentes retirées : ${n(xls.retired)}`,
  ];
}

/** Station ids listed in the job summary before « +N »; the status file holds them all. */
const MAX_LISTED_IDS = 20;

/**
 * Keys that are no real department, province or district (runCountry,
 * followUnofficialKeys), for the countries published by this run: no station
 * disappears silently. Information only, it fails no job.
 * @returns {{ notices: string[], summary: string[] }} `summary`: markdown lines, empty when every key is official
 */
export function unofficialKeysReport(statuses) {
  const notices = [];
  const items = [];
  const stations = (n) => `${n.toLocaleString('fr-FR')} station${n > 1 ? 's' : ''}`;
  for (const c of COUNTRIES) {
    const st = statuses?.[c];
    if (st?.status !== 'ok' || !st.unofficialKeys) continue;
    for (const { key, stations: n } of st.unofficialKeys.present) {
      notices.push(`${c}: unofficial key ${key} published with ${n} station(s) — check the source field`);
      items.push(`- **${mdSafe(key)}** — publiée : ${stations(n)}, à leur vraie position.`);
    }
    for (const { key, unknown, moved, missing } of st.unofficialKeys.gone) {
      if (unknown) {
        notices.push(`${c}: unofficial key ${key} is gone, what became of its stations is unknown (live file unreadable)`);
        items.push(`- **${mdSafe(key)}** — disparue : devenir inconnu, son fichier en ligne n’a pas pu être relu.`);
        continue;
      }
      const ids = missing.slice(0, MAX_LISTED_IDS).join(', ') + (missing.length > MAX_LISTED_IDS ? `, +${missing.length - MAX_LISTED_IDS}` : '');
      const fates = Object.entries(moved).map(([to, n]) => `${stations(n)} rangée${n > 1 ? 's' : ''} sous ${to}`);
      if (missing.length > 0) fates.push(`${stations(missing.length)} absente${missing.length > 1 ? 's' : ''} des données publiées (${ids})`);
      const now = Object.entries(moved).map(([to, n]) => `${n} now under ${to}`);
      if (missing.length > 0) now.push(`${missing.length} no longer published (${ids})`);
      notices.push(`${c}: unofficial key ${key} is gone — ${now.join(', ') || 'it held no station'}`);
      items.push(`- **${mdSafe(key)}** — disparue : ${mdSafe(fates.join(', ') || 'elle ne contenait aucune station')}.`);
    }
  }
  const summary = items.length
    ? ['### Clés non officielles', '', 'Ni département, ni province, ni district : un champ mal saisi dans la source. Rien n’est bloqué.', '', ...items]
    : [];
  return { notices, summary };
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
