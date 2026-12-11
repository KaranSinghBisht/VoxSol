import { afterEach, describe, expect, it } from 'vitest';
import { createJupiterClient, type JupiterClient } from '../../src/jupiter/client';
import { JupiterError } from '../../src/jupiter/errors';
import { createRateLimiter } from '../../src/jupiter/rate-limit';
import {
  FOREIGN_MINT,
  RATE_LIMITED,
  ROUTED_ORDER,
  ROUTING_FEE_ORDER,
  SOL,
  SOL_TO_USDC,
  USDC,
} from './fixtures';
import { ManualClock, fakeTransport, flush, type Answer } from './helpers';

/** Not a real key: the shape of one, so the header check passes. */
const API_KEY = 'test-key-0000-not-real';

function setup(answers: (Answer | 'hang' | 'network')[]) {
  const clock = new ManualClock();
  const { transport, calls } = fakeTransport(answers);
  const client = createJupiterClient({ transport, apiKey: API_KEY, clock });
  return { client, calls, clock };
}

async function rejection(promise: Promise<unknown>): Promise<JupiterError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof JupiterError) return error;
    throw error;
  }
  throw new Error('expected a JupiterError');
}

describe('order: the request', () => {
  it('sends the pair, the exact input, the taker and the routers to leave out, and nothing else', async () => {
    const { client, calls } = setup([{ status: 200, body: ROUTING_FEE_ORDER }]);
    await client.order(SOL_TO_USDC);
    const url = new URL(calls[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe('https://api.jup.ag/swap/v2/order');
    expect([...url.searchParams.keys()].sort()).toEqual([
      'amount',
      'excludeRouters',
      'inputMint',
      'outputMint',
      'taker',
    ]);
    expect(url.searchParams.get('excludeRouters')).toBe('dflow,okx');
    expect(url.searchParams.get('amount')).toBe('1000000000');
    expect(url.searchParams.get('inputMint')).toBe(SOL);
    expect(url.searchParams.get('outputMint')).toBe(USDC);
  });

  it('never sends a referral, fee or payer parameter', async () => {
    const { client, calls } = setup([{ status: 200, body: ROUTING_FEE_ORDER }]);
    await client.order(SOL_TO_USDC);
    const url = calls[0]?.url ?? '';
    for (const name of ['referral', 'fee', 'payer', 'platform']) {
      expect(url.toLowerCase()).not.toContain(name);
    }
  });

  it('sends the key in the x-api-key header and never in the URL', async () => {
    const { client, calls } = setup([{ status: 200, body: ROUTING_FEE_ORDER }]);
    await client.order(SOL_TO_USDC);
    expect(calls[0]?.init.headers['x-api-key']).toBe(API_KEY);
    expect(calls[0]?.url).not.toContain(API_KEY);
    expect(calls[0]?.init.method).toBe('GET');
    expect(calls[0]?.init.cache).toBe('no-store');
  });

  it('refuses a mint outside the beta list before sending anything', async () => {
    const { client, calls } = setup([]);
    const error = await rejection(client.order({ ...SOL_TO_USDC, outputMint: FOREIGN_MINT }));
    expect(error.code).toBe('mint_not_allowed');
    expect(calls).toHaveLength(0);
  });

  it('refuses a zero amount, the same mint twice and a taker that is not an address', async () => {
    const { client, calls } = setup([]);
    const zero = await rejection(client.order({ ...SOL_TO_USDC, amount: 0n }));
    const same = await rejection(client.order({ ...SOL_TO_USDC, outputMint: SOL }));
    const taker = await rejection(client.order({ ...SOL_TO_USDC, taker: 'mummy' }));
    expect([zero.code, same.code, taker.code]).toEqual([
      'invalid_request',
      'invalid_request',
      'invalid_request',
    ]);
    expect(calls).toHaveLength(0);
  });
});

describe('order: the answer', () => {
  it('returns the facts, stamped with the time it arrived', async () => {
    const { client, clock } = setup([{ status: 200, body: ROUTING_FEE_ORDER }]);
    const order = await client.order(SOL_TO_USDC);
    // Jupiter's 73,148,611 less its 2 bps fee (order-minimum.ts).
    expect(order.facts.output.minimum).toBe(73_133_981n);
    expect(order.facts.expiry.receivedAtMs).toBe(clock.now());
  });

  it('refuses an answer for another pair', async () => {
    const { client } = setup([{ status: 200, body: ROUTED_ORDER }]);
    expect((await rejection(client.order(SOL_TO_USDC))).code).toBe('response_mismatch');
  });

  it('reports a status error by number only, never the body', async () => {
    const { client } = setup([{ status: 400, body: { error: 'No routes found' } }]);
    const error = await rejection(client.order(SOL_TO_USDC));
    expect(error.code).toBe('status');
    expect(error.message).toBe('jupiter status: HTTP 400');
  });

  it('treats 401 and 403 as an unauthorized key', async () => {
    for (const status of [401, 403]) {
      const { client } = setup([{ status, body: {} }]);
      expect((await rejection(client.order(SOL_TO_USDC))).code).toBe('unauthorized');
    }
  });

  it('reports a body that is not JSON without quoting it', async () => {
    const { client } = setup([{ status: 200, text: '<html>secret upstream page</html>' }]);
    const error = await rejection(client.order(SOL_TO_USDC));
    expect(error.code).toBe('body');
    expect(error.message).not.toContain('secret');
  });
});

describe('order: a 429 with Retry-After', () => {
  it('throws rate_limited with the time to retry, and does not retry by itself', async () => {
    const { client, calls, clock } = setup([RATE_LIMITED]);
    const error = await rejection(client.order(SOL_TO_USDC));
    expect(error.code).toBe('rate_limited');
    expect(error.retryAtMs).toBe(clock.now() + 2000);
    expect(calls).toHaveLength(1);
  });

  it('holds the next request until the time Retry-After named', async () => {
    const { client, calls, clock } = setup([
      RATE_LIMITED,
      { status: 200, body: ROUTING_FEE_ORDER },
    ]);
    await rejection(client.order(SOL_TO_USDC));
    const next = client.order(SOL_TO_USDC);
    await flush();
    expect(calls).toHaveLength(1);
    clock.advance(1999);
    await flush();
    expect(calls).toHaveLength(1);
    clock.advance(1);
    await next;
    expect(calls).toHaveLength(2);
  });
});

describe('order: a timeout', () => {
  it('gives up after 8 seconds and aborts the request', async () => {
    const { client, calls, clock } = setup(['hang']);
    const pending = rejection(client.order(SOL_TO_USDC));
    await flush();
    clock.advance(7999);
    await flush();
    expect(calls[0]?.init.signal.aborted).toBe(false);
    clock.advance(1);
    const error = await pending;
    expect(error.code).toBe('timeout');
    expect(calls[0]?.init.signal.aborted).toBe(true);
  });

  it('leaves no timer behind after a quick answer', async () => {
    const { client, clock } = setup([{ status: 200, body: ROUTING_FEE_ORDER }]);
    await client.order(SOL_TO_USDC);
    expect(clock.pendingTimers).toBe(0);
  });

  it('reports a network failure by class name only', async () => {
    const { client } = setup(['network']);
    const error = await rejection(client.order(SOL_TO_USDC));
    expect(error.code).toBe('network');
    expect(error.message).toBe('jupiter network: TypeError');
  });

  it('maps a transport that throws instead of rejecting the same way', async () => {
    const transport = (): never => {
      throw new RangeError(`bad url https://api.jup.ag/?key=${API_KEY}`);
    };
    const client = createJupiterClient({ transport, apiKey: API_KEY, clock: new ManualClock() });
    const error = await rejection(client.order(SOL_TO_USDC));
    expect(error.message).toBe('jupiter network: RangeError');
  });
});

describe('the shared limiter', () => {
  it('spaces two orders one second apart when clients share it', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock });
    const first = fakeTransport([{ status: 200, body: ROUTING_FEE_ORDER }]);
    const second = fakeTransport([{ status: 200, body: ROUTING_FEE_ORDER }]);
    const make = (transport: typeof first.transport): JupiterClient =>
      createJupiterClient({ transport, apiKey: API_KEY, clock, limiter });
    await make(first.transport).order(SOL_TO_USDC);
    const later = make(second.transport).order(SOL_TO_USDC);
    await flush();
    expect(second.calls).toHaveLength(0);
    clock.advance(1000);
    await later;
    expect(second.calls).toHaveLength(1);
  });

  it('pauses when a successful answer says the window is used up', async () => {
    const clock = new ManualClock();
    const resetAt = Math.floor(clock.now() / 1000) + 5;
    const exhausted: Answer = {
      status: 200,
      body: ROUTING_FEE_ORDER,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetAt) },
    };
    const { transport } = fakeTransport([exhausted]);
    const limiter = createRateLimiter({ clock });
    await createJupiterClient({ transport, apiKey: API_KEY, clock, limiter }).order(SOL_TO_USDC);
    const error = await rejection(limiter.acquire());
    expect(error.code).toBe('rate_limited');
    expect(error.retryAtMs).toBe(resetAt * 1000);
  });

  it('never pauses longer than the 60-second window, whatever the reset header says', async () => {
    const clock = new ManualClock();
    const bogus: Answer = {
      status: 200,
      body: ROUTING_FEE_ORDER,
      headers: { 'x-ratelimit-remaining': '-1', 'x-ratelimit-reset': '99999999999' },
    };
    const { transport } = fakeTransport([bogus]);
    const limiter = createRateLimiter({ clock, maxWaitMs: 120_000 });
    await createJupiterClient({ transport, apiKey: API_KEY, clock, limiter }).order(SOL_TO_USDC);
    let startedAt = 0;
    const next = limiter.acquire().then(() => {
      startedAt = clock.now();
    });
    const pausedAt = clock.now();
    clock.advance(60_000);
    await next;
    expect(startedAt).toBe(pausedAt + 60_000);
  });
});

describe('createJupiterClient', () => {
  const realDocument: unknown = Reflect.get(globalThis, 'document');
  afterEach(() => {
    if (realDocument === undefined) Reflect.deleteProperty(globalThis, 'document');
  });

  it('refuses a key that could break its header', () => {
    const { transport } = fakeTransport([]);
    const clock = new ManualClock();
    for (const apiKey of ['', 'two words', 'line\nbreak']) {
      expect(() => createJupiterClient({ transport, apiKey, clock })).toThrow(JupiterError);
    }
  });

  it('refuses to run where a browser document exists', () => {
    Reflect.set(globalThis, 'document', {});
    const { transport } = fakeTransport([]);
    expect(() =>
      createJupiterClient({ transport, apiKey: API_KEY, clock: new ManualClock() }),
    ).toThrow('server only');
  });
});
