import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module with type-only imports, loaded through Node's type stripping.
import { evTariffOf, tariffLines } from '../../src/lib/evTariff.ts';

const labels = { session: (v) => `${v} € par session`, tier: (kw) => `${kw} kW`, notPublished: 'prix non publié' };
const lines = (s, locale = 'fr-FR') => tariffLines(evTariffOf(s), locale, labels);
// Intl uses a narrow no-break space in French amounts: compare on plain spaces.
const plain = (ls) => ls.map((l) => ({ ...l, amounts: l.amounts.replace(/\s/g, ' ') }));

test('forme simple (tuiles d’avant v5 comprises) → une ligne sans palier', () => {
  assert.deepEqual(evTariffOf({ price: { v: 0.39, u: 'kWh', d: '2025-12-11' } }), { d: '2025-12-11', t: [{ e: 0.39 }] });
  assert.deepEqual(lines({ price: { v: 0.1, u: 'min', d: '2026-01-01' } }), [{ label: undefined, amounts: '0,10 €/min' }]);
});

test('paliers Allego : une ligne par puissance, libellé kW', () => {
  const tar = { d: '2026-03-05', t: [{ kw: [50], e: 0.49 }, { kw: [150, 250], e: 0.59 }] };
  assert.deepEqual(lines({ tar }), [
    { label: '50 kW', amounts: '0,49 €/kWh' },
    { label: '150 / 250 kW', amounts: '0,59 €/kWh' },
  ]);
});

test('puissances sans tarif : palier unique étiqueté + ligne « prix non publié »', () => {
  const tar = { d: '2025-12-11', t: [{ kw: [120], e: 0.39 }], x: [50, 180] };
  assert.deepEqual(lines({ tar }), [
    { label: '120 kW', amounts: '0,39 €/kWh' },
    { label: '50 / 180 kW', amounts: 'prix non publié', missing: true },
  ]);
  assert.equal(evTariffOf({ tar: { d: '2025-12-11', t: [{ e: 0.39 }], x: [50] } }), null, 'x sans kW sur le palier');
});

test('composantes : énergie + temps + session, décimales publiées gardées', () => {
  assert.deepEqual(plain(lines({ tar: { d: '2025-08-13', t: [{ e: 0.399, m: 0.06, s: 1 }] } })), [
    { label: undefined, amounts: '0,399 €/kWh + 0,06 €/min + 1,00 € par session' },
  ]);
  assert.deepEqual(lines({ tar: { d: '2025-08-13', t: [{ e: 0.39, s: 1 }] } }, 'en-GB'), [{ label: undefined, amounts: '0.39 €/kWh + 1.00 € par session' }]);
});

test('jamais de montant fabriqué : formes invalides → « non publié » (null)', () => {
  const bad = [
    {},
    { price: { u: 'kWh', d: '2026-01-01' } }, // pas de v → l'ancien code affichait NaN
    { price: { v: 0.4, u: 'kW', d: '2026-01-01' } },
    { tar: { d: '2026-01-01', t: [] } },
    { tar: { d: '2026-01-01', t: [{ s: 1 }] } },
    { tar: { d: '2026-01-01', t: [{ e: 'x' }] } },
    { tar: { d: '2026-01-01', t: [{ e: 0.4 }, { e: 0.5 }] } }, // plusieurs paliers sans kW
    { tar: { t: [{ e: 0.4 }] } },
  ];
  for (const s of bad) assert.equal(evTariffOf(s), null, JSON.stringify(s));
});
