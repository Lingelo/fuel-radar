import { test } from 'node:test';
import assert from 'node:assert/strict';
// TS module without imports, loaded through Node's type stripping (Node ≥ 22.18 / 23.6).
import { evNetworkOf, evNetworkOfStation, evNetworksIn } from '../../src/lib/evNetworks.ts';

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
    // Spain / Portugal (spellings of the published data/ev files, 10/12/2026).
    [['IBERDROLA CLIENTES S.A.U', 'Iberdrola'], 'Iberdrola'],
    // Iberdrola × bp pulse joint venture: neither plain Iberdrola nor plain bp pulse.
    [['CHARGING TOGETHER SL', 'Iberdrola bp pulse (Charging Together)', 'Iberdrola | bp pulse'], 'Iberdrola | bp pulse'],
    [['ENDESA X WAY, S.L.', 'Endesa X Way'], 'Endesa X Way'],
    [['REPSOL SOLUCIONES ENERGÉTICAS SA', 'Repsol'], 'Repsol'],
    [['Wenea Services Spain, S.L.', 'WENEA EMOBILITY SERVICES S.L.', 'WENEA HIGHWAYS OESTE, SLU'], 'Wenea'],
    [['Moeve (Cepsa)', 'Cepsa', 'Moeve (Propel)'], 'Moeve'],
    [['Galp electric (Galp Power)', 'Galp Energía España, S.A.U.', 'Galp Power'], 'Galp'],
    [['edp Charge (EDP)', 'EDP CLIENTES SAU'], 'EDP'],
    [['Prio (Prio.E)', 'Prio Recharge Sl.'], 'Prio'],
    [['Powerdot', 'Powerdot (Prio.E)', 'Power Dot France'], 'Power Dot'],
    [['helexia (Helexia II)', 'Helexia II'], 'Helexia'],
    [['Mobiletric'], 'Mobiletric'],
    [['BARCELONA DE SERVEIS MUNICIPALS, SA'], 'BSM'],
    [['BONPREU, S.A.U.'], 'Bonpreu'],
    [['Continente Plug&Charge (Continente)'], 'Continente'],
    [['Moon'], 'Moon'],
  ]) {
    for (const v of variants) assert.equal(label(v), expected, v);
    assert.equal(new Set(variants.map(key)).size, 1, variants.join(' / '));
  }
});

test('opérateurs inconnus : forme juridique, pays et majuscules retirés, variantes fusionnées', () => {
  assert.equal(label('Punto Recargas SL'), 'Punto Recargas');
  // Word-anchored: a brand name inside another word is not that brand.
  assert.notEqual(label('Moonlight Energy'), 'Moon');
  assert.equal(label('Electric Moon SL'), 'Electric Moon');
  assert.notEqual(label('CHARG-ELECTRA SPAIN SL'), 'Electra');
  // A town in the operator field (real FR value): "Nissan-lez-Enserune" is not Nissan.
  assert.notEqual(label('Nissan-Lez-Enserune'), 'Nissan');
  assert.equal(label('Nissan'), 'Nissan');
  assert.notEqual(label('Moon-sur-Elle'), 'Moon');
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

// Stations réelles des tuiles FR publiées le 12/12/2026 (autour d'Antony sauf mention).
const net = (op, name) => evNetworkOfStation({ op, name })?.label;

test('réseau d\'une station : op connu, sinon réseau nommé dans le nom (IZIVIA FAST à Cachan)', () => {
  assert.equal(net('735', "IZIVIA FAST - McDonald's - CACHAN"), 'Izivia', 'op numérique');
  assert.equal(net("McDonald's - ORLY VILLE", "IZIVIA FAST - McDonald's - ORLY VILLE"), 'Izivia', 'op = hôte');
  assert.equal(net('Métropolis', 'Metropolis - Express - Antony - Général de Gaulle'), 'Métropolis');
  assert.equal(net('GPSO', 'SIGEIF - 30 Rue Troyon - Sèvres'), 'Sigeif');
  assert.equal(net('SIEML', 'OuestCharge - Quick Charger Evtronic - Avrille - D768'), 'Ouest Charge');
  assert.equal(net('IONITY GMBH', 'IONITY Village Catalan Est'), 'Ionity', 'op connu en premier');
  assert.equal(net('Klépierre', 'THIAIS BELLE EPINE'), 'Klépierre', 'rien de connu : op nettoyé');
  assert.equal(net(undefined, undefined), undefined);
  assert.equal(net('1165', ''), undefined);
});

test('enseignes hôtes dans le nom : ne deviennent pas le réseau (R3 chez Norauto, Bump chez Super U)', () => {
  assert.equal(net('R3 SPV NOR', 'Chenôve - NORAUTO'), 'R3 Spv Nor');
  assert.equal(net('Bump', 'Bump - Super U - Lodève'), 'Bump');
  assert.equal(net('Bump', 'Bump - Cardona - Istres - RES Driveco'), 'Bump', 'Bump est connu : son nom gagne');
  assert.equal(net('Enersoft Invest', 'GREENSPOT - Carrefour Market Étiolles'), 'Enersoft Invest');
  // … mais une enseigne dans le champ opérateur reste le réseau.
  assert.equal(net('LIDL', 'Lidl Antony'), 'Lidl');
});

test('Carrefour Energies et Carrefour Energies by Allego : un seul réseau (Carrefour)', () => {
  assert.equal(key('Carrefour Energies'), 'carrefour');
  assert.equal(key('Carrefour Energies by Allego - Pau Lescar'), 'carrefour');
  assert.equal(key('Allego - Burger King Villejuif'), 'allego');
});

test('nouveaux réseaux fréquents : variantes réelles', () => {
  assert.equal(label('Eni Station - ROUTE DE PEZENAS'), 'Eni');
  assert.equal(label('e-Vadea'), 'e-Vadea');
  assert.equal(label('E-Flux by Road'), 'E-Flux by Road');
  assert.equal(label('Road'), 'E-Flux by Road');
  assert.equal(label('Roadrunner Energie'), 'Roadrunner Energie', 'pas un préfixe');
  assert.equal(label('Ouest Charge'), 'Ouest Charge');
  assert.equal(label('Métropole Rouen Normandie'), 'Métropole Rouen Normandie', 'Métropole ≠ Métropolis');
});

test('evNetworksIn sur des stations : même résolution que l\'épingle', () => {
  const list = evNetworksIn([
    { op: '735', name: "IZIVIA FAST - McDonald's - CACHAN" },
    { op: 'IZIVIA', name: 'Station' },
    { op: 'Métropolis', name: 'Metropolis - Express - Antony' },
  ]);
  assert.deepEqual(list.map((n) => [n.label, n.count]), [['Izivia', 2], ['Métropolis', 1]]);
});
