import { solPricesAgree } from '@/features/chain/sol-usd-oracle';

/** Rupees per dollar at the high end of the band, the same rule setup sizes with. */
const SIZE_AT = 102n;
const PAISE = 100n;
/** A Pyth price is dollars times 10^8. */
const DOLLAR_SCALE = 100_000_000n;
const LAMPORTS_PER_SOL = 1_000_000_000n;

/** Pyth's price and confidence, and the portfolio's own price, both in 10^-8 dollars. */
export interface SolPricePair {
  readonly price: bigint;
  readonly conf: bigint;
  readonly portfolio: bigint;
}

/**
 * Paise per whole SOL at the higher of Pyth plus its confidence and the
 * portfolio price. Null when either price is unusable or they differ by
 * more than 15 percent. One of the two is never enough.
 */
export function solPaisePerSol(pair: SolPricePair): bigint | null {
  if (pair.price <= 0n || pair.conf < 0n || pair.portfolio <= 0n) return null;
  const pyth = pair.price + pair.conf;
  if (!solPricesAgree(pyth, pair.portfolio)) return null;
  const mantissa = pyth > pair.portfolio ? pyth : pair.portfolio;
  return (mantissa * SIZE_AT * PAISE + DOLLAR_SCALE - 1n) / DOLLAR_SCALE;
}

/** Lamports a paise amount buys at that price, rounded down. */
export function solLamportsForPaise(paise: bigint, pair: SolPricePair): bigint | null {
  if (paise <= 0n) return null;
  const paisePerSol = solPaisePerSol(pair);
  if (paisePerSol === null || paisePerSol <= 0n) return null;
  return (paise * LAMPORTS_PER_SOL) / paisePerSol;
}

/** Lamports a whole-rupee amount buys at that price, rounded down. */
export function solLamportsForRupees(rupees: bigint, pair: SolPricePair): bigint | null {
  if (rupees <= 0n) return null;
  return solLamportsForPaise(rupees * PAISE, pair);
}
