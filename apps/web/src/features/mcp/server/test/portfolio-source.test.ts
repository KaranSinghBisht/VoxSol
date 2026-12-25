import { describe, expect, it, vi } from 'vitest';
import type { PortfolioSources } from '@/features/portfolio/server/sources';
import { UpstreamError } from '@/features/portfolio/server/upstream';
import { TOKENS } from '@/features/portfolio/tokens';
import type { ServerLog } from '@/observability/server-log';
import { portfolioOutput } from '../tools/get-portfolio';
import { loadToolHoldings } from '../tools/portfolio-source';
import { WALLET } from './tool-deps';

/** Placeholders in the right shapes. Neither is a real key. */
const ENV = {
  HELIUS_API_KEY: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  JUPITER_API_KEY: 'jup-test-key-0123456789',
};

/** 2 SOL and 10 USDC, priced, with whatever a test breaks. */
function read(broken: Partial<PortfolioSources> = {}) {
  const log = vi.fn<ServerLog>();
  const sources: PortfolioSources = {
    balances: () =>
      Promise.resolve({
        wallet: {
          lamports: 2_000_000_000n,
          tokenAccounts: [{ mint: TOKENS.USDC.mint, amount: 10_000_000n }],
        },
        allowance: null,
      }),
    usdPrices: () =>
      Promise.resolve(
        new Map([
          [TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 5 }],
          [TOKENS.USDC.mint, { usdPrice: 1, change24hPct: 0 }],
        ]),
      ),
    usdRates: () => Promise.resolve({ date: '2026-12-02', rates: { INR: 90 } }),
    ...broken,
  };
  return { log, holdings: loadToolHoldings(WALLET, 'INR', ENV, sources, log) };
}

const AMOUNTS = [
  { symbol: 'SOL', amount: '2' },
  { symbol: 'USDC', amount: '10' },
];

describe('the balances Claude is given', () => {
  it('are the wallet’s own, valued, with nothing to log', async () => {
    const { holdings, log } = read();
    const output = portfolioOutput(WALLET, await holdings);
    expect(output).toMatchObject({ pricesUnavailable: false, total: '36900.00', tokens: AMOUNTS });
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['usdPrices', new UpstreamError('jupiter', 'timeout', 'no answer')],
    ['usdRates', new UpstreamError('frankfurter', 'status', 'HTTP 500')],
  ] as const)(
    'keep every amount, say prices are missing and log it when %s fails',
    async (source, error) => {
      const { holdings, log } = read({ [source]: () => Promise.reject(error) });
      const output = portfolioOutput(WALLET, await holdings);
      expect(output).toMatchObject({ pricesUnavailable: true, total: null, tokens: AMOUNTS });
      expect(log.mock.calls).toEqual([
        ['mcp.prices_unavailable', { source: error.source, failure: error.failure }],
      ]);
    },
  );

  it('are never an empty wallet when they could not be read: the call fails', async () => {
    const down = new UpstreamError('helius', 'timeout', 'no answer');
    const { holdings } = read({ balances: () => Promise.reject(down) });
    await expect(holdings).rejects.toBe(down);
  });
});
