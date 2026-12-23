/**
 * Where a country's prices come from, as shown on the station detail screen
 * (SPEC A5). Read from meta.countries[c].feed, the upstream source of the
 * files actually published (written by the pipeline since 09/12/2026).
 *
 * Never a guessed authority: an unknown feed id is shown raw, and a source the
 * pipeline marks non-official is named by its host, with the mention. Pure, no
 * value imports: node --test loads this file.
 */

import type { CountryCode, MetaData } from '../types';
import type { MessageKey } from '../i18n/messages.ts';
import { format } from '../i18n/format.ts';

export type SourceNameKey = 'source.name.FR' | 'source.name.ES' | 'source.name.PT';

export interface PriceSource {
  /** Translated authority name, when the feed is a known official one (or by default). */
  nameKey: SourceNameKey | null;
  /** Raw name (a host or an unknown id), when nameKey is null. */
  name: string | null;
  /** Host actually used; null when meta.json does not say (metas before 09/12/2026). */
  host: string | null;
  official: boolean;
}

/** Known official feed hosts → the authority behind them (ids written by scripts/lib). */
const OFFICIAL_HOSTS: Record<string, SourceNameKey> = {
  'donnees.roulez-eco.fr': 'source.name.FR',
  'energia.serviciosmin.gob.es': 'source.name.ES',
  'sedeaplicaciones.minetur.gob.es': 'source.name.ES',
  'geoportalgasolineras.es': 'source.name.ES',
  'precoscombustiveis.dgeg.gov.pt': 'source.name.PT',
};

/** Third-party aggregators: never official, whatever a meta says. */
const UNOFFICIAL_HOSTS = new Set(['preciosgasolina.es']);

/** "energia.serviciosmin.gob.es (FiltroProvincia)" → "energia.serviciosmin.gob.es". */
function hostOf(id: string): string {
  return id.replace(/\s*\([^)]*\)\s*$/, '');
}

export function sourceOf(meta: MetaData | null | undefined, country: CountryCode): PriceSource {
  const feed = meta?.countries?.[country]?.feed;
  if (!feed || typeof feed.id !== 'string' || feed.id.trim() === '') {
    return { nameKey: `source.name.${country}`, name: null, host: null, official: true };
  }
  const id = feed.id.trim();
  const host = hostOf(id);
  const official = feed.official === true && !UNOFFICIAL_HOSTS.has(host);
  if (!official) return { nameKey: null, name: host, host, official: false };
  const nameKey = OFFICIAL_HOSTS[host] ?? null;
  // Unknown id: shown raw (suffix included), nothing inferred from it.
  return nameKey ? { nameKey, name: null, host, official: true } : { nameKey: null, name: id, host: id, official: true };
}

export function sourceName(source: PriceSource, messages: Record<MessageKey, string>): string {
  return source.nameKey ? messages[source.nameKey] : (source.name ?? '');
}

/** « Source : MITECO · energia.serviciosmin.gob.es », « Source : preciosgasolina.es (source non officielle) ». */
export function sourceText(source: PriceSource, messages: Record<MessageKey, string>): string {
  const name = sourceName(source, messages);
  let text = format(messages['source.label'], { name });
  if (source.host && source.host !== name) text += ` · ${source.host}`;
  if (!source.official) text += ` (${messages['source.unofficial']})`;
  return text;
}
