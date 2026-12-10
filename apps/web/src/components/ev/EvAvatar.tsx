import { evBrandOf } from '../../lib/evBrands';
import { EV_OTHER_COLOR } from '../../lib/evPin';
import type { EvStation } from '../../types';
import { LogoAvatar } from '../LogoAvatar';

interface Props {
  station: Pick<EvStation, 'op' | 'tesla'>;
  size: number;
  className?: string;
}

/** Charging network avatar: same logic as the pin (logo, monogram, or ⚡ for an unknown operator). */
export function EvAvatar({ station, size, className = '' }: Props) {
  const b = evBrandOf(station);
  return b ? (
    <LogoAvatar logoUrl={b.logoUrl} color={b.color} letter={b.letter} letterColor={b.letterColor} icon="bolt" size={size} className={className} />
  ) : (
    <LogoAvatar logoUrl={null} color={EV_OTHER_COLOR} letter="" icon="bolt" iconFilled size={size} className={className} />
  );
}
