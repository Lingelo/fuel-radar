import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS modules with type-only imports, loaded through Node's type stripping.
import { sourceLineView, sourceName, sourceOf, sourceText } from '../../src/lib/source.ts';
import { MESSAGES } from '../../src/i18n/messages.ts';

const fr = MESSAGES.fr;
const meta = (country, feed) => ({ lastUpdate: '2026-12-22T10:00:00Z', countries: { [country]: { lastUpdate: '2026-12-22T10:00:00Z', stations: 1, status: 'ok', feed } } });

// ─── Tableau d'A5 (S6) ──────────────────────────────────

test('FR : donnees.roulez-eco.fr → prix-carburants.gouv.fr, officiel', () => {
  assert.deepEqual(sourceOf(meta('FR', { id: 'donnees.roulez-eco.fr', official: true }), 'FR'), {
    nameKey: 'source.name.FR', name: null, host: 'donnees.roulez-eco.fr', official: true,
  });
});

test('ES : les quatre hôtes officiels → MITECO, hôte sans le suffixe entre parenthèses', () => {
  for (const [id, host] of [
    ['energia.serviciosmin.gob.es', 'energia.serviciosmin.gob.es'],
    ['energia.serviciosmin.gob.es (FiltroProvincia)', 'energia.serviciosmin.gob.es'],
    ['sedeaplicaciones.minetur.gob.es', 'sedeaplicaciones.minetur.gob.es'],
    ['geoportalgasolineras.es', 'geoportalgasolineras.es'],
  ]) {
    assert.deepEqual(sourceOf(meta('ES', { id, official: true }), 'ES'), { nameKey: 'source.name.ES', name: null, host, official: true }, id);
  }
});

test('PT : precoscombustiveis.dgeg.gov.pt → DGEG', () => {
  assert.deepEqual(sourceOf(meta('PT', { id: 'precoscombustiveis.dgeg.gov.pt', official: true }), 'PT'), {
    nameKey: 'source.name.PT', name: null, host: 'precoscombustiveis.dgeg.gov.pt', official: true,
  });
});

test('preciosgasolina.es ou tout official: false → l’hôte, non officiel (jamais un ministère)', () => {
  assert.deepEqual(sourceOf(meta('ES', { id: 'preciosgasolina.es', official: false }), 'ES'), {
    nameKey: null, name: 'preciosgasolina.es', host: 'preciosgasolina.es', official: false,
  });
  // Un hôte officiel connu mais publié comme non officiel : on croit le pipeline.
  assert.equal(sourceOf(meta('ES', { id: 'geoportalgasolineras.es', official: false }), 'ES').nameKey, null);
  assert.equal(sourceOf(meta('ES', { id: 'preciosgasolina.es', official: true }), 'ES').official, false, 'preciosgasolina.es n’est jamais officiel');
});

test('id inconnu → hôte brut et nom brut, rien de deviné', () => {
  assert.deepEqual(sourceOf(meta('PT', { id: 'example.org (v2)', official: true }), 'PT'), {
    nameKey: null, name: 'example.org (v2)', host: 'example.org (v2)', official: true,
  });
});

test('feed absent, nul, mal formé ou meta nul → organisme officiel par défaut du pays, sans hôte', () => {
  const byDefault = (country) => ({ nameKey: `source.name.${country}`, name: null, host: null, official: true });
  assert.deepEqual(sourceOf(meta('ES', undefined), 'ES'), byDefault('ES'));
  assert.deepEqual(sourceOf(meta('ES', null), 'ES'), byDefault('ES'));
  assert.deepEqual(sourceOf(meta('ES', { id: 42 }), 'ES'), byDefault('ES'));
  assert.deepEqual(sourceOf(meta('FR', { id: 'donnees.roulez-eco.fr', official: true }), 'PT'), byDefault('PT'), 'pays absent');
  assert.deepEqual(sourceOf(null, 'FR'), byDefault('FR'));
  assert.deepEqual(sourceOf(undefined, 'PT'), byDefault('PT'));
});

// ─── Texte affiché ──────────────────────────────────────

test('sourceText : « Source : organisme · hôte », mention non officielle, sans hôte si inconnu', () => {
  const es = sourceOf(meta('ES', { id: 'energia.serviciosmin.gob.es (FiltroProvincia)', official: true }), 'ES');
  assert.equal(sourceName(es, fr), 'Ministère espagnol de la Transition écologique (MITECO)');
  assert.equal(sourceText(es, fr), 'Source : Ministère espagnol de la Transition écologique (MITECO) · energia.serviciosmin.gob.es');
  const pg = sourceOf(meta('ES', { id: 'preciosgasolina.es', official: false }), 'ES');
  assert.equal(sourceText(pg, fr), 'Source : preciosgasolina.es (source non officielle)');
  assert.equal(sourceText(sourceOf(null, 'PT'), fr), 'Source : Direção-Geral de Energia e Geologia (DGEG)');
});

// ─── i18n (S8) ──────────────────────────────────────────

// ─── Ligne Source de la fiche ───────────────────────────

const NOW = Date.parse('2026-12-22T20:00:00Z');
const H = 3600_000;
const TZ = 'Europe/Paris';

test('sourceLineView : ES stale à 32 h → MITECO, hôte, relevé et âge exacts, alerte pays avec raison', () => {
  const m = { lastUpdate: 'x', countries: { ES: { lastUpdate: new Date(NOW - 32 * H).toISOString(), stations: 1, status: 'stale', feed: { id: 'energia.serviciosmin.gob.es', official: true } } } };
  assert.deepEqual(sourceLineView(m, 'ES', NOW, fr, 'fr-FR', TZ), {
    source: 'Source : Ministère espagnol de la Transition écologique (MITECO) · energia.serviciosmin.gob.es',
    reading: 'relevé du 21/12/2026 13:00 (il y a 32 h)',
    late: true,
    reason: fr['stale.country'],
  });
});

test('sourceLineView : PT à jour → DGEG, pas d’alerte ; meta nul ou horloge à 0 → pas de relevé ni d’alerte', () => {
  const m = { lastUpdate: 'x', countries: { PT: { lastUpdate: new Date(NOW - 1 * H).toISOString(), stations: 1, status: 'ok', feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } } } };
  const pt = sourceLineView(m, 'PT', NOW, fr, 'fr-FR', TZ);
  assert.ok(pt.source.includes('DGEG'));
  assert.equal(pt.reading, 'relevé du 22/12/2026 20:00 (il y a 1 h)');
  assert.equal(pt.late, false);
  assert.equal(pt.reason, null);
  assert.deepEqual(sourceLineView(null, 'FR', NOW, fr, 'fr-FR', TZ), { source: 'Source : prix-carburants.gouv.fr', reading: null, late: false, reason: null });
  assert.equal(sourceLineView(m, 'PT', 0, fr, 'fr-FR', TZ).reading, null);
});

const NEW_KEYS = { 'source.reading': ['ago', 'date'], 'source.label': ['name'], 'source.unofficial': [], 'source.name.FR': [], 'source.name.ES': [], 'source.name.PT': [] };
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('i18n : chaque nouvelle clé existe en fr, es, pt et en, avec les mêmes paramètres', () => {
  for (const [key, params] of Object.entries(NEW_KEYS)) {
    for (const [locale, messages] of Object.entries(MESSAGES)) {
      const text = messages[key];
      assert.equal(typeof text, 'string', `${locale} : ${key} manquante`);
      assert.ok(text.trim().length > 0, `${locale} : ${key} vide`);
      assert.ok(!text.includes('|'), `${locale} : ${key} contient « | »`);
      assert.deepEqual(placeholders(text), params, `${locale} : ${key} paramètres`);
    }
  }
  for (const messages of Object.values(MESSAGES)) {
    assert.ok(messages['source.name.ES'].includes('MITECO'));
    assert.ok(messages['source.name.PT'].includes('DGEG'));
  }
});
