import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module with type-only imports, loaded through Node's type stripping.
import {
  COUNTRY_LATE_STALE_MS,
  COUNTRY_STALE_MS,
  ES_ID_OFFSET,
  PT_ID_OFFSET,
  bannerDismissKey,
  countryRows,
  dismissReadings,
  formatReading,
  isBannerVisible,
  isCountryLate,
  isCountryStale,
  stationCountry,
  stationReading,
  staleCountries,
} from '../../src/lib/freshness.ts';
import { ES_ID_OFFSET as SCRIPT_ES_OFFSET, PT_ID_OFFSET as SCRIPT_PT_OFFSET } from '../lib/iberia.mjs';
import { COUNTRY_STALE_MS as SCRIPT_STALE_MS } from '../lib/meta.mjs';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const H = 3600_000;
const meta = (countries) => ({ lastUpdate: ago(0), countries });
const country = (lastUpdate, status = 'ok') => ({ lastUpdate, stations: 1000, status });

// ─── Seuil et cas limites (D1, D3) ──────────────────────

test('freshness : même seuil (48 h) et mêmes offsets d’id que le pipeline', () => {
  assert.equal(COUNTRY_STALE_MS, 48 * H);
  assert.equal(COUNTRY_STALE_MS, SCRIPT_STALE_MS);
  assert.equal(ES_ID_OFFSET, SCRIPT_ES_OFFSET);
  assert.equal(PT_ID_OFFSET, SCRIPT_PT_OFFSET);
});

test('isCountryStale : 47 h 59 non, 48 h pile non, 48 h 01 oui', () => {
  assert.equal(isCountryStale(meta({ ES: country(ago(48 * H - 60_000)) }), 'ES', NOW), false);
  assert.equal(isCountryStale(meta({ ES: country(ago(48 * H)) }), 'ES', NOW), false);
  assert.equal(isCountryStale(meta({ ES: country(ago(48 * H + 60_000)) }), 'ES', NOW), true);
});

test('isCountryStale : date absente, illisible ou future → pas d’indicateur', () => {
  assert.equal(isCountryStale(meta({ ES: country(null) }), 'ES', NOW), false);
  assert.equal(isCountryStale(meta({ ES: { stations: 1, status: 'stale' } }), 'ES', NOW), false);
  assert.equal(isCountryStale(meta({ ES: country('hier') }), 'ES', NOW), false);
  assert.equal(isCountryStale(meta({ ES: country(new Date(NOW + 72 * H).toISOString()) }), 'ES', NOW), false);
});

test('isCountryStale : pays absent, countries absent ou meta nul → pas d’indicateur', () => {
  assert.equal(isCountryStale(meta({ FR: country(ago(100 * H)) }), 'ES', NOW), false);
  assert.equal(isCountryStale({ lastUpdate: ago(100 * H) }, 'ES', NOW), false, 'pas de repli sur le lastUpdate global');
  assert.equal(isCountryStale(null, 'ES', NOW), false);
  assert.equal(isCountryStale(undefined, 'FR', NOW), false);
});

test('isCountryStale : le statut ne compte pas, seul l’âge du relevé', () => {
  assert.equal(isCountryStale(meta({ PT: country(ago(49 * H), 'ok') }), 'PT', NOW), true);
  assert.equal(isCountryStale(meta({ PT: country(ago(2 * H), 'stale') }), 'PT', NOW), false);
});

test('stationCountry : bornes des id FR / ES / PT', () => {
  assert.equal(stationCountry(1), 'FR');
  assert.equal(stationCountry(99_999_999), 'FR');
  assert.equal(stationCountry(100_000_000), 'ES');
  assert.equal(stationCountry(199_999_999), 'ES');
  assert.equal(stationCountry(200_000_000), 'PT');
  assert.equal(stationCountry(200_012_345), 'PT');
});

test('staleCountries : liste ordonnée FR, ES, PT des pays anciens, avec leur relevé', () => {
  const m = meta({ PT: country(ago(50 * H)), ES: country(ago(60 * H)), FR: country(ago(49 * H)) });
  assert.deepEqual(staleCountries(m, NOW), [
    { country: 'FR', lastUpdate: ago(49 * H) },
    { country: 'ES', lastUpdate: ago(60 * H) },
    { country: 'PT', lastUpdate: ago(50 * H) },
  ]);
  assert.deepEqual(staleCountries(meta({ FR: country(ago(1 * H)), ES: country(ago(60 * H)) }), NOW), [{ country: 'ES', lastUpdate: ago(60 * H) }]);
  assert.deepEqual(staleCountries(null, NOW), []);
});

test('stationReading : station ES avec ES ancien → relevé ; station FR avec FR à jour → null ; meta nul → null', () => {
  const m = meta({ FR: country(ago(2 * H)), ES: country(ago(60 * H)) });
  assert.deepEqual(stationReading(m, 100_004_375, NOW), { country: 'ES', lastUpdate: ago(60 * H) });
  assert.equal(stationReading(m, 75_001_234, NOW), null);
  assert.equal(stationReading(m, 200_000_001, NOW), null, 'PT absent de meta');
  assert.equal(stationReading(null, 100_004_375, NOW), null);
});

test('countryRows : toujours 3 lignes FR, ES, PT ; date absente ou illisible → null, pas ancien', () => {
  const rows = countryRows(meta({ ES: country(ago(60 * H), 'stale'), PT: country('hier') }), NOW);
  assert.deepEqual(rows, [
    { country: 'FR', lastUpdate: null, stale: false },
    { country: 'ES', lastUpdate: ago(60 * H), stale: true },
    { country: 'PT', lastUpdate: null, stale: false },
  ]);
  assert.deepEqual(countryRows(null, NOW).map((r) => r.country), ['FR', 'ES', 'PT']);
});

test('bannerDismissKey : même liste → même clé ; liste vide → clé vide ; liste changée → autre clé', () => {
  const es = { country: 'ES', lastUpdate: '2026-12-21T01:00:00.000Z' };
  const pt = { country: 'PT', lastUpdate: '2026-12-20T01:00:00.000Z' };
  assert.equal(bannerDismissKey([es]), bannerDismissKey([{ ...es }]));
  assert.equal(bannerDismissKey([]), '');
  assert.notEqual(bannerDismissKey([es]), bannerDismissKey([es, pt]), 'un pays de plus');
  assert.notEqual(bannerDismissKey([es]), bannerDismissKey([{ ...es, lastUpdate: '2026-12-22T01:00:00.000Z' }]), 'nouvelle panne après une reprise');
});

test('isBannerVisible : rien sans pays ancien ; masqué pour cette liste ; réapparaît si la liste change', () => {
  const es = [{ country: 'ES', lastUpdate: '2026-12-21T01:00:00.000Z' }];
  const esPt = [...es, { country: 'PT', lastUpdate: '2026-12-20T01:00:00.000Z' }];
  assert.equal(isBannerVisible([], null), false);
  assert.equal(isBannerVisible([], ''), false, 'clé vide masquée ≠ liste vide affichée');
  assert.equal(isBannerVisible(es, null), true);
  assert.equal(isBannerVisible(es, bannerDismissKey(es)), false);
  assert.equal(isBannerVisible(esPt, bannerDismissKey(es)), true);
});

test('Masquer, liste limitée à la zone visible : un pays masqué le reste quand la vue change', () => {
  const es = { country: 'ES', lastUpdate: '2026-12-21T01:00:00.000Z' };
  const pt = { country: 'PT', lastUpdate: '2026-12-20T01:00:00.000Z' };
  // ES et PT masqués ensemble à la frontière, puis un seul des deux en vue.
  const both = dismissReadings(null, [es, pt]);
  assert.equal(isBannerVisible([es], both), false);
  assert.equal(isBannerVisible([pt], both), false);
  // Masqués l'un après l'autre : le second n'efface pas le premier.
  const onlyEs = dismissReadings(null, [es]);
  assert.equal(isBannerVisible([pt], onlyEs), true, 'le Portugal n’a jamais été masqué');
  const oneByOne = dismissReadings(onlyEs, [pt]);
  assert.equal(isBannerVisible([es, pt], oneByOne), false);
  assert.equal(dismissReadings(oneByOne, [es]), oneByOne, 'pas de doublon');
  assert.equal(isBannerVisible([{ ...es, lastUpdate: '2026-12-22T01:00:00.000Z' }], oneByOne), true, 'nouvelle panne après une reprise');
});

// ─── i18n (R5, S9) ──────────────────────────────────────

const NEW_KEYS = { 'stale.banner': ['country', 'date'], 'stale.country': [], 'stale.reading': ['country', 'date'], 'stale.dismiss': [], 'settings.reading': ['ago', 'date'] };
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('i18n : chaque nouvelle clé existe en fr, es, pt et en, avec les mêmes paramètres', async () => {
  const { MESSAGES } = await import('../../src/i18n/messages.ts');
  assert.deepEqual(Object.keys(MESSAGES).sort(), ['en', 'es', 'fr', 'pt']);
  for (const [key, params] of Object.entries(NEW_KEYS)) {
    for (const [locale, messages] of Object.entries(MESSAGES)) {
      const text = messages[key];
      assert.equal(typeof text, 'string', `${locale} : ${key} manquante`);
      assert.ok(text.trim().length > 0, `${locale} : ${key} vide`);
      assert.ok(!text.includes('|'), `${locale} : ${key} contient « | » (séparateur de pluriel)`);
      assert.deepEqual(placeholders(text), params, `${locale} : ${key} paramètres`);
    }
  }
});

test('i18n : les libellés à 72 h par station ne changent pas', async () => {
  const { MESSAGES } = await import('../../src/i18n/messages.ts');
  assert.equal(MESSAGES.fr['station.staleTitle'], 'Donnée non rafraîchie depuis plus de 72 h');
  assert.equal(MESSAGES.es['station.staleTitle'], 'Dato sin actualizar desde hace más de 72 h');
  assert.equal(MESSAGES.pt['station.staleTitle'], 'Dados não atualizados há mais de 72 h');
  assert.equal(MESSAGES.en['station.staleTitle'], 'Data not refreshed for over 72 h');
  assert.equal(MESSAGES.fr['settings.staleWarn'], 'Avertir si données > 72 h');
  assert.equal(MESSAGES.en['settings.staleWarn'], 'Warn if data > 72 h');
});

test('formatReading : date et heure locales, fuseau explicite ; valeur illisible → tiret', () => {
  assert.equal(formatReading('2026-12-21T01:30:00Z', 'fr-FR', 'Europe/Paris'), '21/12/2026 02:30');
  assert.equal(formatReading('2026-12-21T01:30:00Z', 'en-GB', 'Europe/Lisbon'), '21/12/2026, 01:30');
  assert.equal(formatReading('hier', 'fr-FR', 'Europe/Paris'), '—');
  assert.equal(formatReading(null, 'fr-FR', 'Europe/Paris'), '—');
});

// ─── isCountryLate : « non rafraîchi » dès 6 h de panne prouvée (lot âge et source, A1, S3) ──

const M = 60_000;

test('isCountryLate : seuil de 6 h, trois fois la cadence du robot', () => {
  assert.equal(COUNTRY_LATE_STALE_MS, 6 * H);
});

test('isCountryLate : stale à 5 h 59 non, 6 h pile non, 6 h 01 oui', () => {
  assert.equal(isCountryLate(meta({ ES: country(ago(6 * H - M), 'stale') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: country(ago(6 * H), 'stale') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: country(ago(6 * H + M), 'stale') }), 'ES', NOW), true);
});

test('isCountryLate : ok à 47 h non, 48 h 01 oui (filet si le robot s’arrête)', () => {
  assert.equal(isCountryLate(meta({ ES: country(ago(47 * H), 'ok') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: country(ago(48 * H + M), 'ok') }), 'ES', NOW), true);
});

test('isCountryLate : unknown ou statut absent à 30 h → pas de preuve, pas d’indicateur', () => {
  assert.equal(isCountryLate(meta({ ES: country(ago(30 * H), 'unknown') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: { lastUpdate: ago(30 * H), stations: 1 } }), 'ES', NOW), false);
});

test('isCountryLate : date absente, illisible ou future → faux, même en stale', () => {
  assert.equal(isCountryLate(meta({ ES: country(null, 'stale') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: { stations: 1, status: 'stale' } }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: country('hier', 'stale') }), 'ES', NOW), false);
  assert.equal(isCountryLate(meta({ ES: country(new Date(NOW + 72 * H).toISOString(), 'stale') }), 'ES', NOW), false);
  assert.equal(isCountryLate(null, 'ES', NOW), false);
});

test('Burgos (D1) : ES stale à 32 h → staleCountries contient ES, stationReading donne le relevé ES', () => {
  const m = meta({ FR: country(ago(1 * H)), ES: country(ago(32 * H), 'stale'), PT: country(ago(2 * H)) });
  assert.equal(isCountryStale(m, 'ES', NOW), false, 'le seuil de 48 h, lui, ne bouge pas');
  assert.deepEqual(staleCountries(m, NOW), [{ country: 'ES', lastUpdate: ago(32 * H) }]);
  assert.deepEqual(stationReading(m, 100_009_001, NOW), { country: 'ES', lastUpdate: ago(32 * H) });
  assert.equal(stationReading(m, 200_000_001, NOW), null);
  assert.deepEqual(countryRows(m, NOW).map((r) => r.stale), [false, false, false], 'Réglages : icône rouge toujours à 48 h');
});
