import type { TokenSymbol } from '@voxsol/intents/tokens';
import { useId } from 'react';
import { TOKEN_GROUND, TOKEN_PATHS } from './token-paths';

interface TokenLogoProps {
  readonly symbol: TokenSymbol;
  /** Its size; 40 px when left out. */
  readonly className?: string;
}

/**
 * A token's own logo, drawn here so no picture is fetched from anywhere.
 * Decoration: the symbol is always written beside it.
 */
export function TokenLogo({ symbol, className = 'size-10' }: TokenLogoProps) {
  const Logo = LOGOS[symbol];
  return (
    <span aria-hidden="true" className={`block shrink-0 ${className}`}>
      <Logo />
    </span>
  );
}

/** Solana's three bars, purple to green, on black. */
function Sol() {
  const paint = useId();
  return (
    <svg viewBox="0 0 40 40" className="size-full">
      <defs>
        <linearGradient
          id={paint}
          x1="360.9"
          y1="-37.5"
          x2="141.2"
          y2="383.3"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#00ffa3" />
          <stop offset="1" stopColor="#dc1fff" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="19.5" fill={TOKEN_GROUND.SOL} stroke="#2f3432" />
      <g transform="translate(9.5 11.8) scale(0.0528)" fill={`url(#${paint})`}>
        {TOKEN_PATHS.SOL.map((path) => (
          <path key={path} d={path} />
        ))}
      </g>
    </svg>
  );
}

/** USD Coin: a white dollar sign between two arcs, on blue. */
function Usdc() {
  return (
    <svg viewBox="0 0 2000 2000" className="size-full">
      <circle cx="1000" cy="1000" r="1000" fill={TOKEN_GROUND.USDC} />
      {TOKEN_PATHS.USDC.map((path) => (
        <path key={path} fill="#fff" d={path} />
      ))}
    </svg>
  );
}

/** Tether: a white T with a ring through its stem, on green. */
function Usdt() {
  return (
    <svg viewBox="0 0 2000 2000" className="size-full">
      <circle cx="1000" cy="1000" r="1000" fill={TOKEN_GROUND.USDT} />
      {TOKEN_PATHS.USDT.map((path) => (
        <path key={path} fill="#fff" d={path} />
      ))}
    </svg>
  );
}

const LOGOS: Readonly<Record<TokenSymbol, () => React.JSX.Element>> = {
  SOL: Sol,
  USDC: Usdc,
  USDT: Usdt,
};
