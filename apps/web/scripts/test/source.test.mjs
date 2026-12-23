import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS modules with type-only imports, loaded through Node's type stripping.
import { detailHeaderView, publisherText, sourceLineView, sourceName, sourceOf, sourceText } from '../../src/lib/source.ts';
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
    reading: 'fichier national du 21/12/2026 13:00 (il y a 32 h)',
    late: true,
    reason: fr['stale.country'],
  });
});

test('sourceLineView : PT à jour → DGEG, pas d’alerte ; meta nul ou horloge à 0 → pas de relevé ni d’alerte', () => {
  const m = { lastUpdate: 'x', countries: { PT: { lastUpdate: new Date(NOW - 1 * H).toISOString(), stations: 1, status: 'ok', feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } } } };
  const pt = sourceLineView(m, 'PT', NOW, fr, 'fr-FR', TZ);
  assert.ok(pt.source.includes('DGEG'));
  assert.equal(pt.reading, 'fichier national récupéré le 22/12/2026 20:00 (il y a 1 h)');
  assert.equal(pt.late, false);
  assert.equal(pt.reason, null);
  assert.deepEqual(sourceLineView(null, 'FR', NOW, fr, 'fr-FR', TZ), { source: 'Source : prix-carburants.gouv.fr', reading: null, late: false, reason: null });
  assert.equal(sourceLineView(m, 'PT', 0, fr, 'fr-FR', TZ).reading, null);
});

test('sourceLineView : sans fuseau donné, celui du pays ; « heure locale » dans la même parenthèse', () => {
  const m = meta('PT', { id: 'precoscombustiveis.dgeg.gov.pt', official: true }); // 10:00Z
  assert.equal(sourceLineView(m, 'PT', NOW, fr, 'fr-FR').reading, 'fichier national récupéré le 22/12/2026 10:00 (il y a 10 h)');
  assert.equal(sourceLineView(m, 'PT', NOW, fr, 'fr-FR', undefined, 'Europe/Paris').reading, 'fichier national récupéré le 22/12/2026 10:00 (heure locale, il y a 10 h)');
});

// ─── En-tête de la fiche : le tarif d'abord (A4, S4, S5) ─

/** Le 23/12/2026 à 12:40Z : 12:40 au Portugal, 13:40 à Paris et à Madrid. */
const J = Date.parse('2026-12-23T12:40:00Z');
const FEEDS = { FR: 'donnees.roulez-eco.fr', ES: 'energia.serviciosmin.gob.es', PT: 'precoscombustiveis.dgeg.gov.pt' };
const metaAt = (country, ageH, status = 'ok') => ({
  lastUpdate: 'x',
  countries: { [country]: { lastUpdate: new Date(J - ageH * H).toISOString(), stations: 1, status, feed: { id: FEEDS[country], official: true } } },
});
const MELGACO = { id: 200_000_001, lat: 42.11, lng: -8.26, fuels: { Gazole: { p: 1.689, d: '2026-12-14' } } };
const BURGOS = { id: 100_009_001, lat: 42.34, lng: -3.7, fuels: { Gazole: { p: 1.459, d: '2026-12-23' } } };
const header = (station, m, opts = {}) =>
  detailHeaderView({ station, selectedFuel: 'Gazole', meta: m, now: J, showStaleWarning: true, ...opts }, fr, 'fr-FR', opts.device);

test('D2 rejoué, Melgaço : le tarif de 9 jours en tête, le fichier d’il y a 1 h en second et nommé', () => {
  const h = header(MELGACO, metaAt('PT', 1));
  assert.deepEqual(h.lead, {
    text: 'Tarif Gazole mis à jour par la station le 14 déc. · il y a 9 j',
    warn: 'old',
    reason: fr['station.staleTitle'],
  });
  assert.equal(h.note, null);
  assert.equal(h.line.source, 'Source : Direção-Geral de Energia e Geologia (DGEG) · precoscombustiveis.dgeg.gov.pt');
  assert.equal(h.line.reading, 'fichier national récupéré le 23/12/2026 11:40 (il y a 1 h)');
  assert.equal(h.line.late, false);
});

test('en-tête : réglage « > 72 h » coupé → pas d’alerte sur le tarif, la date reste', () => {
  const h = header(MELGACO, metaAt('PT', 1), { showStaleWarning: false });
  assert.equal(h.lead.warn, null);
  assert.match(h.lead.text, /le 14 déc\. · il y a 9 j/);
});

test('en-tête FR : carburants de dates différentes → le tarif nommé est le carburant sélectionné', () => {
  const station = { id: 64_100_001, lat: 43.49, lng: -1.47, fuels: { Gazole: { p: 1.7, d: '2026-12-23' }, E10: { p: 1.8, d: '2026-12-20' } } };
  assert.equal(header(station, metaAt('FR', 1)).lead.text, "Tarif Gazole mis à jour par la station aujourd'hui");
  assert.equal(header(station, metaAt('FR', 1), { selectedFuel: 'E10' }).lead.text, 'Tarif SP95-E10 mis à jour par la station le 20 déc. · il y a 3 j');
  // Non vendu ici : le premier de la liste des prix, dans l'ordre de l'écran.
  assert.equal(header(station, metaAt('FR', 1), { selectedFuel: 'GPLc' }).lead.text, "Tarif Gazole mis à jour par la station aujourd'hui");
});

test('en-tête ES à jour : relevé national nommé, jamais « par la station », date dite une seule fois', () => {
  const h = header(BURGOS, metaAt('ES', 1));
  assert.deepEqual(h.lead, { text: 'Prix relevés à 12:40 · il y a 1 h', warn: null, reason: null });
  assert.equal(h.note, "Relevé national : la date de chaque tarif n'est pas publiée.");
  assert.equal(h.line.reading, null);
  assert.equal(h.line.late, false);
  assert.match(h.line.source, /MITECO/);
});

test('en-tête ES non rafraîchie : la ligne secondaire porte la date, l’alerte et sa raison', () => {
  const h = header({ ...BURGOS, fuels: { Gazole: { p: 1.459, d: '2026-12-22' } } }, metaAt('ES', 32, 'stale'));
  assert.equal(h.lead.text, 'Prix relevés hier à 05:40 · il y a 32 h');
  assert.equal(h.line.late, true);
  assert.equal(h.line.reason, fr['stale.country']);
  assert.equal(h.line.reading, 'fichier national du 22/12/2026 05:40 (il y a 32 h)');
});

test('en-tête ES : jour de la station ≠ jour du fichier → les deux dates sont dites', () => {
  const h = header({ ...BURGOS, fuels: { Gazole: { p: 1.459, d: '2026-12-21' } } }, metaAt('ES', 1));
  assert.equal(h.lead.text, 'Prix relevés le 21 déc. · il y a 2 j');
  assert.equal(h.line.reading, 'fichier national du 23/12/2026 12:40 (il y a 1 h)');
});

test('en-tête ES : jamais « par la station », dans les 4 langues ; les 4 langues nomment le fichier national', () => {
  const par = { fr: 'par la station', es: 'por la estación', pt: 'pelo posto', en: 'by the station' };
  const national = { fr: 'national', es: 'nacional', pt: 'nacional', en: 'national' };
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    const tag = { fr: 'fr-FR', es: 'es-ES', pt: 'pt-PT', en: 'en-GB' }[locale];
    const view = (station, m) => detailHeaderView({ station, selectedFuel: 'Gazole', meta: m, now: J, showStaleWarning: true }, messages, tag);
    const es = view(BURGOS, metaAt('ES', 1));
    assert.ok(!`${es.lead.text} ${es.note}`.includes(par[locale]), locale);
    assert.ok(es.note.toLowerCase().includes(national[locale]), locale);
    const pt = view(MELGACO, metaAt('PT', 1));
    assert.ok(pt.lead.text.includes(par[locale]) && pt.lead.text.includes('Gazole'), `${locale} : ${pt.lead.text}`);
    assert.ok(pt.line.reading.includes(national[locale]) && pt.line.reading.includes('11:40'), `${locale} : ${pt.line.reading}`);
  }
});

test('en-tête aux Canaries, vu d’un téléphone à l’heure de Paris', () => {
  const h = header({ ...BURGOS, lat: 28.12, lng: -15.43 }, metaAt('ES', 1), { device: 'Europe/Paris' });
  assert.equal(h.lead.text, 'Prix relevés à 11:40 (heure locale) · il y a 1 h');
});

test('bulle : l’organisme sans l’hôte ; la source non officielle est signalée (A6)', () => {
  assert.equal(publisherText(sourceOf(metaAt('PT', 1), 'PT'), fr), 'Source : Direção-Geral de Energia e Geologia (DGEG)');
  assert.equal(publisherText(sourceOf(metaAt('ES', 1), 'ES'), fr), 'Source : Ministère espagnol de la Transition écologique (MITECO)');
  assert.equal(publisherText(sourceOf(null, 'FR'), fr), 'Source : prix-carburants.gouv.fr');
  assert.equal(publisherText(sourceOf(meta('ES', { id: 'preciosgasolina.es', official: false }), 'ES'), fr), 'Source : preciosgasolina.es (source non officielle)');
});

test('en-tête sans meta, sans prix ou à date illisible : rien d’inventé', () => {
  const nul = header(MELGACO, null);
  assert.match(nul.lead.text, /le 14 déc\. · il y a 9 j/);
  assert.equal(nul.line.reading, null);
  const noFuel = header({ ...MELGACO, fuels: {} }, metaAt('PT', 1));
  assert.equal(noFuel.lead, null);
  assert.match(noFuel.line.reading, /fichier national récupéré le/);
  assert.equal(header({ ...MELGACO, fuels: { Gazole: { p: 1, d: 'n/a' } } }, metaAt('PT', 1)).lead, null);
  const esNoFuel = header({ ...BURGOS, fuels: {} }, metaAt('ES', 1));
  assert.equal(esNoFuel.note, null, 'pas de note sans ligne principale');
  assert.match(esNoFuel.line.reading, /fichier national du/, 'sans ligne principale, la date nationale reste');
});

const NEW_KEYS = { 'source.tariffLead': ['fuel', 'when'], 'source.snapshotLead': ['when'], 'source.snapshotNote': [], 'source.fetched': ['ago', 'date'], 'source.reading': ['ago', 'date'], 'source.label': ['name'], 'source.unofficial': [], 'source.name.FR': [], 'source.name.ES': [], 'source.name.PT': [] };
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
