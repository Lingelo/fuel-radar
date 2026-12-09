/**
 * France: national consolidated IRVE base (transport.data.gouv.fr, Licence
 * Ouverte 2.0), static schema 2.3.1 + dynamic schema.
 *
 * - static rows (one per charge point, "PDC") → fast stations;
 * - `tarification` (free text) → a price ONLY through a strict whitelist;
 * - dynamic rows → per-station availability counts, latest reading per PDC,
 *   readings older than AVAILABILITY_MAX_AGE_MS at generation time ignored.
 */

import { compactStation, inCountry, normalizeEvId, normalizeHours, normalizeKw, roundCoord, sortConnectors } from './ev-model.mjs';

export const FR_STATIC_URL = 'https://proxy.transport.data.gouv.fr/resource/consolidation-transport-irve-statique';
export const FR_DYNAMIC_URL = 'https://proxy.transport.data.gouv.fr/resource/consolidation-nationale-irve-dynamique';

export const AVAILABILITY_MAX_AGE_MS = 3 * 3600_000;
export const FUTURE_TOLERANCE_MS = 5 * 60_000;
export const PRICE_MAX_AGE_DAYS = 365;
export const PRICE_BOUNDS = Object.freeze({ kWh: [0.1, 1.2], min: [0.02, 1.5] });

const TESLA = /tesla/i;

// ─── Price whitelist ─────────────────────────────────────

const CURRENCY = '(€|eur|euros?|cts?|c€|c ?€|centimes?(?: d\'euro)?)';
const LABEL = '(?:(?:hpc|charge rapide|recharge rapide|tarif|prix|dc)\\s*:?\\s*)?';
const PRICE_RE = new RegExp(
  `^${LABEL}(\\d+(?:\\.\\d+)?)\\s*${CURRENCY}\\s*(?:ttc\\s*)?(?:/|par)\\s*(kwh|min|minute)\\s*(?:ttc)?\\s*(?:pour les non[- ]abonn[ée]s)?\\s*\\.?$`,
);

/**
 * Free-text `tarification` → `{ v, u: 'kWh'|'min' }`, or `{ reject }`.
 * Accepted: ONE amount with an explicit currency and a /kWh or /min unit
 * ("0,39€ / kWh", "59 cts/kWh", "HPC 49cts/Kwh", "0,54 € TTC / kWh").
 * Everything else is "not published": HT amounts, URLs, "Payant", bare
 * numbers, several amounts (session fee + kWh, time-of-day grids), JSON.
 */
export function parseIrveTariff(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { reject: 'empty' };
  const s = text.toLowerCase().replace(/\s+/g, ' ').replace(/(\d),(\d)/g, '$1.$2');
  if (/https?:|www\./.test(s)) return { reject: 'url' };
  if (/\bht\b|hors taxes?/.test(s)) return { reject: 'ht' };
  const numbers = s.match(/\d+(?:\.\d+)?/g) ?? [];
  if (numbers.length !== 1) return { reject: numbers.length === 0 ? 'no-amount' : 'several-amounts' };
  const m = PRICE_RE.exec(s);
  if (!m) return { reject: 'unrecognised' };
  const amount = Number(m[1]);
  const cents = /^c/.test(m[2]);
  const u = m[3] === 'kwh' ? 'kWh' : 'min';
  const v = Math.round((cents ? amount / 100 : amount) * 10_000) / 10_000;
  const [lo, hi] = PRICE_BOUNDS[u];
  if (!(v >= lo && v <= hi)) return { reject: 'out-of-range' };
  return { v, u };
}

// ─── Dynamic availability ───────────────────────────────

const PARIS_OFFSET_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' });

function parisOffsetMs(utcGuessMs) {
  const name = PARIS_OFFSET_FMT.formatToParts(new Date(utcGuessMs)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000;
}

/**
 * `horodatage` → epoch ms. ISO with offset or Z as published; values WITHOUT
 * an offset (~36 000 rows on 09/12/2026) are Paris local time: read as UTC
 * they would lie in the future of the download.
 */
export function parseHorodatage(raw) {
  const s = String(raw ?? '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (!m) return null;
  const ms = m[3] ? `.${m[3].slice(0, 3).padEnd(3, '0')}` : '';
  if (m[4]) {
    const off = m[4].toUpperCase() === 'Z' ? 'Z' : m[4].length === 5 ? `${m[4].slice(0, 3)}:${m[4].slice(3)}` : m[4];
    const t = Date.parse(`${m[1]}T${m[2]}${ms}${off}`);
    return Number.isFinite(t) ? t : null;
  }
  const asUtc = Date.parse(`${m[1]}T${m[2]}${ms}Z`);
  if (!Number.isFinite(asUtc)) return null;
  // Offset at the instant itself (one hour off only inside the DST switch hour).
  return asUtc - parisOffsetMs(asUtc - parisOffsetMs(asUtc));
}

/** Dynamic row → 'f' free | 'o' occupied | 'x' out of service | 'u' unknown. */
export function pointState(row) {
  const etat = String(row.etat_pdc ?? '').trim().toLowerCase();
  const occ = String(row.occupation_pdc ?? '').trim().toLowerCase();
  if (etat === 'hors_service') return 'x';
  if (occ === 'occupe' || occ === 'reserve') return 'o';
  if (occ === 'libre' && etat === 'en_service') return 'f';
  return 'u';
}

/**
 * Dynamic rows → Map<pdcId, { s, t }> keeping the latest reading per point.
 * Readings dated more than 5 min in the future are dropped.
 */
export function collectAvailability(rows, { now = Date.now() } = {}) {
  const map = new Map();
  const stats = { rows: 0, invalidTime: 0, future: 0 };
  for (const row of rows) {
    stats.rows++;
    const id = normalizeEvId(row.id_pdc_itinerance);
    const t = parseHorodatage(row.horodatage);
    if (!id || t === null) { stats.invalidTime++; continue; }
    if (t > now + FUTURE_TOLERANCE_MS) { stats.future++; continue; }
    const prev = map.get(id);
    if (!prev || prev.t < t) map.set(id, { s: pointState(row), t });
  }
  stats.points = map.size;
  return { map, stats };
}

// ─── Static rows → stations ─────────────────────────────

function isTrue(v) {
  return String(v ?? '').trim().toLowerCase() === 'true';
}

function num(v) {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : NaN;
}

/** Fallback when `coordonneesXY` is the only position ("[lng, lat]"). */
function coordsOf(row) {
  let lat = num(row.consolidated_latitude);
  let lng = num(row.consolidated_longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    const m = /\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/.exec(String(row.coordonneesXY ?? ''));
    if (m) { lng = Number(m[1]); lat = Number(m[2]); }
  }
  return { lat, lng };
}

function cleanText(v) {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

function access(v) {
  const s = String(v ?? '').toLowerCase();
  if (s.includes('libre')) return 'free';
  if (s.includes('réservé') || s.includes('reserve')) return 'restricted';
  return undefined;
}

/**
 * Incremental builder fed row by row (the CSV is streamed).
 * `finish()` resolves prices and availability and returns the stations.
 */
export function createFranceBuilder() {
  const stations = new Map();
  const seenPdc = new Set();
  const stats = { rows: 0, fastPoints: 0, slow: 0, invalidPower: 0, implausiblePower: 0, outOfBounds: 0, duplicatePoints: 0 };

  function add(row) {
    stats.rows++;
    const power = normalizeKw(row.puissance_nominale);
    if (power.skip) {
      if (power.skip === 'slow') stats.slow++;
      else if (power.skip === 'implausible') stats.implausiblePower++;
      else stats.invalidPower++;
      return;
    }
    const { lat, lng } = coordsOf(row);
    if (!inCountry('FR', lat, lng)) { stats.outOfBounds++; return; }
    const pdc = normalizeEvId(row.id_pdc_itinerance);
    if (pdc && seenPdc.has(pdc)) { stats.duplicatePoints++; return; }
    if (pdc) seenPdc.add(pdc);
    stats.fastPoints++;

    const operator = cleanText(row.nom_operateur);
    const brand = cleanText(row.nom_enseigne) || operator;
    const sid = normalizeEvId(row.id_station_itinerance);
    const key = sid && !/^NONCONCERN/.test(sid) ? sid : `${brand.toUpperCase()}@${lat.toFixed(4)},${lng.toFixed(4)}`;
    let st = stations.get(key);
    if (!st) {
      st = {
        id: `FR:${key}`,
        lat: roundCoord(lat),
        lng: roundCoord(lng),
        name: cleanText(row.nom_station),
        op: brand,
        addr: cleanText(row.adresse_station),
        kw: 0,
        n: 0,
        c: new Set(),
        h: normalizeHours(row.horaires),
        acc: access(row.condition_acces),
        tesla: TESLA.test(`${operator} ${brand} ${row.nom_amenageur ?? ''}`),
        points: [],
        tariffs: [],
      };
      stations.set(key, st);
    }
    st.kw = Math.max(st.kw, power.kw);
    st.n++;
    if (isTrue(row.prise_type_combo_ccs)) st.c.add('ccs');
    if (isTrue(row.prise_type_2)) st.c.add('t2');
    if (isTrue(row.prise_type_chademo)) st.c.add('chademo');
    if (pdc) st.points.push(pdc);
    st.tariffs.push({ text: row.tarification, date: String(row.date_maj ?? '').trim().slice(0, 10) });
  }

  /**
   * @param {{ availability?: Map<string, {s: string, t: number}>, now?: number }} opts
   */
  function finish({ availability = new Map(), now = Date.now() } = {}) {
    const priceStats = { priced: 0, tesla: 0, noTariff: 0, rejected: 0, inconsistent: 0, stale: 0, reasons: {} };
    let withAvailability = 0;
    const out = [];
    // Station → charge point ids: persisted as ev/FR/points.json so the 2-hourly
    // availability run can work from the published tiles alone (the tiles only
    // carry station-level aggregates, the dynamic file only point ids).
    const points = {};
    for (const st of stations.values()) {
      if (st.points.length > 0) points[st.id] = st.points;
      const price = st.tesla ? null : stationPrice(st.tariffs, now, priceStats);
      if (st.tesla) priceStats.tesla++;
      const av = stationAvailability(st.points, availability, now);
      if (av) withAvailability++;
      out.push(compactStation({
        id: st.id, lat: st.lat, lng: st.lng, name: st.name, op: st.op, addr: st.addr,
        kw: st.kw, n: st.n, c: sortConnectors(st.c), h: st.h, acc: st.acc,
        tesla: st.tesla || undefined, price: price ?? undefined, av: av ?? undefined,
      }));
    }
    return { stations: out, points, stats: { ...stats, stations: out.length, withAvailability, price: priceStats } };
  }

  return { add, finish, stats };
}

/**
 * Availability-only refresh of already published stations: `av` recomputed
 * for EVERY station from the new readings — a station without a recent
 * reading loses its `av` (never a frozen "free").
 * @param {object[]} stations published stations (one tile)
 * @param {Record<string, string[]>} points station id → charge point ids
 * @returns {{ stations: object[], withAvailability: number, known: number }}
 *   `known` = stations found in `points` (0 on a mismatched mapping)
 */
export function applyAvailability(stations, points, availability, now = Date.now()) {
  let withAvailability = 0;
  let known = 0;
  const out = stations.map((s) => {
    const ids = points[s.id];
    if (ids) known++;
    const av = ids ? stationAvailability(ids, availability, now) : null;
    if (av) withAvailability++;
    const { av: _old, ...rest } = s;
    return av ? { ...rest, av } : rest;
  });
  return { stations: out, withAvailability, known };
}

function stationPrice(tariffs, now, ps) {
  const declared = tariffs.filter((t) => String(t.text ?? '').trim() !== '');
  if (declared.length === 0) { ps.noTariff++; return null; }
  const parsed = declared.map((t) => ({ ...parseIrveTariff(t.text), date: t.date }));
  const bad = parsed.find((p) => p.reject);
  if (bad) {
    ps.rejected++;
    ps.reasons[bad.reject] = (ps.reasons[bad.reject] ?? 0) + 1;
    return null;
  }
  const distinct = new Set(parsed.map((p) => `${p.v}/${p.u}`));
  if (distinct.size > 1) { ps.inconsistent++; return null; }
  const dates = parsed.map((p) => p.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const d = dates.at(-1);
  if (!d || now - Date.parse(`${d}T00:00:00Z`) > PRICE_MAX_AGE_DAYS * 86_400_000) { ps.stale++; return null; }
  ps.priced++;
  return { v: parsed[0].v, u: parsed[0].u, d };
}

function stationAvailability(points, availability, now) {
  let f = 0, o = 0, x = 0, u = 0, oldest = Infinity;
  for (const id of points) {
    const r = availability.get(id);
    if (!r || now - r.t > AVAILABILITY_MAX_AGE_MS) continue;
    if (r.s === 'f') f++;
    else if (r.s === 'o') o++;
    else if (r.s === 'x') x++;
    else u++;
    oldest = Math.min(oldest, r.t);
  }
  if (f + o + x + u === 0) return null;
  return { f, o, x, u, t: new Date(oldest).toISOString() };
}
