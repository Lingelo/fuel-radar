import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS modules with type-only imports, loaded through Node's type stripping.
import { absoluteReading, agoInBrackets, countryTimeZone, dayLabels, daysBetween, instantLabels, stationTimeZone } from '../../src/lib/readingTime.ts';
import { format } from '../../src/i18n/format.ts';
import { LOCALE_TAGS, MESSAGES } from '../../src/i18n/messages.ts';

/*
 * Every zone is explicit: the results must not depend on the machine's zone
 * (SPEC S2 replays this file under three TZ values).
 */
const PARIS = 'Europe/Paris';
const LISBON = 'Europe/Lisbon';
const at = (iso) => Date.parse(iso);
const ctx = (now, { locale = 'fr', timeZone = PARIS, deviceTimeZone } = {}) => ({
  now: typeof now === 'string' ? at(now) : now,
  tr: (key, params) => format(MESSAGES[locale][key], params),
  localeTag: LOCALE_TAGS[locale],
  timeZone,
  deviceTimeZone,
});

const NOW = '2026-12-23T20:00:00Z'; // 21:00 à Paris

// ─── Instant ────────────────────────────────────────────

test('instant du jour : l’heure d’abord, sans répéter le jour, puis la durée', () => {
  const l = instantLabels(at('2026-12-23T12:40:00Z'), ctx('2026-12-23T13:05:00Z'));
  assert.deepEqual(l, {
    when: 'à 13:40',
    whenInSentence: 'à 13:40',
    ago: 'il y a 25 min',
    label: 'à 13:40 · il y a 25 min',
    sentence: 'à 13:40 · il y a 25 min',
  });
});

test('instant d’hier : « hier à 13:00 · il y a 32 h »', () => {
  const l = instantLabels(at('2026-12-22T12:00:00Z'), ctx(NOW));
  assert.equal(l.label, 'hier à 13:00 · il y a 32 h');
  assert.equal(l.sentence, 'hier à 13:00 · il y a 32 h');
  assert.equal(l.when, 'hier à 13:00');
});

test('instant plus ancien : le jour et l’heure, « le » seulement dans une phrase', () => {
  const l = instantLabels(at('2026-12-14T07:05:00Z'), ctx(NOW));
  assert.equal(l.label, '14 déc. à 08:05 · il y a 9 j');
  assert.equal(l.sentence, 'le 14 déc. à 08:05 · il y a 9 j');
});

test('instant d’une autre année : l’année est écrite', () => {
  assert.equal(instantLabels(at('2025-12-14T07:05:00Z'), ctx(NOW)).label, '14 déc. 2025 à 08:05 · il y a 374 j');
  // L'année est celle de la station : le 31/12 à 23:30Z est déjà le 1er janvier à Paris.
  assert.equal(instantLabels(at('2026-12-31T23:30:00Z'), ctx('2027-01-05T12:00:00Z')).when, '1 janv. à 00:30');
});

test('durée : unités entières écoulées jusqu’à 48 h, puis jours de calendrier', () => {
  const ago = (min) => instantLabels(at(NOW) - min * 60_000, ctx(NOW)).ago;
  assert.equal(ago(0.5), "à l'instant");
  assert.equal(ago(59), 'il y a 59 min');
  assert.equal(ago(95), 'il y a 1 h', '1 h 35 n’est pas « 2 h »');
  assert.equal(ago(47 * 60 + 59), 'il y a 47 h');
  assert.equal(ago(49 * 60), 'il y a 2 j');
});

test('au-delà de 48 h, la durée s’accorde avec la date affichée', () => {
  // 14/12 23:50 → 23/12 00:10 : 8 jours et 20 minutes, mais 9 jours de calendrier.
  const l = instantLabels(at('2026-12-14T22:50:00Z'), ctx('2026-12-22T23:10:00Z'));
  assert.equal(l.label, '14 déc. à 23:50 · il y a 9 j');
});

test('instant légèrement futur (horloges décalées) : « à l’instant » ; nettement futur : aucune durée inventée', () => {
  assert.equal(instantLabels(at(NOW) + 2 * 60_000, ctx(NOW)).label, "à 21:02 · à l'instant");
  const later = instantLabels(at(NOW) + 26 * 3600_000, ctx(NOW));
  assert.equal(later.ago, null);
  assert.equal(later.label, '24 déc. à 23:00');
});

test('instant futur de quelques minutes qui passe minuit : l’heure seule, pas de date', () => {
  assert.equal(instantLabels(at('2026-12-23T23:01:00Z'), ctx('2026-12-23T22:58:00Z')).label, "à 00:01 · à l'instant");
});

test('instant illisible ou horloge absente', () => {
  assert.equal(instantLabels(NaN, ctx(NOW)).label, '—');
  assert.equal(instantLabels(NaN, ctx(NOW)).ago, null);
  // Sans horloge, « aujourd'hui » n'est pas connu : la date, sans durée.
  assert.equal(instantLabels(at('2026-12-14T07:05:00Z'), ctx(0)).label, '14 déc. à 08:05');
});

test('changement d’heure : « hier » par le calendrier, pas par 24 h', () => {
  // 25/10/2026 dure 25 h à Paris : 00:30 (22:30Z la veille) → 23:30 le même jour, 24 h après.
  assert.equal(instantLabels(at('2026-10-24T22:30:00Z'), ctx('2026-10-25T22:30:00Z')).when, 'à 00:30');
  // 29/03/2026 dure 23 h : 28/03 à 23:30 → 30/03 à 00:10, deux jours de calendrier.
  assert.equal(instantLabels(at('2026-03-28T22:30:00Z'), ctx('2026-03-29T22:10:00Z')).when, '28 mars à 23:30');
});

// ─── Jour seul ──────────────────────────────────────────

test('jour seul : aujourd’hui, hier, plus ancien, autre année', () => {
  assert.equal(dayLabels('2026-12-23', ctx(NOW)).label, "aujourd'hui");
  assert.equal(dayLabels('2026-12-22', ctx(NOW)).label, 'hier');
  assert.equal(dayLabels('2026-12-14', ctx(NOW)).label, '14 déc. · il y a 9 j');
  assert.equal(dayLabels('2026-12-14', ctx(NOW)).sentence, 'le 14 déc. · il y a 9 j');
  assert.equal(dayLabels('2025-12-14', ctx(NOW)).label, '14 déc. 2025 · il y a 374 j');
  assert.equal(dayLabels('2026-12-24', ctx(NOW)).label, "aujourd'hui", 'jour futur : jamais « il y a -1 j »');
  assert.equal(dayLabels('2026-12-14', ctx(0)).label, '14 déc.', 'sans horloge : la date seule');
});

test('un jour seul ne produit jamais d’heure, dans les 4 langues', () => {
  for (const locale of Object.keys(MESSAGES)) {
    for (const day of ['2026-12-23', '2026-12-22', '2026-12-14', '2025-12-14']) {
      const l = dayLabels(day, ctx(NOW, { locale, timeZone: LISBON, deviceTimeZone: PARIS }));
      for (const text of [l.when, l.whenInSentence, l.label, l.sentence]) assert.doesNotMatch(text, /\d{1,2}:\d{2}/, `${locale} ${day} : ${text}`);
    }
  }
});

test('jour illisible ou impossible : la chaîne brute, sans durée', () => {
  for (const raw of ['n/a', '2026-02-30', '2026-13-01']) {
    assert.deepEqual(dayLabels(raw, ctx(NOW)), { when: raw, whenInSentence: raw, ago: null, label: raw, sentence: raw });
  }
});

test('daysBetween : jours de calendrier dans le fuseau donné ; null si la date est illisible', () => {
  assert.equal(daysBetween('2026-12-14', at(NOW), PARIS), 9);
  assert.equal(daysBetween('2026-12-24', at(NOW), PARIS), -1);
  assert.equal(daysBetween('2026-02-30', at(NOW), PARIS), null);
});

// ─── Fuseau de la station ───────────────────────────────

test('fuseau par pays et par coordonnées : îles comprises', () => {
  assert.equal(stationTimeZone('FR', 43.49, -1.47), PARIS);
  assert.equal(stationTimeZone('FR', 41.93, 8.74), PARIS, 'Corse');
  assert.equal(stationTimeZone('ES', 42.34, -3.7), 'Europe/Madrid');
  assert.equal(stationTimeZone('ES', 36.53, -6.29), 'Europe/Madrid', 'Cadix');
  assert.equal(stationTimeZone('ES', 28.12, -15.43), 'Atlantic/Canary', 'Las Palmas');
  assert.equal(stationTimeZone('ES', 28.96, -13.55), 'Atlantic/Canary', 'Lanzarote');
  assert.equal(stationTimeZone('PT', 42.11, -8.26), LISBON, 'Melgaço');
  assert.equal(stationTimeZone('PT', 32.65, -16.91), 'Atlantic/Madeira', 'Funchal');
  assert.equal(stationTimeZone('PT', 37.74, -25.67), 'Atlantic/Azores', 'Ponta Delgada');
  assert.equal(countryTimeZone('FR'), PARIS);
  assert.equal(countryTimeZone('ES'), 'Europe/Madrid');
  assert.equal(countryTimeZone('PT'), LISBON);
});

test('Portugal en été : 12:40Z = 13:40 à Lisbonne, 14:40 à Paris, 12:40 aux Açores', () => {
  const t = at('2026-07-14T12:40:00Z');
  const now = '2026-07-14T13:05:00Z';
  assert.equal(instantLabels(t, ctx(now, { timeZone: LISBON })).label, 'à 13:40 · il y a 25 min');
  assert.equal(instantLabels(t, ctx(now, { timeZone: PARIS })).label, 'à 14:40 · il y a 25 min');
  assert.equal(instantLabels(t, ctx(now, { timeZone: 'Atlantic/Azores' })).label, 'à 12:40 · il y a 25 min');
  assert.equal(instantLabels(t, ctx(now, { timeZone: 'Atlantic/Canary' })).label, 'à 13:40 · il y a 25 min');
});

test('00 h 30 à Paris, 23 h 30 au Portugal : le relevé de 23:10 et le tarif du jour y sont « aujourd’hui »', () => {
  const now = '2026-12-22T23:30:00Z';
  const t = at('2026-12-22T23:10:00Z');
  assert.equal(instantLabels(t, ctx(now, { timeZone: LISBON })).when, 'à 23:10');
  assert.equal(dayLabels('2026-12-22', ctx(now, { timeZone: LISBON })).label, "aujourd'hui");
  assert.equal(dayLabels('2026-12-22', ctx(now, { timeZone: PARIS })).label, 'hier');
});

test('« (heure locale) » : seulement si l’horloge de l’appareil montre une autre heure à cet instant', () => {
  const t = at('2026-07-14T12:40:00Z');
  const now = '2026-07-14T13:05:00Z';
  const label = (timeZone, deviceTimeZone) => instantLabels(t, ctx(now, { timeZone, deviceTimeZone })).label;
  assert.equal(label(LISBON, PARIS), 'à 13:40 (heure locale) · il y a 25 min');
  assert.equal(label('Europe/Madrid', LISBON), 'à 14:40 (heure locale) · il y a 25 min');
  assert.equal(label('Europe/Madrid', PARIS), 'à 14:40 · il y a 25 min', 'fuseaux différents, même heure');
  assert.equal(label(LISBON, LISBON), 'à 13:40 · il y a 25 min');
  assert.equal(label(LISBON, undefined), 'à 13:40 · il y a 25 min', 'fuseau de l’appareil inconnu : pas de mention');
});

test('date absolue (infobulle, bandeau) : même fuseau, même mention', () => {
  const t = at('2026-07-14T12:40:00Z');
  assert.equal(absoluteReading(t, ctx(NOW, { timeZone: LISBON })), '14/07/2026 13:40');
  assert.equal(absoluteReading(t, ctx(NOW, { timeZone: LISBON, deviceTimeZone: PARIS })), '14/07/2026 13:40 (heure locale)');
  assert.equal(absoluteReading(NaN, ctx(NOW)), '—');
});

test('entre parenthèses : la durée, précédée de « heure locale » s’il le faut ; null sans horloge', () => {
  const t = at('2026-07-14T12:40:00Z');
  const now = '2026-07-14T13:05:00Z';
  assert.equal(agoInBrackets(t, ctx(now, { timeZone: LISBON })), 'il y a 25 min');
  assert.equal(agoInBrackets(t, ctx(now, { timeZone: LISBON, deviceTimeZone: PARIS })), 'heure locale, il y a 25 min');
  assert.equal(agoInBrackets(t, ctx(0, { timeZone: LISBON, deviceTimeZone: PARIS })), null);
  assert.equal(agoInBrackets(NaN, ctx(now)), null);
});

// ─── Les 4 langues ──────────────────────────────────────

test('4 langues : heure sur deux chiffres, 24 h', () => {
  const t = at('2026-12-14T07:05:00Z');
  const label = (locale) => instantLabels(t, ctx(NOW, { locale })).label;
  assert.equal(label('fr'), '14 déc. à 08:05 · il y a 9 j');
  assert.equal(label('es'), '14 dic a las 08:05 · hace 9 días');
  assert.equal(label('pt'), '14/12 às 08:05 · há 9 dias');
  assert.equal(label('en'), '14 Dec at 08:05 · 9 d ago');
  const sentence = (locale) => instantLabels(t, ctx(NOW, { locale })).sentence;
  assert.equal(sentence('es'), 'el 14 dic a las 08:05 · hace 9 días');
  assert.equal(sentence('pt'), 'a 14/12 às 08:05 · há 9 dias');
  assert.equal(sentence('en'), 'on 14 Dec at 08:05 · 9 d ago');
});

test('es et pt : l’article suit l’heure (singulier à 1 h seulement, pas à 0 h)', () => {
  const now = '2026-12-23T13:00:00Z';
  const when = (locale, iso) => instantLabels(at(iso), ctx(now, { locale })).when;
  assert.equal(when('es', '2026-12-22T23:30:00Z'), 'a las 00:30');
  assert.equal(when('es', '2026-12-23T00:05:00Z'), 'a la 01:05');
  assert.equal(when('es', '2026-12-23T12:00:00Z'), 'a las 13:00');
  assert.equal(when('pt', '2026-12-22T23:30:00Z'), 'às 00:30');
  assert.equal(when('pt', '2026-12-23T00:05:00Z'), 'à 01:05');
  assert.equal(when('es', '2026-12-22T00:05:00Z'), 'ayer a la 01:05');
  assert.equal(when('pt', '2026-12-22T12:00:00Z'), 'ontem às 13:00');
  assert.equal(when('es', '2026-12-14T00:05:00Z'), '14 dic a la 01:05');
});

const NEW_KEYS = {
  'time.atToday': ['time'],
  'time.atYesterday': ['time'],
  'time.atDate': ['date', 'time'],
  'time.onDate': ['date'],
  'time.withAge': ['ago', 'when'],
  'time.localTime': ['time'],
  'time.localTimeAgo': ['ago'],
};
/** Distinct placeholders: a « singular|plural » form repeats them. */
const placeholders = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

test('i18n : chaque clé time.* du lot existe dans les 4 langues, avec les mêmes paramètres dans chaque forme', () => {
  for (const [key, params] of Object.entries(NEW_KEYS)) {
    for (const [locale, messages] of Object.entries(MESSAGES)) {
      assert.equal(typeof messages[key], 'string', `${locale} : ${key} manquante`);
      for (const form of messages[key].split('|')) assert.deepEqual(placeholders(form), params, `${locale} : ${key}`);
    }
  }
});
