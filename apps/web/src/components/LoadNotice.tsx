import { Icon } from './Icon';

interface Props {
  /** `error`: something is missing. `stale`: everything is shown, partly from the last good copy. */
  kind: 'error' | 'stale';
  text: string;
  retryLabel: string;
  onRetry: () => void;
  /** Name of the map's status chip (data-map-status). */
  mapStatus?: string;
  className?: string;
}

/**
 * The two messages of a data file that could not be read (SPEC D4), always
 * with « Réessayer ». Texts come translated: no useI18n, so it renders
 * without a provider (render-load.test.mjs).
 */
export function LoadNotice({ kind, text, retryLabel, onRetry, mapStatus, className = '' }: Props) {
  const failed = kind === 'error';
  return (
    <div
      role={failed ? 'alert' : 'status'}
      data-map-status={mapStatus}
      className={[
        'pl-4 pr-1.5 py-1.5 rounded-full border shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-body-sm flex items-center gap-2',
        failed ? 'bg-error-container text-on-error-container border-error' : 'bg-surface-container text-on-surface border-outline-variant',
        className,
      ].join(' ')}
    >
      <Icon name={failed ? 'cloud_off' : 'history'} size={16} className="shrink-0" />
      <span className="flex-1">{text}</span>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 bg-surface-container text-on-surface border border-outline-variant px-3 py-1 rounded-full text-[12px] font-semibold active:scale-95 transition-transform"
      >
        {retryLabel}
      </button>
    </div>
  );
}
