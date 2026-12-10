import { useI18n } from '../i18n';
import type { MapMode } from '../lib/mapMode';
import { Icon } from './Icon';

interface Props {
  mode: MapMode;
  onChange: (m: MapMode) => void;
  /** `chip`: map chip row (shadow, compact); `block`: full-width (sidebar, filters). */
  variant?: 'chip' | 'block';
}

/**
 * « ⛽ Carburants | ⚡ Bornes » segment. The map shows one family of pins at a
 * time; this is the single, always visible way to switch.
 */
export function ModeSwitch({ mode, onChange, variant = 'block' }: Props) {
  const { t } = useI18n();
  const chip = variant === 'chip';
  const item = (m: MapMode, icon: string, label: string) => {
    const active = mode === m;
    return (
      <button
        type="button"
        onClick={() => onChange(m)}
        aria-pressed={active}
        data-mode={m}
        className={[
          'flex items-center justify-center gap-1 rounded-full font-bold whitespace-nowrap transition-colors active:scale-95',
          chip ? 'px-2.5 py-1 text-label-caps tracking-wider' : 'flex-1 px-3 py-1.5 text-[13px]',
          active
            ? m === 'ev'
              ? 'bg-[#0f766e] text-white'
              : 'bg-primary text-on-primary'
            : 'text-on-surface-variant hover:text-on-surface',
        ].join(' ')}
      >
        <Icon name={icon} size={chip ? 13 : 16} filled={active} />
        {label}
      </button>
    );
  };
  return (
    <div
      role="group"
      aria-label={t('mode.label')}
      className={[
        'flex items-center gap-0.5 p-0.5 rounded-full bg-surface-container border border-outline-variant',
        chip ? 'shrink-0 shadow-[0_2px_8px_rgba(0,0,0,0.35)]' : 'w-full',
      ].join(' ')}
    >
      {item('fuel', 'local_gas_station', t('mode.fuel'))}
      {item('ev', 'bolt', t('mode.ev'))}
    </div>
  );
}
