import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ES_ID_OFFSET,
  PT_FUELS,
  PT_ID_OFFSET,
  buildPortugalGroups,
  buildSpainGroups,
  isSpanishMotorway,
  normalizeBrand,
  parsePrice,
} from '../lib/iberia.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const allStations = (groups) => Object.values(groups).flat();
const byId = (groups, id) => allStations(groups).find((s) => s.id === id);

// ─── Spain ──────────────────────────────────────────────

test('ES : numéro de parcelle « PARCELA A-1 » n’est pas une autoroute (flux réel)', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  const parcel = byId(groups, ES_ID_OFFSET + 12647);
  assert.equal(parcel.addr, 'POLIGONO INDUSTRIAL LEIZOTZ, PARCELA A-1, N');
  assert.equal(parcel.hw, undefined);
});

test('ES : vraies autoroutes détectées, routes régionales et « JUNTO A » exclues', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  assert.equal(byId(groups, ES_ID_OFFSET + 5312).hw, true, 'CARRETERA A-30 KM. 328,2');
  assert.equal(byId(groups, ES_ID_OFFSET + 11087).hw, true, 'AUTOVIA A-31 KM. 69');
  assert.equal(byId(groups, ES_ID_OFFSET + 3470).hw, undefined, 'CARRETERA A-214 (régionale)');
  assert.equal(byId(groups, ES_ID_OFFSET + 8010).hw, undefined, 'JUNTO AL HOSTAL ... (A-1 KM 60)');
  // Adresse réelle d'une station GNV seulement (donc non publiée) : testée directement.
  assert.equal(isSpanishMotorway('CALLE A-1 KM 342. POL. IND. SUBILLABIDE (SUVILLAVIDE BIDEA), 2'), false);
});

test('isSpanishMotorway : cas limites d’adresses', () => {
  assert.equal(isSpanishMotorway('PARC.A1 POLIGONO'), false);
  assert.equal(isSpanishMotorway('CRTA.A-68 km 231,170'), true);
  assert.equal(isSpanishMotorway('AUTOPISTA AP-7 KM 150'), true);
  assert.equal(isSpanishMotorway('CARRETERA A-8079 KM 3'), false);
  assert.equal(isSpanishMotorway(''), false);
  assert.equal(isSpanishMotorway(undefined), false);
});

test('ES : prix manquants ignorés, station sans carburant suivi exclue, vente restreinte exclue', () => {
  const { groups, stats } = buildSpainGroups(fixture('es-minetur.json'));
  const noDiesel = byId(groups, ES_ID_OFFSET + 13064);
  assert.ok(noDiesel, 'station sans Gasoleo A mais avec essence');
  assert.equal(noDiesel.fuels.Gazole, undefined);
  assert.equal(byId(groups, ES_ID_OFFSET + 14612), undefined, 'GNV seulement');
  assert.equal(byId(groups, ES_ID_OFFSET + 13427), undefined, 'GNV seulement');
  assert.equal(byId(groups, ES_ID_OFFSET + 990001), undefined, 'Tipo Venta R');
  assert.equal(byId(groups, ES_ID_OFFSET + 990002), undefined, 'latitude nulle');
  assert.equal(stats.restricted, 1);
  assert.equal(stats.badCoordinates, 1);
  assert.equal(stats.withoutPrice, 2);
});

test('ES : groupes par province, date du snapshot, marque normalisée, 24 h', () => {
  const { groups } = buildSpainGroups(fixture('es-minetur.json'));
  const s = byId(groups, ES_ID_OFFSET + 4375);
  assert.ok(groups['ES-02'].includes(s));
  assert.deepEqual(s.fuels.Gazole, { p: 1.649, d: '2026-11-30' });
  assert.equal(s.brand, undefined, '« Nº 10.935 » n’est pas une marque');
  assert.equal(byId(groups, ES_ID_OFFSET + 13933).h24, true);
  assert.ok(byId(groups, ES_ID_OFFSET + 7764), 'Canaries dans la fenêtre');
  assert.ok(groups['ES-35']);
});

test('ES : charge utile sans ListaEESSPrecio = erreur explicite', () => {
  assert.throws(() => buildSpainGroups({ ListaEESSPrecio: [] }), /ListaEESSPrecio/);
  assert.throws(() => buildSpainGroups(null), /ListaEESSPrecio/);
});

// ─── Portugal ───────────────────────────────────────────

function ptInput() {
  const f = fixture('pt-dgeg.json');
  return PT_FUELS.map(({ id, fuel }) => ({ fuel, payload: f[String(id)] }));
}

test('PT : « Auto-estrada » = autoroute, « Ligação à A8 » non', () => {
  const { groups } = buildPortugalGroups(ptInput());
  assert.equal(byId(groups, PT_ID_OFFSET + 78060).hw, true);
  assert.equal(byId(groups, PT_ID_OFFSET + 66054).hw, undefined);
});

test('PT : fusion des carburants par station, districts slugifiés, prix vide écarté', () => {
  const { groups, stats } = buildPortugalGroups(ptInput());
  const s = byId(groups, PT_ID_OFFSET + 78060);
  assert.ok(s.fuels.Gazole && s.fuels.SP95, 'Gazole (2101) et SP95 (3201) fusionnés');
  assert.equal(s.fuels.Gazole.p, 2.014);
  assert.ok(groups['PT-setubal'].includes(s));
  assert.ok(groups['PT-santarem']);
  assert.equal('district' in s, false);
  assert.equal(byId(groups, PT_ID_OFFSET + 990001), undefined);
  assert.equal(stats.rejectedPrices, 1);
});

test('PT : un carburant sans résultat = pays en échec (pas de JSON tronqué)', () => {
  const input = ptInput();
  input[1] = { fuel: 'SP95', payload: { status: false, mensagem: 'erro' } };
  assert.throws(() => buildPortugalGroups(input), /SP95/);
});

test('parsePrice et normalizeBrand', () => {
  assert.equal(parsePrice('1,659 €'), 1.659);
  assert.equal(parsePrice(''), undefined);
  assert.equal(parsePrice('0,000'), undefined);
  assert.equal(parsePrice('17,89'), undefined);
  assert.equal(normalizeBrand('REPSOL'), 'Repsol');
  assert.equal(normalizeBrand('Genérico'), undefined);
  assert.equal(normalizeBrand('ESTACION LOS PINOS'), 'Estacion Los Pinos');
});
