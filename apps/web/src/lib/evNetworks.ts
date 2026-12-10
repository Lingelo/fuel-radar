/**
 * Charging operator names → one network per brand, for the operator filter.
 * The sources spell the same network in many ways ("IONITY GMBH", "IONITY
 * GmbH Sucursal en España", "Power Dot France", "LIDL" / "Lidl France",
 * "Allego - Action Le Mans"…): known networks are matched first (order
 * matters: the most specific first), anything else is cleaned up generically
 * (legal form, country, case) so variants still collapse.
 *
 * No import on purpose: tested directly by `node --test` (type stripping).
 */

export interface EvNetworkRef {
  /** Stable key, persisted in the filters. */
  key: string;
  /** Display name. */
  label: string;
}

const KNOWN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\btesla\b/i, 'Tesla'],
  // Iberdrola × bp pulse joint venture ("CHARGING TOGETHER SL" in Spain): before both parents.
  [/\bcharging\s*together\b|\biberdrola\s*\|?\s*bp\s*pulse\b/i, 'Iberdrola | bp pulse'],
  [/\bionity\b/i, 'Ionity'],
  [/\bfastned\b/i, 'Fastned'],
  [/^(go[\s-]?)?electra\b/i, 'Electra'],
  [/total\s*energies|^total\b/i, 'TotalEnergies'],
  [/\ballego\b/i, 'Allego'],
  [/\bpower\s*dot\b/i, 'Power Dot'],
  [/\bzunder\b/i, 'Zunder'],
  [/\bavia\s*volt\b/i, 'Avia Volt'],
  [/\beasy\s*charge\b/i, 'Easy Charge'],
  [/\bizivia\b|\bsodetrel\b/i, 'Izivia'],
  [/\bvianeo\b|\bengie\b/i, 'Engie Vianeo'],
  [/\bfreshmile\b/i, 'Freshmile'],
  [/\bevzen\b/i, 'EVzen'],
  [/\bdriveco\b/i, 'Driveco'],
  [/\be-?totem\b/i, 'E-Totem'],
  [/\beborn\b/i, 'eborn'],
  [/\bbp\s*pulse\b/i, 'bp pulse'],
  [/\bmilence\b/i, 'Milence'],
  [/\bmobive\b/i, 'Mobive'],
  [/\br[ée]v[ée]o\b/i, 'Révéo'],
  [/\bsowatt\b/i, 'Sowatt'],
  [/\bsoregies\b/i, 'Soregies'],
  [/\bsdec\b/i, 'SDEC Énergie'],
  [/\beranovum\b/i, 'Eranovum'],
  [/\bqovoltis\b/i, 'Qovoltis'],
  [/\binstavolt\b/i, 'InstaVolt'],
  [/\batlante\b/i, 'Atlante'],
  [/\bstations?-e\b/i, 'Stations-e'],
  [/\blidl\b/i, 'Lidl'],
  [/\baldi\b/i, 'Aldi'],
  [/\bcarrefour\b/i, 'Carrefour'],
  [/\bauchan\b/i, 'Auchan'],
  [/\bleclerc\b/i, 'E.Leclerc'],
  [/\bmousquetaires\b|\bintermarch[ée]\b/i, 'Intermarché'],
  [/\bsyst[eè]me\s*u\b|\bsuper\s*u\b|\bmagasins?\s*u\b/i, 'Système U'],
  [/\bdecathlon\b/i, 'Decathlon'],
  [/\bnorauto\b/i, 'Norauto'],
  [/\bleroy\s*merlin\b/i, 'Leroy Merlin'],
  [/\brepsol\b|\bwaylet\b/i, 'Repsol'],
  [/\bendesa\b/i, 'Endesa X Way'],
  [/\biberdrola\b/i, 'Iberdrola'],
  [/\bwenea\b/i, 'Wenea'],
  [/\bplenoil\b/i, 'Plenoil'],
  [/\bacciona\b/i, 'Acciona'],
  [/\betecnic\b/i, 'Etecnic'],
  [/\bcepsa\b|\bmoeve\b/i, 'Moeve'],
  [/\bgalp\b/i, 'Galp'],
  [/\bedp\b/i, 'EDP'],
  [/\bprio\b/i, 'Prio'],
  [/\bnaturgy\b/i, 'Naturgy'],
  [/\bmobi\.?e\b/i, 'Mobi.E'],
  [/\bhelexia\b/i, 'Helexia'],
  [/\bmobiletric\b/i, 'Mobiletric'],
  [/\bbarcelona de serveis municipals\b|^bsm\b/i, 'BSM'],
  [/\bbonpreu\b/i, 'Bonpreu'],
  [/\bcontinente\b/i, 'Continente'],
  // Also French towns ("Nissan-lez-Enserune", "Moon-sur-Elle"): the hyphen is not a word end here.
  [/^moon(?![\w-])/i, 'Moon'],
  [/^nissan(?![\w-])/i, 'Nissan'],
];

// Trailing legal forms and countries ("…, S.L.U.", "GmbH", "France", "Sucursal en España").
const LEGAL = /[\s,.-]+(s\.?\s?a\.?\s?u\.?|s\.?\s?l\.?\s?u\.?|s\.?\s?a\.?|s\.?\s?l\.?|sas|sasu|sarl|sa|sl|slu|sau|gmbh|ltd|limited|lda|unipessoal|bv|nv|ag|spa|srl|inc|sucursal en espa[ñn]a|france|espa[ñn]a|spain|iberia|portugal)\.?$/i;

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function titleIfShouting(s: string): string {
  const letters = s.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letters.length < 4 || letters !== letters.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s\-/'(])([a-zà-ÿ])/g, (_m, p: string, c: string) => p + c.toUpperCase());
}

// Not an operator: a street address typed in the brand field ("3 rue de l'Artisanat").
const ADDRESS = /^\d+\s*(bis|ter)?[\s,]+(rue|avenue|av\.?|bd|boulevard|route|rte|chemin|ch\.?|place|pl\.?|all[ée]e|impasse|imp\.?|zone|za|zi|zac|quai|cours|lieu[\s-]dit|lotissement|parc|centre|calle|avenida|rua)\b/i;

/**
 * Normalized network of an operator name; null when the name carries no
 * operator (empty, a bare number — ~450 French stations have "1165"-style
 * values — or a street address).
 */
export function evNetworkOf(op: string | undefined | null): EvNetworkRef | null {
  const raw = (op ?? '').replace(/\s+/g, ' ').trim();
  if (!raw || !/\p{L}/u.test(raw) || ADDRESS.test(raw)) return null;
  for (const [re, label] of KNOWN) {
    if (re.test(raw)) return { key: keyOf(label), label };
  }
  // "Brand (Operator)" from OSM, "Brand - Site" from IRVE: the brand comes first.
  let name = raw.replace(/\s*\(.*\)\s*$/, '').replace(/\s+-\s+.*$/, '').replace(/^\(([^)]+)\)\s*/, '$1 ');
  for (let i = 0; i < 3; i++) {
    const next = name.replace(LEGAL, '').trim();
    if (next === name || next.length < 2) break;
    name = next;
  }
  const label = titleIfShouting(name);
  const key = keyOf(label);
  return key ? { key, label } : null;
}

function keyOf(label: string): string {
  return stripAccents(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Display name of a persisted key whose stations are not loaded (selected elsewhere). */
export function evNetworkLabelOfKey(key: string): string {
  const words = key.replace(/-/g, ' ').trim();
  const known = evNetworkOf(words);
  if (known && known.key === key) return known.label;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Networks present in a list of stations, most stations first (ties: alphabetical). */
export function evNetworksIn(ops: ReadonlyArray<string | undefined>): (EvNetworkRef & { count: number })[] {
  const byKey = new Map<string, EvNetworkRef & { count: number }>();
  for (const op of ops) {
    const n = evNetworkOf(op);
    if (!n) continue;
    const hit = byKey.get(n.key);
    if (hit) hit.count++;
    else byKey.set(n.key, { ...n, count: 1 });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
