/** A holding the portfolio already shows. USDC priced in INR is the rupee-per-dollar quote. */
export interface QuoteHolding {
  readonly symbol: string;
  readonly price: number | null;
}

/**
 * The quote the browser already shows. USDC is one dollar, so its INR price
 * is the rate. Anything else is not a quote this setup will size from.
 */
export function quoteFromHoldings(holdings: {
  readonly currency: string;
  readonly tokens: readonly QuoteHolding[];
}): number | null {
  if (holdings.currency !== 'INR') return null;
  const usdc = holdings.tokens.find((token) => token.symbol === 'USDC');
  if (usdc === undefined || usdc.price === null || !Number.isFinite(usdc.price)) return null;
  return usdc.price;
}

const PRICE_SCALE = 1_000_000;
const DOLLAR_MANTISSA = 100_000_000n;

/** SOL's 1e-8 dollar mantissa from the portfolio: SOL's INR price over USDC's. */
export function portfolioSolMantissa(solInr: number, usdcInr: number): bigint | null {
  if (!Number.isFinite(solInr) || !Number.isFinite(usdcInr) || solInr <= 0 || usdcInr <= 0) {
    return null;
  }
  const sol = BigInt(Math.round(solInr * PRICE_SCALE));
  const usdc = BigInt(Math.round(usdcInr * PRICE_SCALE));
  if (sol <= 0n || usdc <= 0n) return null;
  return (sol * DOLLAR_MANTISSA) / usdc;
}

/** The portfolio mantissa setup compares with Pyth. Missing or non-INR prices refuse. */
export function portfolioFromHoldings(holdings: {
  readonly currency: string;
  readonly tokens: readonly QuoteHolding[];
}): bigint | null {
  if (holdings.currency !== 'INR') return null;
  const sol = holdings.tokens.find((token) => token.symbol === 'SOL');
  const usdc = holdings.tokens.find((token) => token.symbol === 'USDC');
  if (sol === undefined || usdc === undefined || sol.price === null || usdc.price === null) {
    return null;
  }
  return portfolioSolMantissa(sol.price, usdc.price);
}
