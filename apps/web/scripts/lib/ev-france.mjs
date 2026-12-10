/**
 * France: national consolidated IRVE base (transport.data.gouv.fr, Licence
 * Ouverte 2.0), static schema 2.3.1 + dynamic schema.
 *
 * - static rows (one per charge point, "PDC") → fast stations;
 * - `tarification` (free text) → a price ONLY through a strict whitelist;
 * - dynamic rows → per-station availability counts, latest reading per PDC,
 *   readings older than AVAILABILITY_MAX_AGE_MS at generation time ignored.
 */

import { TARIFF_BOUNDS, compactStation, inCountry, normalizeEvId, normalizeHours, normalizeKw, roundCoord, sortConnectors } from './ev-model.mjs';

export const FR_STATIC_URL = 'https://proxy.transport.data.gouv.fr/resource/consolidation-transport-irve-statique';
export const FR_DYNAMIC_URL = 'https://proxy.transport.data.gouv.fr/resource/consolidation-nationale-irve-dynamique';

export const AVAILABILITY_MAX_AGE_MS = 3 * 3600_000;
export const FUTURE_TOLERANCE_MS = 5 * 60_000;
export const PRICE_MAX_AGE_DAYS = 365;

const TESLA = /tesla/i;

// ─── Tariff grammar (SPEC.md B15) ───────────────────────

/** Legacy shape kept for callers: [lo, hi] per published unit. */
export const PRICE_BOUNDS = Object.freeze({ kWh: TARIFF_BOUNDS.e, min: TARIFF_BOUNDS.m });

const AMOUNT = '(\\d+(?:\\.\\d+)?)';
// `e` for euro is only ever accepted glued to an amount AND followed by a unit
// or a session wording: the component patterns below never accept it elsewhere.
const CURRENCY = '(c ?€|cts?|centimes?(?: d\'euro)?|€|eur|euros?|e)';
const LABEL_RE = /^(?:hpc|charge rapide|recharge rapide|tarif|prix|dc)\s*:?\s*/;
const UNIT_PRICE_RE = new RegExp(`^${AMOUNT}\\s*${CURRENCY}\\s*(?:ttc\\s*)?(?:/|par)\\s*(kwh|minute|min|mn)\\s*(?:ttc)?$`);
const SESSION_RE = new RegExp(`^${AMOUNT}\\s*${CURRENCY}\\s*(?:ttc\\s*)?(?:de (?:co[uû]t fixe|frais) )?par (?:session|recharge)(?: de recharge)?\\s*(?:ttc)?$`);
const SESSION_FEE_RE = new RegExp(`^frais de (?:session|connexion)\\s*:?\\s*${AMOUNT}\\s*${CURRENCY}\\s*(?:ttc)?$`);
const LONE_AMOUNT_RE = new RegExp(`^${AMOUNT}\\s*${CURRENCY}\\s*(?:ttc)?$`);
// Wording that makes a price conditional (time of day, idle / parking fees,
// subscriptions, user groups, ranges…): never resolved, the text is rejected.
const CONDITIONAL_RE = /\bentre\b|à partir|a partir|\bdès\b|\bselon\b|abonn|\bvoir\b|\bappli|\bapp\b|application|stationnement|occupation|parking|\bpuis\b|après|apres|gratuit|jusqu|heure|\d ?h\b|\d+h\d|\bpour (?:les|le|la)\b|\bsauf\b|\bmax(?:imum)?\b|\bminimum\b/;

const round4 = (v) => Math.round(v * 10_000) / 10_000;

function amountOf(raw, currency) {
  const v = Number(raw);
  return round4(/^c/.test(currency) ? v / 100 : v);
}

/**
 * Free-text `tarification` → components `{ e?, m?, s? }` (€/kWh, €/min, € per
 * session, as displayed to the public), or `{ reject: reason }`.
 *
 * Closed grammar: the WHOLE text must decompose into "amount currency /unit"
 * or explicit session-fee components ("0,39E/kWh et 1E de cout fixe par
 * session", "0,40 €/kWh + 0,05 €/min"). Everything else is "not published":
 * HT, URLs, bare numbers, unqualified amounts ("2€ + 0.72€/kWh"), ranges,
 * time-of-day grids, idle / parking fees, subscriptions, machine grids whose
 * amounts are HT without saying so ("par défaut : 0.4667€ par kwh" = 0,56/1,2),
 * JSON, and 4+ decimal amounts without "TTC" (signature of an HT computation).
 */
export function parseIrveTariff(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { reject: 'empty' };
  let s = text
    .replace(/â‚¬/g, '€') // UTF-8 "€" read as cp1252: deterministic decode, not a guess
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .trim();
  if (/https?:|www\./.test(s)) return { reject: 'url' };
  if (/\bht\b|hors[ -]taxes?/.test(s)) return { reject: 'ht' };
  if (/^[{[]/.test(s)) return { reject: 'json' };
  if (/^par défaut\b|^entre \d/.test(s)) return { reject: 'machine-grid' };
  const numbers = s.match(/\d+(?:\.\d+)?/g) ?? [];
  if (numbers.length === 0) return { reject: 'no-amount' };
  // Only the public (non-subscriber) price is a published price.
  s = s.replace(/\s*\(?pour les non[- ]?abonn[ée]s\)?\s*\.?$/, '').replace(/\s*\.$/, '').trim();
  if (CONDITIONAL_RE.test(s)) return { reject: 'conditional' };
  if (!/\bttc\b/.test(s) && numbers.some((n) => (n.split('.')[1] ?? '').length >= 4)) return { reject: 'vat-unclear' };
  s = s.replace(LABEL_RE, '').replace(/\s+ttc$/, '').trim();

  const out = {};
  for (const part of s.split(/\s*(?:\+|\bet\b|,|;)\s*/)) {
    let key;
    let m = UNIT_PRICE_RE.exec(part);
    if (m) key = m[3] === 'kwh' ? 'e' : 'm';
    else if ((m = SESSION_RE.exec(part) ?? SESSION_FEE_RE.exec(part))) key = 's';
    else return { reject: LONE_AMOUNT_RE.test(part) ? 'unqualified-amount' : 'unrecognised' };
    if (out[key] !== undefined) return { reject: 'duplicate-component' };
    const v = amountOf(m[1], m[2]);
    const [lo, hi] = TARIFF_BOUNDS[key];
    if (!(v >= lo && v <= hi)) return { reject: 'out-of-range' };
    out[key] = v;
  }
  if (out.e === undefined && out.m === undefined) return { reject: 'unqualified-amount' };
  return out;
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
    st.tariffs.push({ text: row.tarification, kw: power.kw, date: String(row.date_maj ?? '').trim().slice(0, 10) });
  }

  /**
   * @param {{ availability?: Map<string, {s: string, t: number}>, now?: number }} opts
   */
  function finish({ availability = new Map(), now = Date.now() } = {}) {
    const priceStats = { priced: 0, tiered: 0, components: 0, partial: 0, tesla: 0, noTariff: 0, rejected: 0, inconsistent: 0, stale: 0, reasons: {} };
    let withAvailability = 0;
    const out = [];
    // Station → charge point ids: persisted as ev/FR/points.json so the 2-hourly
    // availability run can work from the published tiles alone (the tiles only
    // carry station-level aggregates, the dynamic file only point ids).
    const points = {};
    for (const st of stations.values()) {
      if (st.points.length > 0) points[st.id] = st.points;
      const tariff = st.tesla ? null : stationTariff(st.tariffs, now, priceStats);
      if (st.tesla) priceStats.tesla++;
      const av = stationAvailability(st.points, availability, now);
      if (av) withAvailability++;
      out.push(compactStation({
        id: st.id, lat: st.lat, lng: st.lng, name: st.name, op: st.op, addr: st.addr,
        kw: st.kw, n: st.n, c: sortConnectors(st.c), h: st.h, acc: st.acc,
        tesla: st.tesla || undefined, price: tariff?.price, tar: tariff?.tar, av: av ?? undefined,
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

const componentKey = (c) => `${c.e ?? ''}|${c.m ?? ''}|${c.s ?? ''}`;

/**
 * Station price (SPEC.md B16) from its fast points' declarations:
 * - one rejected declaration → no price for the station;
 * - all identical → one tariff;
 * - otherwise one tariff PER POWER (Allego: 0,49 €/kWh at 150 kW, 0,59 at
 *   300 kW), only if every power has a single tariff; never a range;
 * - newest `date_maj` older than PRICE_MAX_AGE_DAYS → no price.
 * Returns `{ price }` for a simple tariff (one tier, only €/kWh or €/min —
 * the shape older apps read) or `{ tar }`, or null.
 */
function stationTariff(tariffs, now, ps) {
  const declared = tariffs.filter((t) => String(t.text ?? '').trim() !== '');
  if (declared.length === 0) { ps.noTariff++; return null; }
  const parsed = declared.map((t) => ({ c: parseIrveTariff(t.text), kw: t.kw, date: t.date }));
  const bad = parsed.find((p) => p.c.reject);
  if (bad) {
    ps.rejected++;
    ps.reasons[bad.c.reject] = (ps.reasons[bad.c.reject] ?? 0) + 1;
    return null;
  }
  const groups = new Map(); // component key → { c, kw: Set }
  const keyByKw = new Map();
  for (const p of parsed) {
    const key = componentKey(p.c);
    if (keyByKw.has(p.kw) && keyByKw.get(p.kw) !== key) { ps.inconsistent++; return null; }
    keyByKw.set(p.kw, key);
    if (!groups.has(key)) groups.set(key, { c: p.c, kw: new Set() });
    groups.get(key).kw.add(p.kw);
  }
  const dates = parsed.map((p) => p.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const d = dates.at(-1);
  if (!d || now - Date.parse(`${d}T00:00:00Z`) > PRICE_MAX_AGE_DAYS * 86_400_000) { ps.stale++; return null; }
  ps.priced++;
  const tiers = [...groups.values()]
    .map(({ c, kw }) => {
      const tier = groups.size > 1 ? { kw: [...kw].sort((a, b) => a - b) } : {};
      for (const k of ['e', 'm', 's']) if (c[k] !== undefined) tier[k] = c[k];
      return tier;
    })
    .sort((a, b) => (a.kw?.[0] ?? 0) - (b.kw?.[0] ?? 0));
  if (tiers.length > 1) ps.tiered++;
  // Fast points WITHOUT a declaration at a power no declared point has (LIDL:
  // 120 kW at 0,39 €, 50 kW empty): the declared price must not read as the
  // station's price → tiers labelled by power + those powers listed as "not published".
  const declaredKw = new Set(parsed.map((p) => p.kw));
  const undeclared = [...new Set(tariffs.filter((t) => String(t.text ?? '').trim() === '').map((t) => t.kw))]
    .filter((kw) => !declaredKw.has(kw))
    .sort((a, b) => a - b);
  if (undeclared.length > 0) {
    ps.partial++;
    if (tiers.length === 1) tiers[0] = { kw: [...declaredKw].sort((a, b) => a - b), ...tiers[0] };
    return { tar: { d, t: tiers, x: undeclared } };
  }
  const only = tiers[0];
  const simple = tiers.length === 1 && Object.keys(only).length === 1;
  if (simple) return { price: only.e !== undefined ? { v: only.e, u: 'kWh', d } : { v: only.m, u: 'min', d } };
  if (tiers.some((t) => Object.keys(t).filter((k) => k !== 'kw').length > 1)) ps.components++;
  return { tar: { d, t: tiers } };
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
