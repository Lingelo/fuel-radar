/**
 * Where a country's prices come from, as shown on the station detail screen
 * (SPEC A5). Read from meta.countries[c].feed, the upstream source of the
 * files actually published (written by the pipeline since 09/12/2026).
 *
 * Never a guessed authority: an unknown feed id is shown raw, and a source the
 * pipeline marks non-official is named by its host, with the mention. Pure:
 * node --test loads this file.
 */

import type { CountryCode, FuelType, MetaData, Station } from '../types';
import { FUEL_LABELS, FUEL_TYPES } from '../types/index.ts';
import type { MessageKey } from '../i18n/messages.ts';
import { format } from '../i18n/format.ts';
import { formatReading, isCountryLate, stationCountry } from './freshness.ts';
import { priceAge, priceAgeView, translator, type PriceWarn } from './priceAge.ts';
import { agoInBrackets, countryTimeZone, longDay, stationTimeZone } from './readingTime.ts';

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
  return labelled(source, messages, true);
}

/**
 * The popover's line (A6): the publisher and the « non officielle » mention,
 * without the host. No file date either: next to a price, it would pass for
 * the price's own.
 */
export function publisherText(source: PriceSource, messages: Record<MessageKey, string>): string {
  return labelled(source, messages, false);
}

function labelled(source: PriceSource, messages: Record<MessageKey, string>, withHost: boolean): string {
  const name = sourceName(source, messages);
  let text = format(messages['source.label'], { name });
  if (withHost && source.host && source.host !== name) text += ` · ${source.host}`;
  if (!source.official) text += ` (${messages['source.unofficial']})`;
  return text;
}

/** What PriceSourceLine shows (R5 bis: every string already translated). */
export interface SourceLineView {
  source: string;
  /**
   * « fichier national du 21/12/2026 13:00 (il y a 32 h) », or « récupéré le »
   * where the source does not date its file (meta's lastUpdate is then our own
   * download). Null without a readable country reading or clock.
   */
  reading: string | null;
  /** The country is not refreshed (isCountryLate): the detail screen's only country indicator (A4). */
  late: boolean;
  reason: string | null;
}

/**
 * The detail screen's source line: who publishes the prices, and when the
 * country was last read. `now` is useMeta's `at`; 0 or less → no age.
 * `timeZone`: by default the country's, never the machine's.
 */
export function sourceLineView(
  meta: MetaData | null | undefined,
  country: CountryCode,
  now: number,
  messages: Record<MessageKey, string>,
  localeTag: string,
  timeZone: string = countryTimeZone(country),
  deviceTimeZone?: string,
): SourceLineView {
  const iso = meta?.countries?.[country]?.lastUpdate ?? null;
  const ago = agoInBrackets(Date.parse(iso ?? ''), { now, tr: translator(messages), localeTag, timeZone, deviceTimeZone });
  const reading =
    ago === null
      ? null
      : format(messages[country === 'ES' ? 'source.reading' : 'source.fetched'], { date: formatReading(iso, localeTag, timeZone), ago });
  const late = now > 0 && isCountryLate(meta, country, now);
  return { source: sourceText(sourceOf(meta, country), messages), reading, late, reason: late ? messages['stale.country'] : null };
}

/** The date the header puts first (A4). */
export interface HeaderLead {
  text: string;
  warn: PriceWarn;
  reason: string | null;
}

export interface DetailHeaderView {
  /** The displayed price's own date; null when it has none (no fuel, unreadable). */
  lead: HeaderLead | null;
  /** Spain: why the lead is not the station's date. */
  note: string | null;
  /** Who publishes, and the national file's date: secondary, and named as such. */
  line: SourceLineView;
}

export interface DetailHeaderInput {
  station: Pick<Station, 'id' | 'lat' | 'lng' | 'fuels'>;
  selectedFuel: FuelType;
  meta: MetaData | null | undefined;
  /** The view's clock (useFreshnessClock). */
  now: number;
  /** The user's 72 h setting. */
  showStaleWarning: boolean;
}

/**
 * The header of the detail screen's prices: the price's date first, the
 * national file's second. A file fetched an hour ago says nothing about a
 * price the station has not touched for nine days.
 *
 * - The fuel is named: fuels of one station often have different dates.
 * - Spain publishes no date per station: its lead is the national reading, and
 *   the file's date is not said twice. It comes back when it adds something:
 *   a late country (the alert is about it), or a lead known only to the day.
 */
export function detailHeaderView(
  { station, selectedFuel, meta, now, showStaleWarning }: DetailHeaderInput,
  messages: Record<MessageKey, string>,
  localeTag: string,
  deviceTimeZone?: string,
): DetailHeaderView {
  const country = stationCountry(station.id);
  const timeZone = stationTimeZone(country, station.lat, station.lng);
  const line = sourceLineView(meta, country, now, messages, localeTag, timeZone, deviceTimeZone);

  const fuel = station.fuels[selectedFuel] ? selectedFuel : FUEL_TYPES.find((f) => station.fuels[f]);
  if (!fuel) return { lead: null, note: null, line };
  const age = priceAge(station.id, station.fuels[fuel], meta, now, timeZone);
  const readable = age.at !== null || (age.day !== null && longDay(age.day, localeTag) !== '');
  if (!readable) return { lead: null, note: null, line };

  // The country alert belongs to the source line below.
  const { sentence, warn, reason } = priceAgeView(age, { showStaleWarning, countryShownElsewhere: true }, messages, localeTag, undefined, deviceTimeZone);
  if (country !== 'ES') {
    const text = format(messages['source.tariffLead'], { fuel: FUEL_LABELS[fuel], when: sentence });
    return { lead: { text, warn, reason }, note: null, line };
  }
  const saidTwice = age.precision === 'instant' && !line.late;
  return {
    lead: { text: format(messages['source.snapshotLead'], { when: sentence }), warn, reason },
    note: messages['source.snapshotNote'],
    line: saidTwice ? { ...line, reading: null } : line,
  };
}
