import type { Holdings } from '@/features/portfolio/holdings';

/** Made-up balances for the design preview: illustrative prices, no wallet. */
export const SAMPLE_HOLDINGS: Holdings = {
  currency: 'INR',
  fxDate: null,
  total: 13_310.4,
  change24hPct: 2.14,
  partial: false,
  pricesUnavailable: false,
  tokens: [
    { symbol: 'SOL', amount: '0.52', price: 15_800, value: 8_216, change24hPct: 3.4 },
    { symbol: 'USDC', amount: '41.6', price: 90.01, value: 3_744.4, change24hPct: 0 },
    { symbol: 'USDT', amount: '15', price: 90, value: 1_350, change24hPct: 0 },
  ],
};
