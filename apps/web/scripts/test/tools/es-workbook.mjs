/**
 * Fabrique des tests espagnols : stations numérotées, classeur du ministère
 * (vrai fichier BIFF8 construit en mémoire) et publication correspondante.
 */

import * as XLSX from 'xlsx';
import { buildSpainGroups } from '../../lib/iberia.mjs';

const PROVINCES = [['ALBACETE', '02'], ['MADRID', '28'], ['SEVILLA', '41'], ['ZARAGOZA', '50']];

/**
 * Station officielle n° i. Grille de 0,05° (≥ 4 km entre voisines, bien plus
 * que les 500 m du repli par adresse), adresses toutes différentes, et deux
 * voisines n'ont jamais le même code postal.
 */
export function station(i, { price = '1,500', province = PROVINCES[i % PROVINCES.length] } = {}) {
  return {
    IDEESS: String(1000 + i),
    IDProvincia: province[1],
    Provincia: province[0],
    'C.P.': `${province[1]}${String(100 + (i % 800))}`,
    'Dirección': `CALLE NUMERO ${i}`,
    Localidad: `PUEBLO ${i}`,
    Latitud: (36.5 + Math.floor(i / 100) * 0.05).toFixed(6).replace('.', ','),
    'Longitud (WGS84)': (-6 + (i % 100) * 0.05).toFixed(6).replace('.', ','),
    'Rótulo': 'REPSOL',
    'Tipo Venta': 'P',
    Horario: 'L-D: 24H',
    'Precio Gasoleo A': price,
  };
}
/** Stations n° from … from + n - 1. */
export const stations = (n, { from = 0, ...extra } = {}) => Array.from({ length: n }, (_, k) => station(from + k, extra));

// En-têtes du vrai fichier → champ MINETUR (les carburants non remplis restent vides).
const HEADER = {
  Provincia: 'Provincia', Localidad: 'Localidad', 'Código postal': 'C.P.', 'Dirección': 'Dirección',
  Longitud: 'Longitud (WGS84)', Latitud: 'Latitud', 'Precio gasóleo A': 'Precio Gasoleo A',
  'Precio gasolina 95 E5': 'Precio Gasolina 95 E5', 'Precio gasolina 95 E10': 'Precio Gasolina 95 E10',
  'Precio gasolina 98 E5': 'Precio Gasolina 98 E5', 'Precio gasolina 95 E85': 'Precio Gasolina 95 E85',
  'Precio gases licuados del petróleo': 'Precio Gases licuados del petróleo',
  'Rótulo': 'Rótulo', 'Tipo venta': 'Tipo Venta', Horario: 'Horario',
};

// L'écriture BIFF8 domine le temps des tests, et beaucoup relisent le même classeur.
const written = new Map();

/** Le classeur du ministère : ces stations, SANS identifiant. */
export function workbook(list, fecha) {
  const key = JSON.stringify([fecha, list]);
  if (!written.has(key)) written.set(key, writeWorkbook(list, fecha));
  return written.get(key);
}

function writeWorkbook(list, fecha) {
  const rows = [
    ['Fecha:', fecha], ['Descripción:', 'x'], ['Siglas:', 'x'], Object.keys(HEADER),
    ...list.map((s) => Object.values(HEADER).map((field) => s[field] || null)), // null : pas de cellule (écriture plus rapide)
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Page 1');
  return XLSX.write(book, { bookType: 'biff8', type: 'buffer' });
}

/** Ce que le site publie quand l'API officielle rend ces stations. */
export const published = (list, fecha) => buildSpainGroups({ Fecha: fecha, ListaEESSPrecio: list }).groups;
