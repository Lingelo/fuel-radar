import type { SourceLineView } from '../lib/source';
import { Icon } from './Icon';

/**
 * « Source : MITECO · energia.serviciosmin.gob.es — relevé du 21/12/2026 13:00
 * (il y a 32 h) » at the top of the detail screen's prices. When the country
 * is not refreshed it is the screen's only country indicator (it replaces
 * StaleReading there, SPEC A4). No i18n here: `view` comes translated
 * (sourceLineView), so it renders without a provider (SSR test).
 */
export function PriceSourceLine({ view, className = '' }: { view: SourceLineView; className?: string }) {
  return (
    <div className={`text-body-sm flex items-start gap-1 min-w-0 ${view.late ? 'text-error' : 'text-on-surface-variant'} ${className}`} data-late={view.late || undefined}>
      {view.late && (
        <span aria-hidden="true" className="shrink-0 inline-flex mt-0.5">
          <Icon name="warning" size={14} filled />
        </span>
      )}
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
  );
}
