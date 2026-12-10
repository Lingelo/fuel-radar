import type { EvStation, EvTariff, EvTariffTier } from '../types';

/** Price with as many decimals as published (2 to 4), never rounded away. */
export function formatEvPrice(v: number, localeTag: string): string {
  return new Intl.NumberFormat(localeTag, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v);
}

const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * The station's published tariff in one shape: `tar` (tiers / components,
 * SPEC.md B17) or the simple `price` (simple prices and tiles published
 * before v5). Anything malformed gives null: the card then says "not
 * published", never a partial or made-up amount.
 */
export function evTariffOf(s: Pick<EvStation, 'price' | 'tar'>): EvTariff | null {
  if (s.tar) {
    const { t, d, x } = s.tar;
    if (!Array.isArray(t) || t.length === 0 || typeof d !== 'string') return null;
    if (x !== undefined && !(Array.isArray(x) && x.length > 0 && x.every(isAmount))) return null;
    const valid = t.every(
      (tier) =>
        (isAmount(tier.e) || isAmount(tier.m)) &&
        [tier.e, tier.m, tier.s].every((v) => v === undefined || isAmount(v)) &&
        ((t.length === 1 && x === undefined) || (Array.isArray(tier.kw) && tier.kw.length > 0)),
    );
    return valid ? s.tar : null;
  }
  if (s.price && isAmount(s.price.v) && (s.price.u === 'kWh' || s.price.u === 'min') && typeof s.price.d === 'string') {
    return { d: s.price.d, t: [s.price.u === 'kWh' ? { e: s.price.v } : { m: s.price.v }] };
  }
  return null;
}

export interface TariffLabels {
  /** "{v} € per session" with `{v}` already formatted. */
  session: (v: string) => string;
  /** "{kw} kW" with `{kw}` already formatted ("150 / 250"). */
  tier: (kw: string) => string;
  /** Text for powers whose points declare no price. */
  notPublished: string;
}

/**
 * One display line per tier: `{ label?: "150 kW", amounts: "0,49 €/kWh + 1,00 € par session" }`,
 * then one line per undeclared power (`x`): `{ label: "50 kW", amounts: notPublished, missing: true }`.
 */
export function tariffLines(tariff: EvTariff, localeTag: string, labels: TariffLabels): { label?: string; amounts: string; missing?: boolean }[] {
  const kwFmt = new Intl.NumberFormat(localeTag, { maximumFractionDigits: 1 });
  const kwLabel = (kw: number[]) => labels.tier(kw.map((k) => kwFmt.format(k)).join(' / '));
  const lines: { label?: string; amounts: string; missing?: boolean }[] = tariff.t.map((tier: EvTariffTier) => {
    const parts: string[] = [];
    if (tier.e !== undefined) parts.push(`${formatEvPrice(tier.e, localeTag)} €/kWh`);
    if (tier.m !== undefined) parts.push(`${formatEvPrice(tier.m, localeTag)} €/min`);
    if (tier.s !== undefined) parts.push(labels.session(formatEvPrice(tier.s, localeTag)));
    return { label: tier.kw?.length ? kwLabel(tier.kw) : undefined, amounts: parts.join(' + ') };
  });
  if (tariff.x?.length) lines.push({ label: kwLabel(tariff.x), amounts: labels.notPublished, missing: true });
  return lines;
}
