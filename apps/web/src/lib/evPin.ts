// Charging pins as HTML strings, same silhouette as the fuel brand pin
// (MapScreen › makeBrandPin): 38 px disc on the point, badge below. No Leaflet
// or React here, so node --test loads this file directly; EvLayer wraps the
// strings in L.divIcon.
import type { EvStation } from '../types';
import { isAvailabilityRecent } from './evFreeNow.ts';

/** Disc colours: Tesla red vs the teal used by the charging UI. White icon ≥ 4.5:1 on both. */
export const EV_TESLA_COLOR = '#e31937';
export const EV_OTHER_COLOR = '#0f766e';

/** Availability pill: white text on green / grey, ≥ 4.5:1 (scripts/test/ev-pin.test.mjs). */
export const EV_PILL_COLORS = {
  free: { bg: '#15803d', fg: '#ffffff' },
  full: { bg: '#52525b', fg: '#ffffff' },
} as const;

/** Same box and anchor as the fuel pin: anchored at the disc centre. */
export const EV_PIN_SIZE: [number, number] = [64, 64];
export const EV_PIN_ANCHOR: [number, number] = [32, 19];
export const EV_CLUSTER_ANCHOR: [number, number] = [32, 22];

export function evNetworkColor(s: Pick<EvStation, 'tesla'>): string {
  return s.tesla ? EV_TESLA_COLOR : EV_OTHER_COLOR;
}

export type EvPinBadge = { kind: 'free'; n: number } | { kind: 'full' } | null;

/**
 * Pill shown on the pin, only for a recent published reading (< 3 h, same
 * rule as « libre maintenant »):
 * - `free`: at least one free point;
 * - `full`: none free and at least one occupied;
 * - none when every point is out of service or unknown (« complet » would be
 *   wrong; the card details the states), when the reading is old, or when
 *   availability is not published (Spain, Portugal, most of France).
 */
export function evPinBadge(s: Pick<EvStation, 'av'>, now: number): EvPinBadge {
  if (!s.av || !isAvailabilityRecent(s, now)) return null;
  if (s.av.f > 0) return { kind: 'free', n: s.av.f };
  if (s.av.o > 0) return { kind: 'full' };
  return null;
}

export interface EvPinLabels {
  /** « 3 libres » (plural handled by the caller's i18n). */
  free: (n: number) => string;
  /** « complet ». */
  full: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** « 250 kW »: maximum power, rounded; never below the 50 kW floor of the data. */
export function evKwLabel(kw: number): string {
  return `${Number.isFinite(kw) ? Math.round(kw) : 0} kW`;
}

function badgeText(b: NonNullable<EvPinBadge>, labels: EvPinLabels): string {
  return b.kind === 'free' ? labels.free(b.n) : labels.full;
}

/**
 * Accessible name of the marker (Leaflet `title`, read with role="button").
 * « Tesla » is spelled out when the name lacks it: on the pin the network is
 * only a colour (WCAG 1.4.1), and Superchargers are named after their town.
 */
export function evPinTitle(s: Pick<EvStation, 'kw' | 'av' | 'name' | 'op' | 'tesla'>, now: number, labels: EvPinLabels, fallbackName: string): string {
  const b = evPinBadge(s, now);
  const name = s.name || s.op || fallbackName;
  const network = s.tesla && !/tesla/i.test(name) ? 'Tesla' : null;
  return [network, name, evKwLabel(s.kw), b ? badgeText(b, labels) : null].filter(Boolean).join(' · ');
}

export function evPinHtml(
  s: Pick<EvStation, 'kw' | 'av' | 'tesla'>,
  opts: { selected: boolean; now: number; labels: EvPinLabels },
): string {
  const { selected, now, labels } = opts;
  const color = evNetworkColor(s);
  const border = selected ? 'var(--color-primary)' : '#ffffff';
  const shadow = selected
    ? '0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent), 0 4px 12px rgba(0,0,0,0.5)'
    : '0 4px 10px rgba(0,0,0,0.5)';
  const b = evPinBadge(s, now);
  const pill = b
    ? `<span class="ev-pin-pill" data-kind="${b.kind}" style="position:absolute;top:-7px;left:44px;background:${EV_PILL_COLORS[b.kind].bg};color:${EV_PILL_COLORS[b.kind].fg};border:1.5px solid #fff;border-radius:999px;padding:1px 5px;font-weight:700;font-size:10px;line-height:1.2;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;">${escapeHtml(badgeText(b, labels))}</span>`
    : '';
  return `
      <div class="${selected ? 'fuel-pin fuel-pin-selected ev-pin' : 'fuel-pin ev-pin'}" data-tesla="${s.tesla ? '1' : '0'}" style="position:relative;display:flex;flex-direction:column;align-items:center;">
        ${selected ? '<div class="fuel-pin-pulse"></div>' : ''}
        <div class="fuel-pin-body" style="position:relative;width:38px;height:38px;border-radius:50%;background:${color};border:2px solid ${border};box-shadow:${shadow};overflow:hidden;display:flex;align-items:center;justify-content:center;color:#fff;transition:transform 200ms cubic-bezier(0.34,1.56,0.64,1),box-shadow 200ms ease;">
          <span class="material-symbols-outlined" style="font-size:22px;font-variation-settings:'FILL' 1;">bolt</span>
        </div>
        ${pill}
        <div class="ev-pin-kw" style="margin-top:3px;background:var(--color-surface-container);border:1px solid var(--color-outline-variant);border-radius:8px;padding:2px 7px;font-weight:600;font-size:11px;line-height:1.2;color:var(--color-on-surface);white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;">${escapeHtml(evKwLabel(s.kw))}</div>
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
        <div style="margin-top:3px;background:var(--color-surface-container);border:1px solid var(--color-outline-variant);border-radius:8px;padding:2px 7px 2px 4px;font-weight:600;font-size:11px;line-height:1.2;color:var(--color-on-surface);white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:1px;"><span class="material-symbols-outlined" style="font-size:13px;color:#2dd4bf;font-variation-settings:'FILL' 1;">bolt</span>${escapeHtml(evKwLabel(maxKw))}</div>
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
