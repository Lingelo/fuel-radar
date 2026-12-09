import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module without imports, loaded through Node's type stripping (Node ≥ 22.18 / 23.6).
import { evNetworkOf, evNetworksIn } from '../../src/lib/evNetworks.ts';

const label = (op) => evNetworkOf(op)?.label;
const key = (op) => evNetworkOf(op)?.key;

test('opérateurs : variantes réelles d\'un même réseau → une seule clé', () => {
  for (const [variants, expected] of [
    [['Tesla', 'TESLA SUPERCHARGER', 'Tesla Spain SLU'], 'Tesla'],
    [['IONITY GMBH', 'IONITY GmbH Sucursal en España'], 'Ionity'],
    [['TotalEnergies Charge Rapide', 'TotalEnergies Charging Services', 'TotalEnergies Charging Services España, SLU', 'TotalEnergies - Metpark'], 'TotalEnergies'],
    [['Lidl France', 'LIDL'], 'Lidl'],
    [['ALLEGO', 'Allego - Action Le Mans', 'Allego Spain S.L.U'], 'Allego'],
    [['ENGIE Vianeo'], 'Engie Vianeo'],
    [['IZIVIA MAX', 'IZIVIA FAST'], 'Izivia'],
    [['(ZUNDER) Grupo Easychargar SA', 'Zunder'], 'Zunder'],
    [['AVIA VOLT by EASYCHARGE', 'AVIA VOLT'], 'Avia Volt'],
    [['Easy Charge Services', 'Easy Charge'], 'Easy Charge'],
    [['eborn', 'Réseau eborn'], 'eborn'],
    [['SYSTEME U', 'Super U'], 'Système U'],
    [['FASTNED ESPAÑA, S.L.'], 'Fastned'],
    [['CEPSA COMERCIAL PETRÓLEO, S.A.U.'], 'Moeve'],
    [['Atlante Iberia S.L.', 'Atlante Iberia SL'], 'Atlante'],
  ]) {
    for (const v of variants) assert.equal(label(v), expected, v);
    assert.equal(new Set(variants.map(key)).size, 1, variants.join(' / '));
  }
});

test('opérateurs inconnus : forme juridique, pays et majuscules retirés, variantes fusionnées', () => {
  assert.equal(label('CHARGING TOGETHER SL'), 'Charging Together');
  assert.equal(label('Punto Recargas SL'), 'Punto Recargas');
  assert.equal(key('SOWATT SOLUTIONS'), key('Sowatt Solutions'));
  assert.equal(label('Plug Inn fast charge'), 'Plug Inn fast charge');
  assert.equal(label('Brand X (Operator Y)'), 'Brand X');
  assert.equal(key('Électricité Locale'), 'electricite-locale');
  assert.equal(evNetworkOf(''), null);
  assert.equal(evNetworkOf(undefined), null);
  // Not operators (real IRVE values): bare numbers, street addresses.
  assert.equal(evNetworkOf('1165'), null);
  assert.equal(evNetworkOf('3 rue de l\'Artisanat'), null);
  assert.equal(evNetworkOf('12 bis, Avenue de la Gare'), null);
  assert.equal(label('R3'), 'R3');
  assert.equal(label('Z-E-N'), 'Z-E-N');
  assert.equal(label('m2A'), 'm2A');
});

test('evNetworksIn : comptage par réseau, tri par nombre puis alphabétique', () => {
  const list = evNetworksIn(['Tesla', 'TESLA SUPERCHARGER', 'Lidl France', 'IONITY GMBH', 'LIDL', 'Tesla Spain SLU', undefined]);
  assert.deepEqual(list.map((n) => [n.label, n.count]), [['Tesla', 3], ['Lidl', 2], ['Ionity', 1]]);
});
