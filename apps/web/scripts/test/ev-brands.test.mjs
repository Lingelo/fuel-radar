import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS modules loaded through Node's type stripping.
import { EV_BRANDS, evBrandOf, monogramTextColor } from '../../src/lib/evBrands.ts';
import { evNetworkOf } from '../../src/lib/evNetworks.ts';
import { contrastRatio } from '../../src/lib/evPin.ts';

// Every network the operator filter recognizes (lib/evNetworks.ts › KNOWN), by its label.
const KNOWN_LABELS = [
  'Tesla', 'Ionity', 'Fastned', 'Electra', 'TotalEnergies', 'Allego', 'Power Dot', 'Zunder', 'Avia Volt',
  'Easy Charge', 'Izivia', 'Engie Vianeo', 'Freshmile', 'EVzen', 'Driveco', 'E-Totem', 'eborn', 'bp pulse',
  'Milence', 'Mobive', 'Révéo', 'Sowatt', 'Soregies', 'SDEC Énergie', 'Eranovum', 'Qovoltis', 'InstaVolt',
  'Atlante', 'Stations-e', 'Lidl', 'Aldi', 'Carrefour', 'Auchan', 'E.Leclerc', 'Intermarché', 'Système U',
  'Decathlon', 'Norauto', 'Leroy Merlin', 'Repsol', 'Endesa X Way', 'Iberdrola', 'Wenea', 'Plenoil', 'Acciona',
  'Etecnic', 'Moeve', 'Galp', 'EDP', 'Prio', 'Naturgy', 'Mobi.E',
];

test('table réseaux : chaque réseau connu du filtre a une identité, aucune clé orpheline', () => {
  const keys = new Set();
  for (const label of KNOWN_LABELS) {
    const n = evNetworkOf(label);
    assert.ok(n, label);
    assert.ok(EV_BRANDS[n.key], `${label} (${n.key}) absent de EV_BRANDS`);
    keys.add(n.key);
  }
  keys.add('bump'); // générique (hors KNOWN), domaine vérifié
  for (const k of Object.keys(EV_BRANDS)) assert.ok(keys.has(k), `clé inconnue du filtre : ${k}`);
});

test('domaines : forme valide, et les pièges écartés (parking, homonyme)', () => {
  for (const [k, d] of Object.entries(EV_BRANDS)) {
    if (d.domain) assert.match(d.domain, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, k);
    assert.match(d.color, /^#[0-9A-Fa-f]{6}$/, k);
  }
  const dom = (k) => EV_BRANDS[k].domain;
  assert.equal(dom('tesla'), 'tesla.com');
  assert.equal(dom('ionity'), 'ionity.eu');
  assert.equal(dom('fastned'), 'fastnedcharging.com');
  assert.equal(dom('electra'), 'go-electra.com');
  assert.equal(dom('engie-vianeo'), 'engie-vianeo.com', 'vianeo.com est une autre société');
  assert.equal(dom('sowatt'), undefined, 'sowatt.com est à vendre');
  assert.equal(dom('bp-pulse'), undefined, 'bppulse.de : page parking');
});

test('identité : variantes réelles d\'un opérateur → même logo ; Tesla prioritaire sur le champ opérateur', () => {
  const ion = ['IONITY GMBH', 'IONITY GmbH Sucursal en España'].map((op) => evBrandOf({ op })?.logoUrl);
  assert.equal(new Set(ion).size, 1);
  assert.match(ion[0], /domain=ionity\.eu$/);
  assert.equal(evBrandOf({ op: 'Allego - Burger King Villejuif' })?.key, 'allego');
  assert.equal(evBrandOf({ op: 'Ionity', tesla: true })?.key, 'tesla');
  assert.equal(evBrandOf({ tesla: true })?.label, 'Tesla');
  for (const op of [undefined, '', '1165', '3 rue de l\'Artisanat', 'Charging Together', 'Tohmo']) {
    assert.equal(evBrandOf({ op }), null, `${op} : inconnu → ⚡`);
  }
});

test('monogrammes lisibles : lettre ≥ 4,5:1 sur chaque couleur de marque (blanche ou noire selon le fond)', () => {
  for (const [k, d] of Object.entries(EV_BRANDS)) {
    const fg = monogramTextColor(d.color);
    assert.ok(contrastRatio(fg, d.color.toLowerCase()) >= 4.5, `${k} ${d.color} / ${fg} : ${contrastRatio(fg, d.color.toLowerCase()).toFixed(2)}`);
  }
  assert.equal(monogramTextColor('#FFD200'), '#000000', 'jaune Fastned → lettre sombre');
  assert.equal(evBrandOf({ op: 'Fastned' })?.letterColor, '#000000');
  assert.equal(evBrandOf({ op: 'IONITY' })?.letterColor, '#ffffff');
});
