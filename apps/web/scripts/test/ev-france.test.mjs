import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCsvParser, csvObjects, parseCsv, readCsvFile } from '../lib/csv.mjs';
import { compactStation, groupTiles, normalizeHours, normalizeKw, tidyText, tileKey, validateEvCountry } from '../lib/ev-model.mjs';
import { collectAvailability, createFranceBuilder, parseHorodatage, parseIrveTariff, pointState } from '../lib/ev-france.mjs';

const fixturePath = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const fixture = (name) => readFileSync(fixturePath(name), 'utf8');
// Fixtures were extracted from the files downloaded at 19:51 UTC on 09/12/2026.
const NOW = Date.parse('2026-12-09T19:55:00Z');

// ─── CSV ────────────────────────────────────────────────

test('CSV : guillemets, "" échappés, virgule et retour ligne dans un champ, CRLF, BOM', () => {
  const rows = parseCsv('﻿a,b,c\r\n1,"x, ""y""",3\r\n"multi\nligne",,\r\n\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1', 'x, "y"', '3'], ['multi\nligne', '', '']]);
});

test('CSV : un enregistrement coupé entre deux morceaux (flux) donne le même résultat', () => {
  const text = 'h1,h2\n"a ""b"" c",d\r\ne,"f\r\ng"\n';
  for (let cut = 1; cut < text.length; cut++) {
    const out = [];
    const p = createCsvParser((r) => out.push(r));
    p.push(text.slice(0, cut));
    p.push(text.slice(cut));
    p.end();
    assert.deepEqual(out, [['h1', 'h2'], ['a "b" c', 'd'], ['e', 'f\r\ng']], `coupure à ${cut}`);
  }
});

test('CSV : fichier tronqué dans un champ entre guillemets = erreur (pas de ligne fantôme)', () => {
  assert.throws(() => parseCsv('a,b\n"x,'), /truncated/);
});

test('CSV : lecture en flux d’un fichier réel (adresse sur deux lignes, guillemet interne)', async () => {
  const rows = [];
  const { header, rows: n } = await readCsvFile(fixturePath('fr-irve-statique.csv'), (r) => rows.push(r));
  assert.equal(header[0], 'nom_amenageur');
  assert.equal(n, 12);
  assert.equal(rows.find((r) => r.id_pdc_itinerance === 'FRALLEGO002004P1').adresse_station, 'Cc Monthieu, 140 rue de la montat\n42000 SAINT ETIENNE');
  assert.match(rows.find((r) => r.id_station_itinerance === 'FR5GSE11753472').adresse_station, /Lot "C, 92320/);
});

// ─── Modèle ─────────────────────────────────────────────

test('puissance : W → kW, lente, nulle et invraisemblable écartées', () => {
  assert.deepEqual(normalizeKw('250.0'), { kw: 250 });
  assert.deepEqual(normalizeKw('160000'), { kw: 160 });
  assert.deepEqual(normalizeKw('22'), { skip: 'slow' });
  assert.deepEqual(normalizeKw('0.0'), { skip: 'invalid' });
  assert.deepEqual(normalizeKw(''), { skip: 'invalid' });
  assert.deepEqual(normalizeKw('1242'), { skip: 'implausible' }, 'RAIDEN 1 242 kW déclarés par point');
  assert.deepEqual(normalizeKw('600'), { kw: 600 });
});

test('horaires : formes « toujours ouvert » réelles → 24/7, le reste tel quel', () => {
  for (const s of ['24/7', ' 24/7', 'Mo-Su 00:00-23:57', 'Mo-Su 00:00-00:00', 'Mo-Su 00:00-23:59', '24h/24']) assert.equal(normalizeHours(s), '24/7', s);
  assert.equal(normalizeHours('Mo 06:00-18:00,Tu 06:00-18:00'), 'Mo,Tu 06:00-18:00');
  assert.equal(normalizeHours(''), undefined);
});

test('tuiles : clé = planchers entiers, négatifs compris', () => {
  assert.equal(tileKey(48.85, 2.35), '48_2');
  assert.equal(tileKey(43.3, -1.98), '43_-2');
  const { tiles, bbox } = groupTiles([{ id: 'b', lat: 48.5, lng: 2.1 }, { id: 'a', lat: 48.9, lng: 2.9 }]);
  assert.deepEqual(tiles['48_2'].map((s) => s.id), ['a', 'b'], 'tri stable par id');
  assert.deepEqual(bbox['48_2'], [48.5, 48.9, 2.1, 2.9]);
});

test('garde-fous : plancher, ±40 %, doublons, coordonnées hors pays', () => {
  const st = (i, lat = 46, lng = 2) => ({ id: `FR:${i}`, lat, lng, kw: 150, n: 2 });
  const many = Array.from({ length: 6000 }, (_, i) => st(i));
  assert.equal(validateEvCountry('FR', many).ok, true);
  assert.equal(validateEvCountry('FR', many.slice(0, 5000)).ok, false, 'sous le plancher');
  assert.equal(validateEvCountry('FR', many, { previousStations: 11000 }).ok, false, '−45 %');
  assert.equal(validateEvCountry('FR', [...many, st(1)]).ok, false, 'doublon');
  assert.equal(validateEvCountry('FR', [...many, st('dom', -21.3, 55.5)]).ok, false, 'La Réunion');
});

// ─── Tarifs : liste blanche ─────────────────────────────

test('tarifs acceptés (formes réelles des 09 et 10/12/2026)', () => {
  assert.deepEqual(parseIrveTariff('0,39€ / kWh'), { e: 0.39 });
  assert.deepEqual(parseIrveTariff('59 cts/kWh'), { e: 0.59 });
  assert.deepEqual(parseIrveTariff('HPC 49cts/Kwh'), { e: 0.49 });
  assert.deepEqual(parseIrveTariff('0,54 € TTC / kWh'), { e: 0.54 });
  assert.deepEqual(parseIrveTariff('0.45€TTC/kWh'), { e: 0.45 });
  assert.deepEqual(parseIrveTariff('52 c€ / kWh'), { e: 0.52 });
  assert.deepEqual(parseIrveTariff('Charge rapide : 0,10€ / min'), { m: 0.1 });
  assert.deepEqual(parseIrveTariff('0,50 € / kWh pour les non-abonnés'), { e: 0.5 });
  assert.deepEqual(parseIrveTariff('0,58€ / kwh pour les non abonnés.'), { e: 0.58 });
  assert.deepEqual(parseIrveTariff('0,588 € TTC / kWh'), { e: 0.588 }, '3 décimales gardées');
});

test('tarifs v5 : « e »/« E » collé au montant, encodage cassé, composantes explicites', () => {
  assert.deepEqual(parseIrveTariff('0,399 e/ kwh'), { e: 0.399 }, 'Milence');
  assert.deepEqual(parseIrveTariff('1â‚¬/kWh'), { e: 1 }, '« € » UTF-8 lu en cp1252 (EKLEO)');
  assert.deepEqual(parseIrveTariff('0,39E/kWh et 1E de cout fixe par session de recharge.'), { e: 0.39, s: 1 }, 'QoWatt');
  assert.deepEqual(parseIrveTariff('0.40 e/kwh+0.06 e/min'), { e: 0.4, m: 0.06 }, 'MODULO');
  assert.deepEqual(parseIrveTariff('0,40€/kWh + 0,05€/min'), { e: 0.4, m: 0.05 });
  assert.deepEqual(parseIrveTariff('0,35 €/kWh + frais de session : 0,50 €'), { e: 0.35, s: 0.5 });
  assert.deepEqual(parseIrveTariff('0,35 € TTC/kWh + 1 € TTC par session'), { e: 0.35, s: 1 });
});

test('tarifs rejetés : HT, URL, sans devise, montant non qualifié, conditions, machine, JSON, plages', () => {
  const rejected = {
    '0,44 € HT / kWh': 'ht',
    '0,42 € HT / kWh + 0,08€ HT/ min à partir de 90min': 'ht',
    'https://apps.total-ev-charge.com/charge-points': 'url',
    'Payant': 'no-amount',
    'TRUE': 'no-amount',
    '-': 'no-amount',
    '0.39': 'unrecognised',
    '0,38 /kWh': 'unrecognised',
    '0,54  TTC / kWh': 'unrecognised', // devise perdue : pas déduite de « TTC »
    '0,50/kWh + 0,02/mn': 'unrecognised',
    '0.98/kW': 'unrecognised',
    'Bornes ultra rapides : 2€ + 0.72€ / kWh': 'unrecognised',
    '2€ + 0.72€ / kWh': 'unqualified-amount', // les 2 € ne disent pas ce qu'ils paient
    '1 € par session': 'unqualified-amount', // une session seule n'est pas un prix de recharge
    "par défaut : 0.4667€ par kwh de charge, par défaut : 6.6667€ par heure d'occupation hors charge": 'machine-grid',
    'par défaut : 0.3917€ par kwh de charge': 'machine-grid', // 0,47/1,2 : HT non dit
    "entre 08:00 et 19:00 : 0.5€ par kwh de charge, 25.0€ par heure d'occupation hors charge": 'machine-grid',
    '0.4916': 'vat-unclear', // DRIVECO, 0,59/1,2
    'Price per kWh (billed per 1 Wh): 0.5190 EUR': 'vat-unclear',
    '0,4667 €/kWh': 'vat-unclear',
    '{"fixedPrice":0,"energyPrice":0.51,"minimumBilling":0,"matrix":[],"hasDynamicTarif":false}': 'json',
    'Grille tarifaire en ligne': 'no-amount',
    'gratuit puis 0,30€/kWh': 'conditional',
    '0,49E/kWh puis 30 min de parking gratuit une fois la charge terminée. Aprè 30 min, 0,09E/min de parking supplémentaire. 1E de cout fixe par session de recharge.': 'conditional',
    '0,35€/kWh + 0,03€/min entre 6h et 18h, 15€ la session entre 18h et 6h': 'conditional',
    '0.60€/kWh+ 20 minutes après la recharge 3.60€/h': 'conditional',
    'à partir de 0,39 €/kWh': 'conditional',
    '0,39 €/kWh selon abonnement': 'conditional',
    '0,39 €/kWh, voir appli': 'conditional',
    'La recharge est gratuite pour les TRANSDEV Bassens - Flotte | 0,25 € TTC par kWh pour les Scan-Pay': 'conditional',
    '0,39 €/kWh + 0,49 €/kWh': 'duplicate-component',
    '0,39 à 0,59 €/kWh': 'unrecognised', // fourchette
    '0,39-0,59 €/kWh': 'unrecognised',
    '9 € / kWh': 'out-of-range',
    '0,45cts/KWH': 'out-of-range', // 0,0045 € : erreur d'unité, pas corrigée
    '0,39 €/kWh + 9 € par session': 'out-of-range',
    '': 'empty',
  };
  for (const [text, reason] of Object.entries(rejected)) assert.deepEqual(parseIrveTariff(text), { reject: reason }, text);
});

test('corpus réel : les 154 formulations du 10/12/2026 gardent leur verdict relu', () => {
  const { formulations } = JSON.parse(fixture('fr-irve-tarification-2026-12-10.json'));
  assert.equal(formulations.length, 154);
  for (const f of formulations) {
    const got = parseIrveTariff(f.text);
    assert.deepEqual(got, f.accept ?? { reject: f.reject }, f.text.slice(0, 120));
  }
  // Aucune formulation machine (« par défaut : », « entre HH:MM ») ni nombre nu n'est acceptée.
  for (const f of formulations.filter((x) => x.accept)) {
    assert.doesNotMatch(f.text, /^par défaut|^entre \d|^\d+(?:[.,]\d+)?$/, f.text);
  }
});

// ─── Dynamique ──────────────────────────────────────────

test('horodatage : offset, Z, microsecondes ; sans fuseau = heure de Paris (hiver et été)', () => {
  assert.equal(parseHorodatage('2026-12-09 19:11:01.232404+00:00'), Date.parse('2026-12-09T19:11:01.232Z'));
  assert.equal(parseHorodatage('2026-12-09T18:57:47Z'), Date.parse('2026-12-09T18:57:47Z'));
  assert.equal(parseHorodatage('2026-12-09 20:00:28'), Date.parse('2026-12-09T19:00:28Z'), 'UTC+1 en hiver');
  assert.equal(parseHorodatage('2026-07-13 13:23:44'), Date.parse('2026-07-13T11:23:44Z'), 'UTC+2 en été');
  assert.equal(parseHorodatage('09/12/2026 10:00'), null);
});

test('état d’un point : hors service prime, occupé / réservé, libre, inconnu', () => {
  assert.equal(pointState({ etat_pdc: 'hors_service', occupation_pdc: 'libre' }), 'x');
  assert.equal(pointState({ etat_pdc: 'en_service', occupation_pdc: 'occupe' }), 'o');
  assert.equal(pointState({ etat_pdc: 'en_service', occupation_pdc: 'reserve' }), 'o');
  assert.equal(pointState({ etat_pdc: 'en_service', occupation_pdc: 'libre' }), 'f');
  assert.equal(pointState({ etat_pdc: 'inconnu', occupation_pdc: 'inconnu' }), 'u');
});

test('dynamique : relevé le plus récent par point (heure de Paris comparée correctement)', () => {
  const { map, stats } = collectAvailability(csvObjects(fixture('fr-irve-dynamique.csv')), { now: NOW });
  // FRECHECAAFQ1: 17:01:41 UTC (avec offset) vs « 17:58:32 » Paris = 16:58:32 UTC → le premier gagne.
  assert.equal(map.get('FRECHECAAFQ1').t, Date.parse('2026-12-09T17:01:41.406Z'));
  assert.equal(stats.future, 0);
  const future = collectAvailability([{ id_pdc_itinerance: 'X', etat_pdc: 'en_service', occupation_pdc: 'libre', horodatage: '2026-12-09T21:00:00Z' }], { now: NOW });
  assert.equal(future.map.size, 0, 'relevé dans le futur écarté');
});

// ─── Statique → stations ────────────────────────────────

async function buildFixtureStations() {
  const b = createFranceBuilder();
  await readCsvFile(fixturePath('fr-irve-statique.csv'), b.add);
  const { map } = collectAvailability(csvObjects(fixture('fr-irve-dynamique.csv')), { now: NOW });
  return b.finish({ availability: map, now: NOW });
}

test('stations : regroupement des points, lents / nuls / DOM écartés et comptés', async () => {
  const { stations, stats } = await buildFixtureStations();
  assert.equal(stats.rows, 12);
  assert.equal(stats.slow, 2);
  assert.equal(stats.invalidPower, 1, 'puissance 0.0');
  assert.equal(stats.outOfBounds, 1, 'Le Tampon (La Réunion)');
  assert.deepEqual(stations.map((s) => s.id).sort(), ['FR:FRALLPCAS002', 'FR:FRECHPCAAFQ', 'FR:FRHPCENF007451', 'FR:FRLDLPLFR3000EVCP', 'FR:FRTSLP28609']);
  const lidl = stations.find((s) => s.id === 'FR:FRLDLPLFR3000EVCP');
  assert.equal(lidl.n, 2);
  assert.deepEqual(lidl.c, ['ccs', 'chademo'], 'prises réunies sur la station');
  assert.equal(lidl.h, '24/7');
  assert.equal(lidl.acc, 'free');
  assert.equal(stations.find((s) => s.id === 'FR:FRALLPCAS002').addr, 'Cc Monthieu, 140 rue de la montat 42000 SAINT ETIENNE');
});

test('Tesla : jamais de prix, disponibilité fraîche comptée', async () => {
  const { stations } = await buildFixtureStations();
  const tesla = stations.find((s) => s.id === 'FR:FRTSLP28609');
  assert.equal(tesla.tesla, true);
  assert.equal(tesla.kw, 250);
  assert.equal(tesla.price, undefined);
  assert.deepEqual(tesla.av, { f: 2, o: 0, x: 0, u: 0, t: '2026-12-09T18:51:26.177Z' }, 't = relevé le plus ancien retenu');
});

test('prix : fiable seulement si liste blanche + cohérent + daté de moins d’un an', async () => {
  const { stations, stats } = await buildFixtureStations();
  const get = (id) => stations.find((s) => s.id === id);
  assert.deepEqual(get('FR:FRLDLPLFR3000EVCP').price, { v: 0.39, u: 'kWh', d: '2025-12-11' });
  assert.equal(get('FR:FRALLPCAS002').price, undefined, '59 cts/kWh mais déclaré en 2023');
  assert.equal(get('FR:FRHPCENF007451').price, undefined, 'URL');
  assert.equal(get('FR:FRECHPCAAFQ').price, undefined, 'grille HT à plusieurs montants');
  assert.deepEqual({ priced: stats.price.priced, stale: stats.price.stale, rejected: stats.price.rejected, tesla: stats.price.tesla }, { priced: 1, stale: 1, rejected: 2, tesla: 1 });
});

test('prix : deux points d’une station avec des tarifs différents → rejet', () => {
  const b = createFranceBuilder();
  const row = (pdc, tarif) => ({ id_station_itinerance: 'FRXXXP1', id_pdc_itinerance: pdc, puissance_nominale: '150', consolidated_latitude: '45', consolidated_longitude: '4', tarification: tarif, date_maj: '2026-11-01', nom_operateur: 'X' });
  b.add(row('FRXXXE1', '0,49 €/kWh'));
  b.add(row('FRXXXE2', '0,59 €/kWh'));
  const { stations, stats } = b.finish({ now: NOW });
  assert.equal(stations[0].price, undefined);
  assert.equal(stats.price.inconsistent, 1);
});

test('station « Non concerné » : regroupée par enseigne + coordonnées, point en double ignoré', () => {
  const b = createFranceBuilder();
  const row = (pdc, lat) => ({ id_station_itinerance: 'Non concerné', id_pdc_itinerance: pdc, nom_enseigne: 'Acme', puissance_nominale: '50', consolidated_latitude: String(lat), consolidated_longitude: '4.1', date_maj: '2026-11-01' });
  b.add(row('FRACME1', 45.00001));
  b.add(row('FR*ACME*1', 45.00001));
  b.add(row('FRACME2', 45.00002));
  b.add(row('FRACME3', 45.2));
  const { stations, stats } = b.finish({ now: NOW });
  assert.equal(stats.duplicatePoints, 1, 'FR*ACME*1 = FRACME1');
  assert.deepEqual(stations.map((s) => [s.id, s.n]), [['FR:ACME@45.0000,4.1000', 2], ['FR:ACME@45.2000,4.1000', 1]]);
});

test('disponibilité : relevé de plus de 3 h ignoré → pas d’« av » (non publiée)', () => {
  const b = createFranceBuilder();
  b.add({ id_station_itinerance: 'FRS1', id_pdc_itinerance: 'FRP1', puissance_nominale: '100', consolidated_latitude: '45', consolidated_longitude: '4' });
  const availability = new Map([['FRP1', { s: 'f', t: NOW - 4 * 3600_000 }]]);
  assert.equal(b.finish({ availability, now: NOW }).stations[0].av, undefined);
});

test('tidyText : espaces avant virgule, virgules collées, bords ; décimales et ids intacts', () => {
  assert.equal(tidyText('120 , Rdpt de la Foux'), '120, Rdpt de la Foux');
  assert.equal(tidyText(' ,Rue A,Lyon  69000 '), 'Rue A, Lyon 69000');
  assert.equal(tidyText('RN 7 km 2,5'), 'RN 7 km 2,5');
  assert.equal(tidyText('Rue Georges Mélies , , Rivesaltes'), 'Rue Georges Mélies, Rivesaltes');
  assert.deepEqual(compactStation({ id: 'FR:A , B', addr: 'x , y', name: ' ', h: 'Mo,Tu 08:00-18:00' }), { id: 'FR:A , B', addr: 'x, y', h: 'Mo,Tu 08:00-18:00' });
});

test('normalizeHours : listes de jours IRVE désordonnées réécrites, le reste intact', () => {
  assert.equal(normalizeHours('Th,Sa,Su,Tu,Fr,We,Mo  08:00-18:00'), 'Mo-Su 08:00-18:00');
  assert.equal(normalizeHours('We,Th,Mo,Fr,Tu  08:00-19:00,Sa  09:00-18:00'), 'Mo-Fr 08:00-19:00; Sa 09:00-18:00');
  assert.equal(normalizeHours('Su,Mo,Sa 8:00-12:00'), 'Mo,Sa,Su 08:00-12:00');
  assert.equal(normalizeHours('Fr,Mo,Tu,We,Th,Sa,Su 00:00-23:59'), '24/7');
  // Already OSM-style or free text: unchanged.
  assert.equal(normalizeHours('Mo-Fr 08:00-20:00; Sa 09:00-12:00'), 'Mo-Fr 08:00-20:00; Sa 09:00-12:00');
  assert.equal(normalizeHours('Mo 00:00-23:59, Tu-Sa 08:30-17:30'), 'Mo 00:00-23:59, Tu-Sa 08:30-17:30');
  assert.equal(normalizeHours('Ouvert aux heures du magasin'), 'Ouvert aux heures du magasin');
});
