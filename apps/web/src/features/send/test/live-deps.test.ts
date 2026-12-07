import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import type { PortfolioSources } from '@/features/portfolio/server/sources';
import type { ServerLog } from '@/observability/server-log';
import { liveChain, livePrices } from '../server/live-deps';

/** Made-up keys in the accepted shapes: nobody's. */
const HELIUS = '00000000-0000-4000-8000-00000000beef';
const JUPITER = 'made-up-jupiter-key-0000';

function sources(): PortfolioSources {
  return {
    balances: vi.fn(),
    usdPrices: vi.fn((mints: readonly string[]) =>
      Promise.resolve(
        new Map(
          mints
            .filter((mint) => mint !== TOKENS.USDT.mint)
            .map((mint) => [
              mint,
              { usdPrice: mint === TOKENS.SOL.mint ? 80 : 1, change24hPct: null },
            ]),
        ),
      ),
    ),
    usdRates: vi.fn(() => Promise.resolve({ date: '2026-12-07', rates: { INR: 92.5 } })),
  };
}

describe('livePrices: the portfolio’s sources, for the cap', () => {
  it('prices each registry token, null where Jupiter has none, with the rupee rate', async () => {
    const env = { HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: JUPITER };
    const source = sources();
    expect(await livePrices(env, source, () => 42)).toEqual({
      usdPrices: { SOL: 80, USDC: 1, USDT: null },
      inrPerUsd: 92.5,
      pricedAt: 42,
    });
    expect(source.usdPrices).toHaveBeenCalledWith(
      [TOKENS.SOL.mint, TOKENS.USDC.mint, TOKENS.USDT.mint],
      JUPITER,
    );
  });

  it('prices nothing without a usable Jupiter key, and throws when a source fails', async () => {
    const source = sources();
    const unpriced = await livePrices({ HELIUS_API_KEY: HELIUS }, source, () => 42);
    expect(unpriced.usdPrices).toEqual({ SOL: null, USDC: null, USDT: null });
    expect(source.usdPrices).not.toHaveBeenCalled();
    const failing = { ...sources(), usdRates: () => Promise.reject(new Error('down')) };
    const env = { HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: JUPITER };
    await expect(livePrices(env, failing)).rejects.toThrow('down');
  });
});

describe('liveChain without a usable Helius key', () => {
  it('fails every call as unreachable, so nothing is planned or claimed, and says why', async () => {
    const log = vi.fn<ServerLog>();
    const chain = liveChain({ HELIUS_API_KEY: 'not-a-key' }, new AbortController().signal, log);
    await expect(chain.latestBlockhash()).rejects.toBeInstanceOf(ServerRpcError);
    await expect(chain.blockHeight('confirmed')).rejects.toBeInstanceOf(ServerRpcError);
    await expect(chain.observation.getAccounts([])).rejects.toBeInstanceOf(ServerRpcError);
    expect(log).toHaveBeenCalledWith('send.helius_key_unusable', { helius: 'malformed' });
  });
});
