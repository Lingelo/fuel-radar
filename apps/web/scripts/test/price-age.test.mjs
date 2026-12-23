import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS modules with type-only imports, loaded through Node's type stripping.
import { formatInstantAge, formatPriceAge, priceAge, priceAgeView, staleCountryText } from '../../src/lib/priceAge.ts';
import { staleCountries } from '../../src/lib/freshness.ts';
import { format } from '../../src/i18n/format.ts';
import { MESSAGES } from '../../src/i18n/messages.ts';

/*
 * Rejeu du rapport de défauts du 23/12/2026 (D1 Burgos, D2 Melgaço).
 * NOW tombe hors minuit à Paris (21:00) comme en UTC (20:00) : « aujourd'hui »
 * et « hier » ne dépendent pas du fuseau du runner. Les absolus sont formatés
 * avec un fuseau explicite.
 */
const NOW = Date.parse('2026-12-22T20:00:00Z');
const H = 3600_000;
const M = 60_000;
const D = 24 * H;
const TZ = 'Europe/Paris';
const fr = MESSAGES.fr;
const tr = (messages) => (key, params) => format(messages[key], params);
const ago = (ms) => new Date(NOW - ms).toISOString();
const ON = { showStaleWarning: true, countryShownElsewhere: false };

const ES = (n) => 100_000_000 + n;
const PT = (n) => 200_000_000 + n;

/** meta.json de la panne : ES en échec depuis 32 h, FR et PT rafraîchis il y a 1 h. */
const META_PANNE = {
  lastUpdate: ago(32 * H),
  countries: {
    FR: { lastUpdate: ago(1 * H), stations: 9000, status: 'ok' },
    ES: { lastUpdate: ago(32 * H), stations: 12000, status: 'stale', feed: { id: 'energia.serviciosmin.gob.es', official: true } },
    PT: { lastUpdate: ago(1 * H), stations: 3000, status: 'ok', feed: { id: 'precoscombustiveis.dgeg.gov.pt', official: true } },
  },
};

const view = (id, fp, meta = META_PANNE, opts = ON, messages = fr, tag = 'fr-FR') =>
  priceAgeView(priceAge(id, fp, meta, NOW), opts, messages, tag, TZ);

// ─── D1 : Burgos ────────────────────────────────────────

test('D1 Burgos : « hier à 13:00 · il y a 32 h » (jamais « hier » seul), titre = date et heure du relevé, alerte pays', () => {
  const age = priceAge(ES(9001), { p: 1.459, d: '2026-12-21' }, META_PANNE, NOW);
  assert.equal(age.precision, 'instant');
  assert.equal(age.at, NOW - 32 * H);
  assert.equal(age.ageMs, 32 * H);
  assert.equal(age.old, false);
  assert.equal(age.countryLate, true);

  const v = view(ES(9001), { p: 1.459, d: '2026-12-21' });
  assert.equal(v.label, 'hier à 13:00 · il y a 32 h');
  assert.notEqual(v.label, fr['time.dayYesterday']);
  assert.ok(v.title.startsWith('21/12/2026 13:00'), v.title);
  assert.equal(v.warn, 'countryLate');
  assert.equal(v.reason, fr['stale.country']);
});

test('D1 Burgos en espagnol : le libellé contient « 32 h »', () => {
  const v = view(ES(9001), { p: 1.459, d: '2026-12-21' }, META_PANNE, ON, MESSAGES.es, 'es-ES');
  assert.ok(v.label.includes('32 h'), v.label);
});

// ─── D2 : Melgaço, 7 stations ───────────────────────────

test('D2 Melgaço : 2 PT du 14/12 anciennes, 4 ES non rafraîchies, 1 seule station sans alerte', () => {
  const stations = [
    { id: PT(1), fp: { p: 1.689, d: '2026-12-14' }, who: 'Beq' },
    { id: PT(2), fp: { p: 1.699, d: '2026-12-14' }, who: 'Cepsa' },
    { id: ES(1), fp: { p: 1.459, d: '2026-12-21' } },
    { id: ES(2), fp: { p: 1.469, d: '2026-12-21' } },
    { id: ES(3), fp: { p: 1.479, d: '2026-12-21' } },
    { id: ES(4), fp: { p: 1.489, d: '2026-12-21' } },
    { id: PT(3), fp: { p: 1.719, d: '2026-12-22' } },
  ];
  const views = stations.map((s) => view(s.id, s.fp));

  for (const v of views.slice(0, 2)) {
    assert.equal(v.label, '14 déc. · il y a 8 j');
    assert.equal(v.warn, 'old');
    assert.equal(v.reason, fr['station.staleTitle']);
  }
  for (const s of stations.slice(0, 2)) assert.equal(priceAge(s.id, s.fp, META_PANNE, NOW).old, true);
  for (const v of views.slice(2, 6)) {
    assert.equal(v.label, 'hier à 13:00 · il y a 32 h');
    assert.equal(v.warn, 'countryLate');
  }
  assert.equal(views[6].label, "aujourd'hui");
  assert.equal(views[6].warn, null);
  assert.equal(views[6].reason, null);
  assert.equal(views.filter((v) => v.warn === null).length, 1, 'exactement 1 station sur 7 sans alerte');
});

// ─── A4 : réglage et indicateur porté ailleurs ──────────

test('showStaleWarning à faux : coupe l’alerte 72 h, jamais l’alerte pays', () => {
  const off = { showStaleWarning: false, countryShownElsewhere: false };
  assert.equal(view(PT(1), { p: 1.689, d: '2026-12-14' }, META_PANNE, off).warn, null);
  assert.equal(view(ES(1), { p: 1.459, d: '2026-12-21' }, META_PANNE, off).warn, 'countryLate');
});

test('countryShownElsewhere (carte, popover, fiche) : Burgos sans alerte sur le prix ; la PT ancienne garde la sienne', () => {
  const elsewhere = { showStaleWarning: true, countryShownElsewhere: true };
  const v = view(ES(9001), { p: 1.459, d: '2026-12-21' }, META_PANNE, elsewhere);
  assert.equal(v.warn, null);
  assert.equal(v.label, 'hier à 13:00 · il y a 32 h', 'l’âge exact reste affiché');
  assert.equal(view(PT(1), { p: 1.689, d: '2026-12-14' }, META_PANNE, elsewhere).warn, 'old');
});

test('prix ancien ET pays non rafraîchi : une seule alerte, « non rafraîchi » prime', () => {
  const meta = { lastUpdate: ago(80 * H), countries: { ES: { lastUpdate: ago(80 * H), stations: 1, status: 'stale' } } };
  const age = priceAge(ES(1), { p: 1.4, d: '2026-12-19' }, meta, NOW);
  assert.equal(age.old, true);
  assert.equal(age.countryLate, true);
  assert.equal(priceAgeView(age, ON, fr, 'fr-FR', TZ).warn, 'countryLate');
});

// ─── A2 : précision à l'instant, Espagne seulement (S4) ─

test('ES : instant seulement si le jour de Madrid du relevé est le d de la station', () => {
  // meta.json plus récent que les fichiers (cache) : on n'invente pas d'heure.
  const age = priceAge(ES(1), { p: 1.4, d: '2026-12-20' }, META_PANNE, NOW);
  assert.equal(age.precision, 'day');
  assert.equal(age.at, null);
  assert.equal(priceAgeView(age, ON, fr, 'fr-FR', TZ).label, '20 déc. · il y a 2 j');
});

test('ES : passage minuit à Madrid (20/12 23:30Z = 21/12 00:30 à Madrid)', () => {
  const meta = { lastUpdate: '2026-12-20T23:30:00Z', countries: { ES: { lastUpdate: '2026-12-20T23:30:00Z', stations: 1, status: 'stale' } } };
  const age21 = priceAge(ES(1), { p: 1.4, d: '2026-12-21' }, meta, NOW);
  assert.equal(age21.precision, 'instant');
  assert.equal(age21.at, Date.parse('2026-12-20T23:30:00Z'));
  assert.equal(priceAge(ES(1), { p: 1.4, d: '2026-12-20' }, meta, NOW).precision, 'day', 'jour UTC ≠ jour de Madrid');
});

test('FR, PT et meta nul : précision au jour, même avec un relevé pays lisible', () => {
  assert.equal(priceAge(75_001_234, { p: 1.8, d: '2026-12-22' }, META_PANNE, NOW).precision, 'day');
  assert.equal(priceAge(PT(1), { p: 1.7, d: '2026-12-22' }, META_PANNE, NOW).precision, 'day');
  const nul = priceAge(ES(1), { p: 1.4, d: '2026-12-21' }, null, NOW);
  assert.equal(nul.precision, 'day');
  assert.equal(nul.countryLate, false);
  assert.equal(priceAgeView(nul, ON, fr, 'fr-FR', TZ).label, fr['time.dayYesterday']);
});

test('ES : relevé pays illisible ou absent → précision au jour', () => {
  const meta = { lastUpdate: 'x', countries: { ES: { lastUpdate: 'hier', stations: 1, status: 'stale' } } };
  assert.equal(priceAge(ES(1), { p: 1.4, d: '2026-12-21' }, meta, NOW).precision, 'day');
  assert.equal(priceAge(ES(1), { p: 1.4, d: '2026-12-21' }, { lastUpdate: 'x' }, NOW).precision, 'day');
});

test('d avec heure (ISO) : instant lu tel quel, quel que soit le pays', () => {
  const age = priceAge(75_000_001, { p: 1.8, d: '2026-12-22T14:00:00Z' }, null, NOW);
  assert.equal(age.precision, 'instant');
  assert.equal(age.ageMs, 6 * H);
});

// ─── R3 : fuseau de la station ──────────────────────────

test('sans fuseau donné : celui du pays de la station, jamais celui de la machine', () => {
  // 22/12 23:30Z : 00 h 30 le 23 à Paris, encore le 22 au Portugal.
  const minuit = Date.parse('2026-12-22T23:30:00Z');
  const label = (id) => priceAgeView(priceAge(id, { p: 1.7, d: '2026-12-22' }, null, minuit), ON, fr, 'fr-FR').label;
  assert.equal(label(PT(1)), "aujourd'hui");
  assert.equal(label(75_001_234), 'hier');
});

test('d avec heure, station portugaise en été : 12:40Z s’écrit 13:40, signalé sur un téléphone à l’heure de Paris', () => {
  const now = Date.parse('2026-07-14T13:05:00Z');
  const age = priceAge(PT(1), { p: 1.7, d: '2026-07-14T12:40:00Z' }, null, now);
  const v = priceAgeView(age, ON, fr, 'fr-FR');
  assert.equal(v.label, 'à 13:40 · il y a 25 min');
  assert.equal(v.title, '14/07/2026 13:40');
  const away = priceAgeView(age, ON, fr, 'fr-FR', undefined, 'Europe/Paris');
  assert.equal(away.label, 'à 13:40 (heure locale) · il y a 25 min');
  assert.equal(away.title, '14/07/2026 13:40 (heure locale)');
});

test('Canaries : le jour du relevé se vérifie à Madrid, l’heure s’affiche aux Canaries', () => {
  // 21/12 00:30 à Madrid = 20/12 23:30 aux Canaries.
  const meta = { lastUpdate: 'x', countries: { ES: { lastUpdate: '2026-12-20T23:30:00Z', stations: 1, status: 'ok' } } };
  const age = priceAge(ES(1), { p: 1.2, d: '2026-12-21' }, meta, Date.parse('2026-12-21T12:00:00Z'), 'Atlantic/Canary');
  assert.equal(age.precision, 'instant');
  assert.equal(priceAgeView(age, ON, fr, 'fr-FR').label, 'hier à 23:30 · il y a 12 h');
});

test('prix FR et PT : un jour, jamais une heure ; forme « dans une phrase » fournie', () => {
  for (const id of [75_001_234, PT(1)]) {
    for (const d of ['2026-12-22', '2026-12-21', '2026-12-14']) {
      const v = view(id, { p: 1.7, d });
      assert.doesNotMatch(v.label + v.sentence + v.title, /\d{1,2}:\d{2}/, `${id} ${d}`);
    }
  }
  assert.equal(view(PT(1), { p: 1.7, d: '2026-12-14' }).sentence, 'le 14 déc. · il y a 8 j');
  assert.equal(view(PT(1), { p: 1.7, d: '2026-12-21' }).sentence, 'hier');
});

// ─── Cas limites du prix lui-même ───────────────────────

test('prix absent ou date illisible : pas d’alerte d’âge, libellé neutre', () => {
  const absent = priceAgeView(priceAge(PT(1), undefined, META_PANNE, NOW), ON, fr, 'fr-FR', TZ);
  assert.equal(absent.label, '—');
  assert.equal(absent.warn, null);
  const illisible = priceAgeView(priceAge(PT(1), { p: 1, d: 'n/a' }, META_PANNE, NOW), ON, fr, 'fr-FR', TZ);
  assert.equal(illisible.label, 'n/a');
  assert.equal(illisible.warn, null);
});

test('jour futur (fuseau de l’utilisateur en retard sur la station) : « aujourd’hui », pas ancien', () => {
  const age = priceAge(75_000_001, { p: 1.8, d: '2026-12-23' }, null, NOW);
  assert.equal(age.old, false);
  assert.equal(priceAgeView(age, ON, fr, 'fr-FR', TZ).label, "aujourd'hui");
});

test('jour : seuil de 72 h compté depuis minuit UTC (règle d’isStale inchangée)', () => {
  // 2026-12-19T00:00Z + 72 h = 22/12 00:00Z < NOW → ancien ; 2026-12-20 → non.
  assert.equal(priceAge(PT(1), { p: 1, d: '2026-12-19' }, null, NOW).old, true);
  assert.equal(priceAge(PT(1), { p: 1, d: '2026-12-20' }, null, NOW).old, false);
});

test('instant : seuil de 72 h sur l’âge exact', () => {
  assert.equal(priceAge(1, { p: 1, d: ago(72 * H - M) }, null, NOW).old, false);
  assert.equal(priceAge(1, { p: 1, d: ago(72 * H + M) }, null, NOW).old, true);
  assert.equal(priceAge(1, { p: 1, d: new Date(NOW + 5 * H).toISOString() }, null, NOW).old, false, 'futur');
});

test('horloge à 0 (meta jamais chargé) : aucun âge calculé, aucune alerte, aucun libellé absurde', () => {
  const age = priceAge(PT(1), { p: 1, d: '2026-12-14' }, null, 0);
  assert.equal(age.old, false);
  assert.equal(age.countryLate, false);
  const v = priceAgeView(age, ON, fr, 'fr-FR', TZ);
  assert.equal(v.warn, null);
  assert.equal(v.label, '14 déc.');
  const es = priceAgeView(priceAge(ES(1), { p: 1, d: '2026-12-21' }, META_PANNE, 0), ON, fr, 'fr-FR', TZ);
  assert.equal(es.label, '21 déc.');
  assert.equal(es.warn, null);
});

// ─── A3 : la règle des instants (S5) ────────────────────

test('formatInstantAge : 59 s, 59 min, 47 h, 49 h, 8 j', () => {
  const at = (ms) => formatInstantAge(ms, NOW - ms, tr(fr), 'fr-FR', TZ);
  assert.equal(at(59_000), "à l'instant");
  assert.equal(at(59 * M), 'il y a 59 min');
  assert.equal(at(47 * H), 'il y a 47 h');
  assert.equal(at(47 * H + 59 * M), 'il y a 47 h', 'heures entières écoulées');
  assert.equal(at(49 * H), 'il y a 2 j');
  assert.equal(at(8 * D), '14/12/2026');
  assert.equal(at(-5 * M), "à l'instant", 'futur : jamais « il y a -5 min »');
});

test('formatPriceAge : instant → libellé + absolu ; jour → libellé + date longue', () => {
  const inst = formatPriceAge(priceAge(ES(1), { p: 1, d: '2026-12-21' }, META_PANNE, NOW), fr, 'fr-FR', TZ);
  assert.deepEqual(inst, { label: 'hier à 13:00 · il y a 32 h', title: '21/12/2026 13:00' });
  const day = formatPriceAge(priceAge(PT(1), { p: 1, d: '2026-12-14' }, META_PANNE, NOW), fr, 'fr-FR', TZ);
  assert.equal(day.label, '14 déc. · il y a 8 j');
  assert.equal(day.title, '14 déc. 2026');
});

// ─── Bandeau et StaleReading (T7, S1) ───────────────────

test('D1 bandeau : nomme l’Espagne, la date et l’heure du relevé, et « il y a 32 h »', () => {
  const list = staleCountries(META_PANNE, NOW);
  assert.deepEqual(list.map((r) => r.country), ['ES'], 'le bandeau s’affiche pour l’Espagne seule');
  assert.equal(staleCountryText('stale.banner', list[0], fr, 'fr-FR', NOW, TZ), 'Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h)');
  assert.equal(staleCountryText('stale.reading', list[0], fr, 'fr-FR', NOW, TZ), 'Prix Espagne non rafraîchis : relevé du 21/12/2026 13:00 (il y a 32 h)');
  for (const [locale, tag] of [['es', 'es-ES'], ['pt', 'pt-PT'], ['en', 'en-GB']]) {
    const text = staleCountryText('stale.banner', list[0], MESSAGES[locale], tag, NOW, TZ);
    assert.ok(text.includes('32 h') && text.includes('13:00'), `${locale} : ${text}`);
    assert.ok(text.includes(MESSAGES[locale]['trends.countryES']), `${locale} : pays nommé`);
  }
});

test('relevé portugais d’été : 13:40 au Portugal, sans dépendre de la machine ; « heure locale » vu de Paris, dans la même parenthèse', () => {
  const now = Date.parse('2026-07-15T13:40:00Z');
  const reading = { country: 'PT', lastUpdate: '2026-07-14T12:40:00Z' };
  const lead = 'Prix Portugal non rafraîchis : relevé du 14/07/2026 13:40';
  assert.equal(staleCountryText('stale.banner', reading, fr, 'fr-FR', now), `${lead} (il y a 25 h)`);
  assert.equal(staleCountryText('stale.reading', reading, fr, 'fr-FR', now, undefined, 'Europe/Paris'), `${lead} (heure locale, il y a 25 h)`);
  assert.equal(staleCountryText('stale.reading', reading, fr, 'fr-FR', now, 'Atlantic/Azores'), 'Prix Portugal non rafraîchis : relevé du 14/07/2026 12:40 (il y a 25 h)');
});

test('panne de plus d’une semaine : une durée, pas la date répétée', () => {
  const reading = { country: 'ES', lastUpdate: '2026-12-13T12:00:00Z' };
  assert.equal(staleCountryText('stale.banner', reading, fr, 'fr-FR', NOW), 'Prix Espagne non rafraîchis : relevé du 13/12/2026 13:00 (il y a 9 j)');
});

test('stale.* : plus aucune mention de « 48 » (le seuil n’est plus 48 h), dans les 4 langues', () => {
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    for (const key of ['stale.banner', 'stale.reading', 'stale.country', 'stale.when']) {
      assert.ok(!messages[key].includes('48'), `${locale} : ${key} mentionne encore 48`);
    }
  }
});

// ─── i18n (S8) ──────────────────────────────────────────

const NEW_KEYS = { 'time.dayAgo': ['date', 'n'], 'stale.when': ['ago', 'date'] };
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('i18n : chaque nouvelle clé existe en fr, es, pt et en, avec les mêmes paramètres', () => {
  for (const [key, params] of Object.entries(NEW_KEYS)) {
    for (const [locale, messages] of Object.entries(MESSAGES)) {
      const text = messages[key];
      assert.equal(typeof text, 'string', `${locale} : ${key} manquante`);
      assert.ok(text.trim().length > 0, `${locale} : ${key} vide`);
      assert.deepEqual(placeholders(text), params, `${locale} : ${key} paramètres`);
    }
  }
});

test('format partagé : pluriel choisi par n, comme le provider', () => {
  assert.equal(format('{n} station|{n} stations', { n: 1 }), '1 station');
  assert.equal(format('{n} station|{n} stations', { n: 3 }), '3 stations');
  assert.equal(format('a|b'), 'a');
  assert.equal(format('{x} {y}', { x: 1 }), '1 {y}');
});
