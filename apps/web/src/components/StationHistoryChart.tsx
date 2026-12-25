import type { HistoryChartView } from '../lib/stationHistory';
import { LoadNotice } from './LoadNotice';

/*
 * Price history of a station (SPEC A5): one dot per real reading, placed at
 * its date on an axis that runs from J−30 to today — the empty space on the
 * right is the age of the last reading, nothing is drawn there. Texts and
 * dates arrive formatted in `view` (lib/stationHistory.ts): no useI18n, so the
 * component renders server-side without a provider (render-history.test.mjs).
 */

const W = 320;
const H = 120;
const LEFT = 14;
const RIGHT = W - 14;
const TOP = 26;
const BOTTOM = 100;

const cx = (x: number) => LEFT + x * (RIGHT - LEFT);
const cy = (y: number) => BOTTOM - y * (BOTTOM - TOP);
/** Keeps a price label inside the frame near the edges. */
const anchorOf = (x: number) => (x < 0.15 ? 'start' : x > 0.85 ? 'end' : 'middle');

interface Props {
  view: HistoryChartView;
  /** « Réessayer », shown when the history could not be read. */
  retryLabel?: string;
  onRetry?: () => void;
  busy?: boolean;
}

export function StationHistoryChart({ view, retryLabel, onRetry, busy }: Props) {
  if (view.kind === 'empty' && view.reason === 'unavailable' && retryLabel && onRetry) {
    return <LoadNotice kind="error" text={view.message} retryLabel={retryLabel} onRetry={onRetry} busy={busy} />;
  }
  if (view.kind === 'empty') {
    return (
      <div className="h-32 flex items-center justify-center text-center text-body-sm text-on-surface-variant px-2">
        {view.message}
      </div>
    );
  }
  const { points } = view;
  const first = points[0];
  const last = points[points.length - 1];
  const labels = points.length === 1 ? [last] : [first, last];
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" aria-hidden="true">
        {/* Time axis, J−30 → today. */}
        <line x1={LEFT} y1={H - 10} x2={RIGHT} y2={H - 10} className="stroke-outline-variant" strokeWidth={1} />
        {points.length > 1 && (
          <polyline
            points={points.map((p) => `${cx(p.x)},${cy(p.y)}`).join(' ')}
            fill="none"
            className="stroke-secondary"
            strokeOpacity={0.5}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        )}
        {points.map((p) => (
          <circle
            key={p.day}
            cx={cx(p.x)}
            cy={cy(p.y)}
            r={p === last ? 4.5 : 3}
            className={p === last ? 'fill-secondary' : 'fill-surface-variant stroke-secondary'}
            strokeWidth={p === last ? 0 : 1.5}
          >
            <title>{p.title}</title>
          </circle>
        ))}
        {labels.map((p) => (
          <text
            key={`label-${p.day}`}
            x={cx(p.x)}
            y={cy(p.y) - 9}
            textAnchor={anchorOf(p.x)}
            fontSize={11}
            fontWeight={700}
            className="fill-on-surface"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {p.price}
          </text>
        ))}
      </svg>
      <div className="flex justify-between mt-1 text-label-caps font-bold tracking-wider text-on-surface-variant">
        <span>{view.axisStart}</span>
        <span>{view.axisEnd}</span>
      </div>
      {view.note && <p className="mt-2 text-body-sm text-on-surface-variant">{view.note}</p>}
      <p className="sr-only">{view.summary}</p>
    </figure>
  );
}
