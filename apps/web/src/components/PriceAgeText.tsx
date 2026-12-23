import type { PriceAgeView } from '../lib/priceAge';
import { Icon } from './Icon';

interface Props {
  view: PriceAgeView;
  className?: string;
  iconSize?: number;
  /** Icon shown when there is no alert (e.g. 'schedule' in the popover chip). */
  icon?: string;
  /** Wraps instead of cutting the end, where the row can grow. */
  wrap?: boolean;
}

/**
 * The age of one price, as decided by priceAgeView (lib/priceAge.ts): label,
 * absolute date in the tooltip and, on alert, the warning icon, the error
 * color and the reason for screen readers. No i18n here: every string comes
 * translated in `view`, so the component renders without a provider (SSR test).
 */
export function PriceAgeText({ view, className = '', iconSize = 13, icon, wrap = false }: Props) {
  const iconName = view.warn ? 'warning' : icon;
  return (
    <span
      className={`inline-flex items-center gap-1 max-w-full ${view.warn ? 'text-error' : ''} ${className}`}
      title={view.title || undefined}
      data-warn={view.warn ?? undefined}
    >
      {iconName && (
        <span aria-hidden="true" className="shrink-0 inline-flex">
          <Icon name={iconName} size={iconSize} filled={view.warn !== null} />
        </span>
      )}
      <span className={wrap ? 'min-w-0' : 'min-w-0 truncate'}>{view.label}</span>
      {view.reason && <span className="sr-only"> — {view.reason}</span>}
    </span>
  );
}
