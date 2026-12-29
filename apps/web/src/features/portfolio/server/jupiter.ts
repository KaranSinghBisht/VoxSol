import 'server-only';
import * as z from 'zod';
import type { UsdPrice, UsdPrices } from '../holdings';
import { fetchJson, parseShape, type Fetch } from './upstream';

const PRICE_V3 = 'https://api.jup.ag/price/v3';

/** Price V3 takes at most 50 mints per call. */
const MAX_IDS = 50;

/** priceChange24h is in percent. Only usdPrice is required. */
const PriceEntry = z.object({
  usdPrice: z.number().positive(),
  priceChange24h: z.number().nullish(),
});

/** Mint to price, for the mints asked for. Jupiter leaves out a mint it has no price for. */
const PriceResponse = z.record(z.string(), PriceEntry.nullable());

export interface JupiterOptions {
  /** JUPITER_API_KEY, sent in the x-api-key header. */
  readonly apiKey: string;
  readonly fetch?: Fetch;
}

/**
 * USD prices for up to 50 mints, from Jupiter Price V3. A mint Jupiter has no
 * price for is absent from the result; an entry of the wrong shape fails the
 * whole call, since it means the API changed.
 */
export async function fetchUsdPrices(
  mints: readonly string[],
  options: JupiterOptions,
): Promise<UsdPrices> {
  if (mints.length === 0 || mints.length > MAX_IDS) {
    throw new RangeError(`Price V3 takes 1 to ${String(MAX_IDS)} mints per call.`);
  }
  const url = new URL(PRICE_V3);
  url.searchParams.set('ids', mints.join(','));
  const init = { headers: { 'x-api-key': options.apiKey } };
  const entries = parseShape(
    'jupiter',
    PriceResponse,
    await fetchJson('jupiter', url, init, options.fetch),
  );

  const prices = new Map<string, UsdPrice>();
  for (const mint of mints) {
    const entry = Object.hasOwn(entries, mint) ? entries[mint] : undefined;
    if (entry === undefined || entry === null) continue;
    prices.set(mint, { usdPrice: entry.usdPrice, change24hPct: entry.priceChange24h ?? null });
  }
  return prices;
}
