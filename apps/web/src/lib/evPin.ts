// Charging pins as HTML strings, same silhouette as the fuel brand pin
// (MapScreen › makeBrandPin): the shared 38 px logo disc on the point, badge
// below. No Leaflet or React here, so node --test loads this file directly;
// EvLayer wraps the strings in L.divIcon. Availability is NOT on the pin: it
// lives in the station card only (Angelo, PR #49).
import type { EvStation } from '../types';
import { evBrandOf } from './evBrands.ts';
import { escapeHtml, logoDiscHtml } from './pinDisc.ts';

export { escapeHtml };

/** Unknown network: ⚡ on the teal used by the charging UI (white glyph ≥ 4.5:1). */
export const EV_OTHER_COLOR = '#0f766e';

/** Same box and anchor as the fuel pin: anchored at the disc centre. */
export const EV_PIN_SIZE: [number, number] = [64, 64];
export const EV_PIN_ANCHOR: [number, number] = [32, 19];
export const EV_CLUSTER_ANCHOR: [number, number] = [32, 22];

/** « 250 kW »: maximum power, rounded. */
export function evKwLabel(kw: number): string {
  return `${Number.isFinite(kw) ? Math.round(kw) : 0} kW`;
}

/**
 * Accessible name of the marker (Leaflet `title`, read with role="button"):
 * network, name, power. The network is spelled out when the name lacks it
 * (a Supercharger is named after its town): a logo alone is not text.
 */
export function evPinTitle(s: Pick<EvStation, 'kw' | 'name' | 'op' | 'tesla'>, fallbackName: string): string {
  const name = s.name || s.op || fallbackName;
  const brand = evBrandOf(s);
  const network = brand && !name.toLowerCase().includes(brand.label.toLowerCase()) ? brand.label : null;
  return [network, name, evKwLabel(s.kw)].filter(Boolean).join(' · ');
}

/** Small ⚡ before the power: the badge says « charging » whatever the logo. */
const BOLT = `<span class="material-symbols-outlined" style="font-size:13px;color:#2dd4bf;font-variation-settings:'FILL' 1;">bolt</span>`;
const BADGE =
  'margin-top:3px;background:var(--color-surface-container);border:1px solid var(--color-outline-variant);border-radius:8px;padding:2px 7px 2px 4px;font-weight:600;font-size:11px;line-height:1.2;color:var(--color-on-surface);white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:1px;';

export function evPinHtml(s: Pick<EvStation, 'kw' | 'tesla' | 'op'> & { name?: string }, opts: { selected: boolean }): string {
  const { selected } = opts;
  const brand = evBrandOf(s);
  const disc = brand
    ? logoDiscHtml({ logoUrl: brand.logoUrl, color: brand.color, letter: brand.letter, letterColor: brand.letterColor, icon: 'bolt', selected })
    : logoDiscHtml({ logoUrl: null, color: EV_OTHER_COLOR, letter: '', icon: 'bolt', iconFilled: true, selected });
  return `
      <div class="${selected ? 'fuel-pin fuel-pin-selected ev-pin' : 'fuel-pin ev-pin'}" data-network="${escapeHtml(brand?.key ?? '')}" data-tesla="${s.tesla ? '1' : '0'}" style="position:relative;display:flex;flex-direction:column;align-items:center;">
        ${selected ? '<div class="fuel-pin-pulse"></div>' : ''}
        ${disc}
        <div class="ev-pin-kw" style="${BADGE}">${BOLT}${escapeHtml(evKwLabel(s.kw))}</div>
      </div>`;
}

/**
 * Cluster: same disc + badge as the fuel cluster. The disc carries the number
 * of charging stations, the badge the best power of the group (the fuel
 * cluster shows its cheapest price there).
 */
export function evClusterHtml(count: number, maxKw: number): string {
  return `
      <div class="ev-cluster" style="position:relative;display:flex;flex-direction:column;align-items:center;">
        <div style="width:40px;height:40px;border-radius:50%;background:var(--color-surface-container);border:2px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;">
          <span style="font-weight:700;font-size:14px;color:var(--color-on-surface);font-variant-numeric:tabular-nums;">${Math.max(0, Math.trunc(count))}</span>
        </div>
        <div style="${BADGE}">${BOLT}${escapeHtml(evKwLabel(maxKw))}</div>
      </div>`;
}

/**
 * Leaflet makes keyboard markers focusable (tabindex, role="button") but
 * Enter / Space do not click them: a focused pin fires `keypress` only.
 * Shared by the fuel and charging pins.
 */
export function isActivationKey(e: { key?: string } | undefined): boolean {
  return e?.key === 'Enter' || e?.key === ' ';
}

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) throw new Error(`couleur invalide : ${hex}`);
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
