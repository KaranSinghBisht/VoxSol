import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf } from '@/server/test/support/test-wallet';
import { liveActivityChain } from '../live-deps';
import { sigOf } from './fixtures';

/** The chain an Activity page reads outside tests: which server it asks, how, and when it asks nobody. */

const KEY = '00000000-0000-4000-8000-00000000beef';
const never = () => new AbortController().signal;

/** Answers every call with an empty list, or with "no such transaction". */
const network = vi.fn((_url: string, init: { readonly body: string }) => {
  const { id, method } = JSON.parse(init.body) as { id: number; method: string };
  const result = method === 'getSignaturesForAddress' ? [] : null;
  return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', result, id })));
});

beforeEach(() => {
  network.mockClear();
  vi.stubGlobal('fetch', network);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the chain an Activity page reads', () => {
  it('asks Helius, with the key in a header and nowhere else', async () => {
    const log = vi.fn();
    const chain = liveActivityChain({ HELIUS_API_KEY: KEY }, never(), log);
    const page = { before: null, limit: 25 };
    expect(await chain.signatures(addressOf(1), page)).toEqual([]);
    expect(await chain.transaction(sigOf('gone'))).toEqual({ kind: 'absent' });
    expect(network).toHaveBeenCalledTimes(2);
    for (const [url, init] of network.mock.calls) {
      expect(new URL(url).hostname).toBe('mainnet.helius-rpc.com');
      expect(url).not.toContain(KEY);
      expect(init).toMatchObject({ headers: { 'x-api-key': KEY } });
      expect(init.body).not.toContain(KEY);
    }
    expect(log).not.toHaveBeenCalled();
  });

  it.each([{}, { HELIUS_API_KEY: '' }, { HELIUS_API_KEY: `https://x.test/?api-key=${KEY}` }])(
    'without a usable key asks nobody, fails every read and tells the operator once',
    async (env) => {
      const log = vi.fn();
      const chain = liveActivityChain(env, never(), log);
      await expect(chain.signatures(addressOf(1), { before: null, limit: 25 })).rejects.toThrow();
      await expect(chain.transaction(sigOf('any'))).rejects.toThrow();
      await expect(chain.accounts([])).rejects.toThrow();
      expect(network).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledOnce();
      expect(log.mock.calls[0]?.[0]).toBe('activity.helius_key_unusable');
      expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    },
  );
});
