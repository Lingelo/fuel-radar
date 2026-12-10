// The 38 px pin disc shared by fuel and charging pins: white logo layer over
// a monogram (or glyph) on the brand colour. No imports: node --test loads it.

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface LogoDisc {
  /** Runtime favicon, or null for monogram / glyph only. */
  logoUrl: string | null;
  /** Monogram / glyph background. */
  color: string;
  /** Monogram letter; empty → `icon` glyph. */
  letter: string;
  letterColor?: string;
  /** Material Symbols name shown when there is no letter. */
  icon: string;
  iconFilled?: boolean;
  selected: boolean;
}

/**
 * The white logo layer sits on top of the monogram; `onerror` removes it so
 * the monogram shows through when the favicon fails to load (offline, blocked).
 */
export function logoDiscHtml(d: LogoDisc): string {
  const border = d.selected ? 'var(--color-primary)' : '#ffffff';
  const shadow = d.selected
    ? '0 0 12px color-mix(in srgb, var(--color-primary) 45%, transparent), 0 4px 12px rgba(0,0,0,0.5)'
    : '0 4px 10px rgba(0,0,0,0.5)';
  const mono = d.letter
    ? `<span class="pin-mono" style="color:${d.letterColor ?? '#fff'}">${escapeHtml(d.letter)}</span>`
    : `<span class="material-symbols-outlined" style="font-size:${d.iconFilled ? 20 : 18}px;color:#fff;${d.iconFilled ? "font-variation-settings:'FILL' 1;" : ''}">${escapeHtml(d.icon)}</span>`;
  const logo = d.logoUrl
    ? `<div class="pin-logo" style="position:absolute;inset:0;background:#fff;display:flex;align-items:center;justify-content:center;"><img src="${escapeHtml(d.logoUrl)}" alt="" style="width:20px;height:20px;object-fit:contain;" onerror="this.parentElement.remove()"/></div>`
    : '';
  return `<div class="fuel-pin-body" style="position:relative;width:38px;height:38px;border-radius:50%;background:${d.color};border:2px solid ${border};box-shadow:${shadow};overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;transition:transform 200ms cubic-bezier(0.34,1.56,0.64,1),box-shadow 200ms ease;">${mono}${logo}</div>`;
}
