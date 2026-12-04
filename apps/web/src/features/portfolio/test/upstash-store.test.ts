import { errors, Redis, type Requester, type UpstashRequest } from '@upstash/redis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUDGET_KEY_PREFIX, connectUpstash, createUpstashStore } from '../server/upstash-store';
import { jsonBodyOf, urlOf } from './upstream-helpers';

const LIMITS = { burst: 10, perMinute: 30 };
const KEY = 'a'.repeat(64);
/** Placeholders in the right shapes. Neither reaches a real database. */
const CONFIG = {
  url: 'https://example-db-12345.upstash.io',
  token: 'AXexampleTokenForTests0123456789abcdefghij=',
};

/** A Redis client whose every command is answered by `answer`, with no network. */
function redisAnswering(answer: (request: UpstashRequest) => { result?: unknown; error?: string }) {
  const requests: UpstashRequest[] = [];
  const request = (sent: UpstashRequest) => {
    requests.push(sent);
    return Promise.resolve(answer(sent));
  };
  // The client reads each result as the type its command expects; this stand-in can't know it.
  const requester: Requester = { request: request as Requester['request'] };
  return { redis: new Redis(requester), requests };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('createUpstashStore', () => {
  it('takes one token from a bucket of 10 that gets one back every 2 seconds', async () => {
    const { redis, requests } = redisAnswering(() => ({ result: [9, 1_800_000_002_000, 10] }));
    const store = createUpstashStore(redis, LIMITS);
    await expect(store(KEY)).resolves.toEqual({ allowed: true, resetAt: 1_800_000_002_000 });

    expect(requests).toHaveLength(1);
    const [command, script, keyCount, key, ...args] = requests[0]?.body as unknown[];
    expect(command).toBe('eval');
    expect(script).toContain('refillRate');
    expect([keyCount, key]).toEqual([1, `${BUDGET_KEY_PREFIX}:${KEY}`]);
    // maxTokens, interval in ms, tokens per refill, now, tokens to take.
    expect(args).toEqual([10, 2000, 1, expect.any(Number), 1]);
  });

  it('reports a refusal with the time of the next token', async () => {
    const next = Date.now() + 2000;
    const { redis } = redisAnswering(() => ({ result: [-1, next, 10] }));
    await expect(createUpstashStore(redis, LIMITS)(KEY)).resolves.toEqual({
      allowed: false,
      resetAt: next,
    });
  });

  it('asks Redis again after a refusal, keeping no cache of refused users', async () => {
    const next = Date.now() + 2000;
    const { redis, requests } = redisAnswering(() => ({ result: [-1, next, 10] }));
    const store = createUpstashStore(redis, LIMITS);
    await store(KEY);
    await store(KEY);
    expect(requests).toHaveLength(2);
  });

  it('still asks Redis after one malformed reply', async () => {
    let replies = 0;
    const { redis, requests } = redisAnswering(() => {
      replies += 1;
      return replies === 1 ? { result: [] } : { result: [9, 1_800_000_002_000, 10] };
    });
    const store = createUpstashStore(redis, LIMITS);
    // No usable time: shared-budget.ts counts that as the store failing.
    await expect(store(KEY)).resolves.toMatchObject({ resetAt: undefined });
    await expect(store(KEY)).resolves.toEqual({ allowed: true, resetAt: 1_800_000_002_000 });
    expect(requests).toHaveLength(2);
  });

  it('rejects with an UpstashError when Upstash answers with an error', async () => {
    const { redis } = redisAnswering(() => ({ error: 'ERR something went wrong' }));
    await expect(createUpstashStore(redis, LIMITS)(KEY)).rejects.toBeInstanceOf(
      errors.UpstashError,
    );
  });

  it('never answers on its own while Redis is slow, not even after 5 seconds', async () => {
    // With the library's default timeout (5 seconds) it would answer "allowed"
    // by then. timeout: 0 leaves the call to Redis, and shared-budget.ts gives
    // up on it after half a second. This fails if timeout: 0 is removed.
    vi.useFakeTimers();
    const silent: Requester = { request: () => new Promise(() => undefined) };
    let settled = false;
    void createUpstashStore(
      new Redis(silent),
      LIMITS,
    )(KEY).then(
      () => (settled = true),
      () => (settled = true),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
  });
});

describe('connectUpstash', () => {
  function stubFetch(answer: typeof fetch) {
    const fetchImpl = vi.fn<typeof fetch>(answer);
    vi.stubGlobal('fetch', fetchImpl);
    return fetchImpl;
  }

  it('sends the token in the Authorization header only, with a timeout and no telemetry', async () => {
    const fetchImpl = stubFetch(() => Promise.resolve(Response.json({ result: [9, 1, 10] })));
    const store = createUpstashStore(connectUpstash(CONFIG, 500), LIMITS);
    await expect(store(KEY)).resolves.toEqual({ allowed: true, resetAt: 1 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(urlOf(url)).toBe(CONFIG.url);
    expect(urlOf(url)).not.toContain(CONFIG.token);
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${CONFIG.token}`);
    expect([...headers.keys()].filter((name) => name.includes('telemetry'))).toEqual([]);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    // An Upstash host is asked by the script's hash first.
    expect((jsonBodyOf(init) as unknown[])[0]).toBe('evalsha');
  });

  it('gives each call its own timeout signal', async () => {
    const fetchImpl = stubFetch(() => Promise.resolve(Response.json({ result: [9, 1, 10] })));
    const store = createUpstashStore(connectUpstash(CONFIG, 500), LIMITS);
    await store(KEY);
    await store(KEY);
    const [first, second] = fetchImpl.mock.calls.map(([, init]) => init?.signal);
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
  });

  it('tries a failing call once, with no retries, and its error holds no token', async () => {
    const fetchImpl = stubFetch(() => Promise.reject(new TypeError('fetch failed')));
    const store = createUpstashStore(connectUpstash(CONFIG, 500), LIMITS);
    const error: unknown = await store(KEY).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect(String((error as Error).stack)).not.toContain(CONFIG.token);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects, rather than answering, when a call runs past its timeout', async () => {
    // A fetch that never answers, and gives up only when its signal aborts.
    const fetchImpl = stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
          });
        }),
    );
    const store = createUpstashStore(connectUpstash(CONFIG, 20), LIMITS);
    await expect(store(KEY)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
