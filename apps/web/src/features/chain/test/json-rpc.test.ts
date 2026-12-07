import { getAddressDecoder } from '@solana/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callRpc, MAX_RPC_RESPONSE_BYTES, RPC_TIMEOUT_MS } from '../json-rpc';
import {
  errorAnswer,
  fakeFetch,
  latestBlockhashAnswer,
  multipleAccountsAnswer,
  rawAccount,
  type FakeReply,
} from './recorded';

const FIRST = 'https://first.example.invalid/';
const SECOND = 'https://second.example.invalid/';
/** 32 bytes of 9, as base58: a made-up blockhash. */
const BLOCKHASH = getAddressDecoder().decode(new Uint8Array(32).fill(9));
const LATEST: FakeReply = { text: (id) => latestBlockhashAnswer(id, BLOCKHASH) };

function blockhashFrom(urls: string[], replies: FakeReply[]) {
  const fake = fakeFetch(replies);
  const result = callRpc(urls, 'getLatestBlockhash', [{ commitment: 'confirmed' }], {
    fetch: fake.fetch,
  });
  return { result, calls: fake.calls };
}

describe('callRpc: one endpoint answering', () => {
  it('posts a JSON-RPC 2.0 request and returns the validated result', async () => {
    const { result, calls } = blockhashFrom([FIRST], [LATEST]);
    expect(await result).toEqual({
      ok: true,
      value: {
        context: { slot: 381_000_000n },
        value: { blockhash: BLOCKHASH, lastValidBlockHeight: 359_000_150n },
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(FIRST);
    expect(calls[0]?.body).toMatchObject({
      jsonrpc: '2.0',
      method: 'getLatestBlockhash',
      params: [{ commitment: 'confirmed' }],
    });
  });

  it('sends no cookies, no referrer, follows no redirect and is never cached', async () => {
    const { result, calls } = blockhashFrom([FIRST], [LATEST]);
    await result;
    expect(calls[0]?.init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
    });
  });
});

describe('callRpc: only a network failure or a timeout moves on', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tries the next endpoint after a network failure', async () => {
    const { result, calls } = blockhashFrom([FIRST, SECOND], ['network-error', LATEST]);
    expect((await result).ok).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([FIRST, SECOND]);
  });

  it('tries the next endpoint after a timeout', async () => {
    vi.useFakeTimers();
    const { result, calls } = blockhashFrom([FIRST, SECOND], ['hang', LATEST]);
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
    expect((await result).ok).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([FIRST, SECOND]);
  });

  it('fails closed as unreachable when no endpoint answers', async () => {
    const { result, calls } = blockhashFrom([FIRST, SECOND], ['network-error', 'network-error']);
    expect(await result).toEqual({ ok: false, failure: 'unreachable' });
    expect(calls).toHaveLength(2);
  });

  it('is unreachable with no endpoint at all, and asks nobody', async () => {
    const { result, calls } = blockhashFrom([], []);
    expect(await result).toEqual({ ok: false, failure: 'unreachable' });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['a JSON-RPC error', { text: (id: number) => errorAnswer(id) }, 'refused'],
    ['an HTTP 429', { status: 429, text: () => 'Too Many Requests' }, 'refused'],
    ['an HTTP 403 for the origin', { status: 403, text: () => '' }, 'refused'],
    ['an HTTP 500', { status: 500, text: () => '{}' }, 'refused'],
    ['an HTML page', { text: () => '<html>' }, 'malformed'],
    ['another request ID', { text: () => latestBlockhashAnswer(999_999, BLOCKHASH) }, 'malformed'],
    [
      'JSON-RPC 1.0',
      { text: (id: number) => latestBlockhashAnswer(id, BLOCKHASH).replace('"2.0"', '"1.0"') },
      'malformed',
    ],
    [
      'a result of the wrong shape',
      { text: (id: number) => latestBlockhashAnswer(id, 'not-a-hash') },
      'malformed',
    ],
  ] as const)('stops at %s: an answer is final', async (_case, reply, failure) => {
    const { result, calls } = blockhashFrom([FIRST, SECOND], [reply, LATEST]);
    expect(await result).toEqual({ ok: false, failure });
    expect(calls).toHaveLength(1);
  });
});

describe('callRpc: limits on what is read', () => {
  it('refuses an answer larger than the limit as malformed', async () => {
    const huge = 'x'.repeat(MAX_RPC_RESPONSE_BYTES + 1);
    const { result } = blockhashFrom([FIRST], [{ text: () => huge }]);
    expect(await result).toEqual({ ok: false, failure: 'malformed' });
  });

  it('refuses a getMultipleAccounts answer with another number of accounts than asked', async () => {
    const fake = fakeFetch([
      {
        text: (id) =>
          multipleAccountsAnswer(id, 10, [
            rawAccount({ base64: '', lamports: '1', owner: '11111111111111111111111111111111' }),
          ]),
      },
    ]);
    const twoAsked = [
      '11111111111111111111111111111111',
      'SysvarRent111111111111111111111111111111111',
    ];
    const result = await callRpc(
      [FIRST],
      'getMultipleAccounts',
      [twoAsked, { commitment: 'confirmed', encoding: 'base64' }],
      { fetch: fake.fetch },
    );
    expect(result).toEqual({ ok: false, failure: 'malformed' });
  });
});
