import { brandColor, brandLogoUrl, monogramLetter } from '../lib/brands';
import { LogoAvatar } from './LogoAvatar';

interface Props {
  brand?: string | null;
  /** Diameter in px (pin 38 · list/popover 44 · detail 52). */
  size: number;
  className?: string;
}

/**
 * Fuel brand avatar: runtime favicon, monogram on the brand colour, or a
 * fuel-pump glyph for unknown *and* unnamed stations.
 */
export function BrandAvatar({ brand, size, className = '' }: Props) {
  return (
    <LogoAvatar
      logoUrl={brandLogoUrl(brand)}
      color={brandColor(brand)}
      letter={monogramLetter(brand)}
      icon="local_gas_station"
      size={size}
      className={className}
    />
  );
}
