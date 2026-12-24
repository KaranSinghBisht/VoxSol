import { TOKENS } from '@voxsol/intents/tokens';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import type { ServerLog } from '@/observability/server-log';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { liveJupiter, liveSwapChain, sharedJupiterLimiter } from '../server/live-deps';
import { AMOUNT } from './swap-fixtures';

/** Made-up keys in the accepted shapes: nobody's. */
const HELIUS = '00000000-0000-4000-8000-00000000beef';
const JUPITER = 'made-up-jupiter-key-0000';
const KEYS = { HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: JUPITER };

const ORDER = {
  inputMint: TOKENS.USDC.mint,
  outputMint: TOKENS.USDT.mint,
  amount: AMOUNT,
  taker: bytesAddress(1),
};
const signal = new AbortController().signal;

/** Every request made, with an empty answer to each. */
function requests() {
  const sent = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 503 })));
  vi.stubGlobal('fetch', sent);
  return () =>
    sent.mock.calls.map(([url, init]) => ({
      url: url instanceof Request ? url.url : String(url),
      key: new Headers(init?.headers).get('x-api-key'),
    }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('liveSwapChain', () => {
  it('reads over Helius with the key in a header, never in the URL', async () => {
    const seen = requests();
    const log = vi.fn<ServerLog>();
    await liveSwapChain(KEYS, signal, log)
      .blockHeight('confirmed')
      .catch(() => null);
    expect(seen().length).toBeGreaterThan(0);
    for (const each of seen()) {
      expect(new URL(each.url).hostname).toMatch(/\.helius-rpc\.com$/);
      expect(each.url).not.toContain(HELIUS);
      expect(each.key).toBe(HELIUS);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it('fails every read without a usable key, asks nobody, and says why', async () => {
    const seen = requests();
    const log = vi.fn<ServerLog>();
    const chain = liveSwapChain({ ...KEYS, HELIUS_API_KEY: 'not-a-key' }, signal, log);
    const reads = [
      chain.latestBlockhash(),
      chain.blockHeight('confirmed'),
      chain.finalizedPoint(),
      chain.observation.getAccounts([]),
      chain.walletSignatures(ORDER.taker, { before: null, minContextSlot: 0n }),
      chain.finalizedTransaction('1'.repeat(64)),
      chain.signatureStatus('1'.repeat(64)),
      chain.loadLookupTables([]),
    ];
    for (const read of reads) await expect(read).rejects.toBeInstanceOf(ServerRpcError);
    expect(seen()).toEqual([]);
    expect(log).toHaveBeenCalledWith('swap.helius_key_unusable', { helius: 'malformed' });
  });
});

describe('liveJupiter', () => {
  it('asks Jupiter with the key in a header, never in the URL', async () => {
    const seen = requests();
    const log = vi.fn<ServerLog>();
    await expect(liveJupiter(KEYS, log).order(ORDER)).rejects.toMatchObject({ code: 'status' });
    expect(seen()).toHaveLength(1);
    const [asked] = seen();
    expect(new URL(asked?.url ?? '').hostname).toBe('api.jup.ag');
    expect(asked?.url).not.toContain(JUPITER);
    expect(asked?.key).toBe(JUPITER);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses every order without a usable key, asks nobody, and says why', async () => {
    const seen = requests();
    for (const [env, state] of [
      [{ HELIUS_API_KEY: HELIUS }, 'missing'],
      [{ HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: 'no good' }, 'malformed'],
    ] as const) {
      const log = vi.fn<ServerLog>();
      const jupiter = liveJupiter(env, log);
      await expect(jupiter.order(ORDER)).rejects.toMatchObject({ code: 'unauthorized' });
      await expect(jupiter.execute({} as never)).rejects.toMatchObject({ code: 'unauthorized' });
      expect(log).toHaveBeenCalledWith('swap.jupiter_key_unusable', { jupiter: state });
    }
    expect(seen()).toEqual([]);
  });

  it('shares one limiter, so a second client can’t double the rate', () => {
    expect(sharedJupiterLimiter()).toBeDefined();
    expect(sharedJupiterLimiter()).toBe(sharedJupiterLimiter());
  });
});
