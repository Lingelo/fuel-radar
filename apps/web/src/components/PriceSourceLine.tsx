import type { HeaderLead, SourceLineView } from '../lib/source';
import { Icon } from './Icon';

interface Props {
  /** Who publishes the prices, and the national file's date. */
  view: SourceLineView;
  /** The price's own date, put first (detailHeaderView). */
  lead?: HeaderLead | null;
  note?: string | null;
  className?: string;
}

function WarningIcon() {
  return (
    <span aria-hidden="true" className="shrink-0 inline-flex mt-0.5">
      <Icon name="warning" size={14} filled />
    </span>
  );
}

/**
 * The top of the detail screen's prices: « Tarif Gazole mis à jour par la
 * station le 14 déc. · il y a 9 j », then, smaller, « Source : DGEG · host —
 * fichier national récupéré le 23/12/2026 12:40 (il y a 1 h) ». When the
 * country is not refreshed the source line is the screen's only country
 * indicator (it replaces StaleReading there, SPEC A4). No i18n here: every
 * string comes translated, so it renders without a provider (SSR test).
 */
export function PriceSourceLine({ view, lead, note, className = '' }: Props) {
  return (
    <div className={`space-y-1 ${className}`}>
      {lead && (
        <div
          className={`text-body-sm font-semibold flex items-start gap-1 min-w-0 ${lead.warn ? 'text-error' : 'text-on-surface'}`}
          data-header="lead"
          data-warn={lead.warn ?? undefined}
        >
          {lead.warn && <WarningIcon />}
          <p className="min-w-0 break-words">
            {lead.text}
            {lead.reason && <span className="sr-only"> — {lead.reason}</span>}
          </p>
        </div>
      )}
      {note && <p className="text-[12px] leading-4 text-on-surface-variant">{note}</p>}
      <div
        className={`${lead ? 'text-[12px] leading-4' : 'text-body-sm'} flex items-start gap-1 min-w-0 ${view.late ? 'text-error' : 'text-on-surface-variant'}`}
        data-header="source"
        data-late={view.late || undefined}
      >
        {view.late && <WarningIcon />}
        <p className="min-w-0 break-words">
          <span>{view.source}</span>
          {view.reading && (
            <>
              <span aria-hidden="true"> — </span>
              <span className="sr-only">, </span>
              <span>{view.reading}</span>
            </>
          )}
          {view.reason && <span className="sr-only"> — {view.reason}</span>}
        </p>
      </div>
    </div>
  );
}
