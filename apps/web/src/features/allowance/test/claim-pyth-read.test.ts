import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_AGAIN_PAUSES_MS } from '@/features/chain/ask-again';
import { CLOCK_SYSVAR, PYTH_SOL_USD_ACCOUNT } from '@/features/chain/sol-usd-oracle';
import { CLAIM_DEADLINE_MS } from '../gate/constants';
import { CLAIM_PYTH_DEADLINE_MS, readServerSolUsd } from '../server/claim-pyth';

const ENV = { HELIUS_API_KEY: '00000000-0000-4000-8000-000000000000' };

function aborted(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

describe("the claim's own Pyth read", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the server RPC for the Pyth SOL account and the clock, as the swap route does', async () => {
    let body: unknown = null;
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      return Promise.resolve(
        Response.json({ jsonrpc: '2.0', id: null, error: { code: -32602, message: 'no' } }),
      );
    });
    expect(await readServerSolUsd(ENV)).toBeNull();
    expect(body).toMatchObject({
      method: 'getMultipleAccounts',
      params: [
        [PYTH_SOL_USD_ACCOUNT, CLOCK_SYSVAR],
        { encoding: 'base64', commitment: 'confirmed' },
      ],
    });
  });

  it('passes the request signal, so an ended request reads nothing more', async () => {
    const ended = new AbortController();
    ended.abort();
    const seen: boolean[] = [];
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      seen.push(init?.signal?.aborted === true);
      return Promise.reject(aborted());
    });
    expect(await readServerSolUsd(ENV, ended.signal)).toBeNull();
    expect(seen).toEqual([true]);
  });

  it("ends, with its longest pause, in half the browser's claim deadline", () => {
    const longestPause = Math.max(...ASK_AGAIN_PAUSES_MS);
    expect((CLAIM_PYTH_DEADLINE_MS + longestPause) * 2).toBeLessThanOrEqual(CLAIM_DEADLINE_MS);
  });

  it('gives up by CLAIM_PYTH_DEADLINE_MS when the node never answers', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(aborted());
          });
        }),
    );
    const started = performance.now();
    expect(await readServerSolUsd(ENV)).toBeNull();
    const took = performance.now() - started;
    expect(took).toBeGreaterThanOrEqual(CLAIM_PYTH_DEADLINE_MS - 100);
    expect(took).toBeLessThan(CLAIM_PYTH_DEADLINE_MS + 1_000);
  });
});
