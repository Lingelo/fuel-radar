import { useState } from 'react';
import { Icon } from './Icon';

interface Props {
  /** Runtime favicon; null → monogram / glyph only. */
  logoUrl: string | null;
  /** Monogram / glyph background. */
  color: string;
  /** Monogram letter; empty → `icon` glyph. */
  letter: string;
  letterColor?: string;
  /** Material Symbols name shown when there is no letter. */
  icon: string;
  iconFilled?: boolean;
  /** Diameter in px (pin 38 · list/popover 44 · detail 52). */
  size: number;
  className?: string;
}

/**
 * Circular logo avatar: white disc + runtime favicon. Falls back to a
 * monogram (brand colour, bold first letter) when the logo fails to load or
 * is unknown, and to a glyph when there is no letter either. Shared by the
 * fuel brands (BrandAvatar) and the charging networks (EvAvatar).
 */
export function LogoAvatar({ logoUrl, color, letter, letterColor = '#fff', icon, iconFilled = false, size, className = '' }: Props) {
  // Track the URL that failed rather than a boolean: a recycled row that
  // switches brands automatically retries the new logo, no effect needed.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showLogo = logoUrl !== null && failedUrl !== logoUrl;

  return (
    <div
      aria-hidden="true"
      className={`rounded-full overflow-hidden shrink-0 flex items-center justify-center border border-outline-variant ${className}`}
      style={{ width: size, height: size, background: showLogo ? '#fff' : color }}
    >
      {showLogo ? (
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          width={Math.round(size * 0.58)}
          height={Math.round(size * 0.58)}
          style={{ width: size * 0.58, height: size * 0.58, objectFit: 'contain' }}
          onError={() => setFailedUrl(logoUrl)}
        />
      ) : letter ? (
        <span className="font-bold select-none" style={{ fontSize: Math.round(size * 0.42), lineHeight: 1, color: letterColor }}>
          {letter}
        </span>
      ) : (
        <Icon name={icon} size={Math.round(size * 0.5)} filled={iconFilled} className="text-white" />
      )}
    </div>
  );
}
