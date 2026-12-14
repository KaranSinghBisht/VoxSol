import { getAddressDecoder } from '@solana/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callRpc, callRpcFrom, RPC_TIMEOUT_MS } from '../json-rpc';
import { ASK_AGAIN_PAUSES_MS } from '../ask-again';
import {
  behindAnswer,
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
    ['an HTTP 403 for the origin', { status: 403, text: () => '' }, 'refused'],
    ['an HTTP 501', { status: 501, text: () => '{}' }, 'refused'],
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

describe.each<[string, FakeReply]>([
  ['a node behind the slot it was asked to be at', { text: behindAnswer }],
  ['too many requests this second', { status: 429, text: () => 'slow down' }],
  [
    'a server fault, as PublicNode answered on 14 Dec 2026',
    {
      status: 500,
      text: (id: number) =>
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32701, message: 'broker: node error' },
          id,
        }),
    },
  ],
  ['a gateway with no node behind it', { status: 503, text: () => 'unavailable' }],
])('callRpc: %s', (_name, notNow) => {
  function patiently(replies: FakeReply[], urls = [FIRST, SECOND]) {
    const fake = fakeFetch(replies);
    const waits: number[] = [];
    const result = callRpc(urls, 'getLatestBlockhash', [{ minContextSlot: 1 }], {
      fetch: fake.fetch,
      pause: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });
    return { result, calls: fake.calls, waits };
  }

  it('is asked again after a moment, and nobody else is', async () => {
    const { result, calls, waits } = patiently([notNow, notNow, LATEST]);
    expect((await result).ok).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([FIRST, FIRST, FIRST]);
    expect(new Set(calls.map((call) => call.body.id)).size).toBe(3);
    expect(waits).toEqual(ASK_AGAIN_PAUSES_MS.slice(0, 2));
  });

  it('is a refusal once it has had every chance', async () => {
    const replies = [notNow, ...ASK_AGAIN_PAUSES_MS.map(() => notNow), LATEST];
    const { result, calls, waits } = patiently(replies);
    expect(await result).toEqual({ ok: false, failure: 'refused' });
    expect(calls).toHaveLength(ASK_AGAIN_PAUSES_MS.length + 1);
    expect(waits).toEqual(ASK_AGAIN_PAUSES_MS);
  });

  it.each<[string, FakeReply]>([
    ['a JSON-RPC error', { text: errorAnswer }],
    ['an HTTP error', { status: 403, text: () => 'no' }],
  ])('is not how another refusal is met: %s', async (_refusal, refusal) => {
    const { result, calls, waits } = patiently([refusal, LATEST]);
    expect(await result).toEqual({ ok: false, failure: 'refused' });
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});

describe('callRpc: the number of accounts', () => {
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

describe('callRpc: a read of more accounts than an endpoint allows in a call', () => {
  const PUBLICNODE = 'https://solana-rpc.publicnode.com/';
  const SYSTEM = '11111111111111111111111111111111';
  const ADDRESSES = Array.from({ length: 23 }, (_, index) =>
    getAddressDecoder().decode(new Uint8Array(32).fill(index + 1)),
  );
  /** Answers with accounts holding `from`, `from + 1`, and so on, in lamports. */
  const accounts = (from: number, count: number, slot: number): FakeReply => ({
    text: (id) =>
      multipleAccountsAnswer(
        id,
        slot,
        Array.from({ length: count }, (_, index) =>
          rawAccount({ base64: '', lamports: String(from + index), owner: SYSTEM }),
        ),
      ),
  });
  const CONFIG = { commitment: 'confirmed', encoding: 'base64' };
  function read(replies: FakeReply[], { urls = [PUBLICNODE], count = 23 } = {}) {
    const fake = fakeFetch(replies);
    const params = [ADDRESSES.slice(0, count), CONFIG];
    const result = callRpcFrom(urls, 'getMultipleAccounts', params, { fetch: fake.fetch });
    return { result, calls: fake.calls };
  }

  it('asks PublicNode for ten at a time, and joins them in order at the newest slot', async () => {
    const replies = [accounts(0, 10, 100), accounts(10, 10, 102), accounts(20, 3, 101)];
    const { result, calls } = read(replies);
    const answer = await result;
    expect(calls.map((call) => call.body.params)).toEqual([
      [ADDRESSES.slice(0, 10), CONFIG],
      [ADDRESSES.slice(10, 20), CONFIG],
      [ADDRESSES.slice(20), CONFIG],
    ]);
    if (!answer.ok) throw new Error(answer.failure);
    expect(answer.value.source).toBe(PUBLICNODE);
    expect(answer.value.result.context.slot).toBe(102n);
    expect(answer.value.result.value.map((account) => account?.lamports)).toEqual(
      ADDRESSES.map((_, index) => BigInt(index)),
    );
  });

  it('asks once for ten, and once for any number where nothing says otherwise', async () => {
    const ten = read([accounts(0, 10, 1)], { count: 10 });
    expect((await ten.result).ok).toBe(true);
    expect(ten.calls).toHaveLength(1);
    const elsewhere = read([accounts(0, 23, 1)], { urls: [FIRST] });
    expect((await elsewhere.result).ok).toBe(true);
    expect(elsewhere.calls).toHaveLength(1);
  });

  it.each([
    ['is refused', { status: 403, text: () => '' }, 'refused'],
    ['has an account too few', accounts(10, 9, 1), 'malformed'],
  ] as const)('fails whole when one part %s', async (_case, reply, failure) => {
    const { result } = read([accounts(0, 10, 1), reply, accounts(20, 3, 1)]);
    expect(await result).toEqual({ ok: false, failure });
  });

  it('moves whole to the next endpoint when one part never arrives', async () => {
    const lost = [accounts(0, 10, 1), 'network-error' as const, accounts(20, 3, 1)];
    const { result } = read([...lost, accounts(0, 23, 5)], { urls: [PUBLICNODE, FIRST] });
    expect(await result).toMatchObject({ ok: true, value: { source: FIRST } });
  });
});
