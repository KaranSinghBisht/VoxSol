import 'server-only';
import type { Address } from '@solana/kit';
import type { UsdPrice, UsdPrices, UserBalances } from '../holdings';
import { getUsdRates, type UsdRates } from './fx';
import { fetchUsdPrices } from './jupiter';
import { createTtlCache, type TtlCache } from './ttl-cache';
import { readUserBalances } from './user-balances';

/** Where the portfolio's data comes from. Tests pass stand-ins, so no test touches the network. */
export interface PortfolioSources {
  /**
   * What the user has, in their wallet and their AI allowance. `fresh` skips
   * any balances kept for the address: asked for right after a send.
   */
  readonly balances: (
    address: Address,
    heliusApiKey: string,
    options?: { readonly fresh?: boolean },
  ) => Promise<UserBalances>;
  readonly usdPrices: (mints: readonly string[], jupiterApiKey: string) => Promise<UsdPrices>;
  readonly usdRates: () => Promise<UsdRates>;
}

/** Balances change with every transaction, so they are reused only briefly. */
export const BALANCES_FRESH_MS = 15_000;
/** Prices move by the second, but half a minute is current enough for a portfolio. */
export const PRICES_FRESH_MS = 30_000;
/** Addresses whose balances are kept at once. */
const MAX_ADDRESSES = 1_000;
/** Mints whose prices are kept at once. The portfolio prices three. */
const MAX_MINTS = 64;

export interface CachedSourcesOptions {
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
}

/**
 * `sources`, with each address's balances reused for 15 seconds and each
 * mint's price for 30, and with identical calls that run at the same time
 * sharing one upstream call. So switching currency, or a quick refresh,
 * costs no Helius or Jupiter call. Balances whose allowance couldn't be read
 * aren't kept, so the next refresh looks again. Exchange rates keep their
 * own cache (fx.ts). In memory, per server instance (see ttl-cache.ts).
 */
export function cachedSources(
  sources: PortfolioSources,
  options: CachedSourcesOptions = {},
): PortfolioSources {
  const now = options.now ?? Date.now;
  const balances = createTtlCache<UserBalances>({
    freshForMs: BALANCES_FRESH_MS,
    maxEntries: MAX_ADDRESSES,
    now: options.now,
    keep: ({ allowance }) => allowance !== 'unavailable',
  });
  const prices = createTtlCache<UsdPrice | null>({
    freshForMs: PRICES_FRESH_MS,
    maxEntries: MAX_MINTS,
    now: options.now,
  });
  return {
    // Stamped when read, so a reused answer says how old it is, not "just now".
    balances: (address, apiKey, options) =>
      balances(
        address,
        async () => ({
          ...(await sources.balances(address, apiKey)),
          fetchedAt: now(),
        }),
        { refresh: options?.fresh === true },
      ),
    usdPrices: (mints, apiKey) =>
      pricesPerMint(prices, mints, () => sources.usdPrices(mints, apiKey)),
    usdRates: sources.usdRates,
  };
}

/**
 * Prices cached per mint. Every mint not in the cache comes from one
 * upstream call for the whole list, shared by all of them; a mint Jupiter
 * has no price for is kept as null, so it isn't asked for again at once.
 */
async function pricesPerMint(
  cache: TtlCache<UsdPrice | null>,
  mints: readonly string[],
  fetchAll: () => Promise<UsdPrices>,
): Promise<UsdPrices> {
  let batch: Promise<UsdPrices> | null = null;
  const quotes = await Promise.all(
    mints.map(async (mint) => {
      const quote = await cache(mint, async () => {
        batch ??= fetchAll();
        return (await batch).get(mint) ?? null;
      });
      return [mint, quote] as const;
    }),
  );
  return new Map(quotes.filter((entry): entry is readonly [string, UsdPrice] => entry[1] !== null));
}

/** The live sources, cached in this server instance's memory. */
export const LIVE_SOURCES: PortfolioSources = cachedSources({
  balances: (address, apiKey) => readUserBalances(address, apiKey),
  usdPrices: (mints, apiKey) => fetchUsdPrices(mints, { apiKey }),
  usdRates: getUsdRates,
});
