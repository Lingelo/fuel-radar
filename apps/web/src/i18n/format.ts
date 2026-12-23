/**
 * Message interpolation, shared by the React provider (i18n/index.tsx) and the
 * pure modules that build labels outside React (lib/priceAge.ts), so there is
 * one implementation of the syntax described in messages.ts. No imports:
 * node --test loads this file.
 */

export type Params = Record<string, string | number>;

export function format(template: string, params?: Params): string {
  // "singular|plural" forms, picked by the `n` parameter.
  let text = template;
  if (template.includes('|')) {
    const [singular, plural] = template.split('|');
    const n = typeof params?.n === 'number' ? params.n : 1;
    text = n > 1 ? plural : singular;
  }
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, name) =>
    name in params ? String(params[name]) : m,
  );
}
