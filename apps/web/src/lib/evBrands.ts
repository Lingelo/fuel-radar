// Charging network identity: official domain (runtime favicon, like the fuel
// brands) and brand colour for the monogram fallback. Runtime imports carry
// their .ts extension so node --test loads this file directly.
import type { EvStation } from '../types';
import { faviconUrl } from './brands.ts';
import { evNetworkOfStation } from './evNetworks.ts';

interface EvBrandDef {
  /**
   * Official domain, checked on 10/12/2026: the home page names the network
   * and the favicon service returns a real icon, legible at pin size (20 px,
   * rendered and looked at — a 16 px icon can pass: Iberdrola). A favicon
   * alone proves nothing: a domain for sale serves the reseller's icon.
   * Absent when no domain passed (monogram only):
   * - Avia Volt (aviavolt.com: 16 px blank icon), SDEC Énergie (no site),
   * - Sowatt (sowatt.com is for sale, sowatt.fr has no icon),
   * - bp pulse (bppulse.com: no icon; bppulse.de serves a parking page),
   * - Eranovum (eranovum.es is for sale: 128 px icon of the reseller),
   * - Plenoil (now plenergy.es: no icon), Intermarché (16 px word mark, illegible),
   * - Mobiletric (mobiletric.com: a faint thin line at pin size).
   * vianeo.com is NOT Engie Vianeo (engie-vianeo.com is); moon.pt is a fruit
   * shop (Moon is moon-power.com). iberdrola.es hides its page behind a bot
   * check (2 kB): same icon as iberdrola.pt, which names the brand.
   * Without any official domain found: Punto Recargas, Remo, e-flow, GIC.
   */
  domain?: string;
  /** Monogram background (approximate brand colour). */
  color: string;
}

/** Network key (lib/evNetworks.ts) → identity. Networks absent here get the ⚡ glyph. */
export const EV_BRANDS: Readonly<Record<string, EvBrandDef>> = {
  tesla: { domain: 'tesla.com', color: '#E31937' },
  ionity: { domain: 'ionity.eu', color: '#2C1B5E' },
  fastned: { domain: 'fastnedcharging.com', color: '#FFD200' },
  electra: { domain: 'go-electra.com', color: '#0B2B4C' },
  totalenergies: { domain: 'totalenergies.fr', color: '#E3001B' },
  allego: { domain: 'allego.eu', color: '#E6007E' },
  'power-dot': { domain: 'powerdot.eu', color: '#00A3E0' },
  zunder: { domain: 'zunder.com', color: '#00B2A9' },
  'avia-volt': { color: '#E2001A' },
  'easy-charge': { domain: 'easycharge-services.com', color: '#00A0DF' },
  izivia: { domain: 'izivia.com', color: '#00A651' },
  'engie-vianeo': { domain: 'engie-vianeo.com', color: '#00AAFF' },
  freshmile: { domain: 'freshmile.com', color: '#2BB673' },
  evzen: { domain: 'evzen.fr', color: '#0057B8' },
  driveco: { domain: 'driveco.com', color: '#1E9E4A' },
  'e-totem': { domain: 'e-totem.eu', color: '#0091D2' },
  eborn: { domain: 'eborn.fr', color: '#00A19A' },
  'bp-pulse': { color: '#009900' },
  milence: { domain: 'milence.com', color: '#002B49' },
  mobive: { domain: 'mobive.fr', color: '#6CBE45' },
  reveo: { domain: 'reveocharge.com', color: '#E4003A' },
  sowatt: { color: '#F39200' },
  soregies: { domain: 'soregies.fr', color: '#E30613' },
  'sdec-energie': { color: '#00843D' },
  eranovum: { color: '#00A859' },
  qovoltis: { domain: 'qovoltis.com', color: '#00B5AD' },
  instavolt: { domain: 'instavolt.co.uk', color: '#003B5C' },
  atlante: { domain: 'atlante.energy', color: '#00A3AD' },
  'stations-e': { domain: 'stations-e.com', color: '#00A0E3' },
  lidl: { domain: 'lidl.fr', color: '#0050AA' },
  aldi: { domain: 'aldi.fr', color: '#00005F' },
  carrefour: { domain: 'carrefour.fr', color: '#004E9E' },
  auchan: { domain: 'auchan.fr', color: '#E2001A' },
  'e-leclerc': { domain: 'e-leclerc.com', color: '#0066B3' },
  intermarche: { color: '#E2001A' },
  'systeme-u': { domain: 'magasins-u.com', color: '#E2001A' },
  decathlon: { domain: 'decathlon.fr', color: '#0082C3' },
  norauto: { domain: 'norauto.fr', color: '#005CA9' },
  'leroy-merlin': { domain: 'leroymerlin.fr', color: '#78BE20' },
  repsol: { domain: 'repsol.com', color: '#F29100' },
  'endesa-x-way': { domain: 'endesax.com', color: '#0555FA' },
  iberdrola: { domain: 'iberdrola.es', color: '#00A443' },
  'iberdrola-bp-pulse': { domain: 'iberdrola-bppulse.es', color: '#00A443' },
  wenea: { domain: 'wenea.com', color: '#00C1B5' },
  plenoil: { color: '#E2001A' },
  acciona: { domain: 'acciona.com', color: '#FF0000' },
  etecnic: { domain: 'etecnic.es', color: '#00A6A6' },
  moeve: { domain: 'moeve.com', color: '#00A19A' },
  galp: { domain: 'galp.com', color: '#EF7D00' },
  edp: { domain: 'edp.pt', color: '#E2001A' },
  prio: { domain: 'prio.pt', color: '#8BC63F' },
  naturgy: { domain: 'naturgy.es', color: '#004571' },
  'mobi-e': { domain: 'mobie.pt', color: '#00953B' },
  helexia: { domain: 'helexia.pt', color: '#00857C' },
  mobiletric: { color: '#7AB929' },
  bsm: { domain: 'bsmsa.cat', color: '#E30613' },
  bonpreu: { domain: 'bonpreuesclat.cat', color: '#E2001A' },
  continente: { domain: 'continente.pt', color: '#E30613' },
  moon: { domain: 'moon-power.com', color: '#0B1F33' },
  nissan: { domain: 'nissan.pt', color: '#C3002F' },
  bump: { domain: 'bump-charge.com', color: '#1D1D1B' },
  // Added 13/12/2026, most frequent FR networks without a logo; home page
  // fetched and favicon (128 px) looked at, same protocol as above:
  // ouestcharge.fr (« Ouest Charge - Accueil »), e-vadea.fr (« e-Vadea,
  // Recharge Ultra Rapide »), e-flux.io (« E-Flux | Your EV charging… »,
  // same icon as road.io), sigeif.fr (the syndicate's site), enilive.fr
  // (« Enilive FR », Eni's mobility brand). metropolis-recharge.fr is linked
  // from the Métropole du Grand Paris press release « Métropolis Athis-Mons »
  // of 17/07/2025 (metropolegrandparis.fr, PDF opened 13/12/2026); its home
  // page refused the connection from here, its favicon (plug in a ring) is
  // legible but names nothing. Not added (no domain proven):
  // Tohmo, Le Plein Tarnais (leplein.fr does not mention the Tarn), Citeos
  // (bot wall), Plug Inn fast charge, Geeve, Iléwat, R3.
  metropolis: { domain: 'metropolis-recharge.fr', color: '#2B5CF0' },
  'ouest-charge': { domain: 'ouestcharge.fr', color: '#4BA8B5' },
  'e-vadea': { domain: 'e-vadea.fr', color: '#2E9E48' },
  'e-flux-by-road': { domain: 'e-flux.io', color: '#5B12D8' },
  sigeif: { domain: 'sigeif.fr', color: '#4A7FC1' },
  eni: { domain: 'enilive.fr', color: '#FFD100' },
};

export interface EvBrand {
  key: string;
  label: string;
  /** Runtime favicon; null → monogram only. */
  logoUrl: string | null;
  color: string;
  letter: string;
  /** White or black, whichever reads better on `color` (≥ 4.5:1, tested). */
  letterColor: string;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Text colour for a monogram: white or black, whichever contrasts more (mid-tones pass only in black). */
export function monogramTextColor(bg: string): string {
  const l = luminance(bg);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#ffffff' : '#000000';
}

/**
 * Identity of a charging station's network. Tesla stations are Tesla whatever
 * the operator field says. Unknown operators → null: the pin shows ⚡ rather
 * than a letter that would look like a brand.
 */
export function evBrandOf(s: Pick<EvStation, 'op' | 'tesla'> & { name?: string }): EvBrand | null {
  const net = s.tesla ? { key: 'tesla', label: 'Tesla' } : evNetworkOfStation(s);
  const def = net ? EV_BRANDS[net.key] : undefined;
  if (!net || !def) return null;
  return {
    key: net.key,
    label: net.label,
    logoUrl: def.domain ? faviconUrl(def.domain) : null,
    color: def.color,
    letter: net.label.charAt(0).toUpperCase(),
    letterColor: monogramTextColor(def.color),
  };
}
