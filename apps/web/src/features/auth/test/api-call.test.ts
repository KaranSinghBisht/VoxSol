import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_DEADLINE_MS, callApi, type ApiCallDeps } from '../api-call';
import { ok, SIGNED_OUT, tooManyRequests, unavailable, type ApiOutcome } from '../api-outcome';

const NOW = Date.parse('2026-12-03T10:00:00Z');

/** Reads any body as the value itself. */
const readAny = (body: unknown): ApiOutcome<unknown> => ok(body);

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function setup(answer: () => Promise<Response>, overrides: Partial<ApiCallDeps> = {}) {
  const fetchImpl = vi.fn<typeof fetch>(answer);
  const deps: ApiCallDeps = {
    getToken: () => Promise.resolve('token-1'),
    fetch: fetchImpl,
    now: () => NOW,
    ...overrides,
  };
  return { deps, fetchImpl };
}

function call(deps: ApiCallDeps, signal = new AbortController().signal) {
  return callApi({ path: '/api/me', signal, read: readAny }, deps);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('callApi: answers', () => {
  it('sends the bearer token, uncached, and reads a 200 body', async () => {
    const { deps, fetchImpl } = setup(() => Promise.resolve(Response.json({ userId: 'u1' })));
    await expect(call(deps)).resolves.toEqual(ok({ userId: 'u1' }));
    const [path, init] = fetchImpl.mock.calls[0] ?? [];
    expect(path).toBe('/api/me');
    expect(init?.headers).toEqual({ Authorization: 'Bearer token-1' });
    expect(init?.cache).toBe('no-store');
  });

  it('passes the body to the reader, which can refuse it', async () => {
    const { deps } = setup(() => Promise.resolve(Response.json({ userId: 'someone-else' })));
    const outcome = await callApi(
      { path: '/api/me', signal: new AbortController().signal, read: () => SIGNED_OUT },
      deps,
    );
    expect(outcome).toEqual(SIGNED_OUT);
  });

  it('is signed out when the server refuses the token', async () => {
    const refused = new Response(null, {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' },
    });
    const { deps } = setup(() => Promise.resolve(refused));
    await expect(call(deps)).resolves.toEqual(SIGNED_OUT);
  });

  it('is unavailable with the Retry-After of a 503', async () => {
    const down = new Response(null, { status: 503, headers: { 'Retry-After': '30' } });
    const { deps } = setup(() => Promise.resolve(down));
    await expect(call(deps)).resolves.toEqual(unavailable(30));
  });

  it('is rate limited on a 429, with its Retry-After', async () => {
    const busy = new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
    const { deps } = setup(() => Promise.resolve(busy));
    await expect(call(deps)).resolves.toEqual(tooManyRequests(2));
  });

  it('is unavailable when a 200 body is not JSON', async () => {
    const { deps } = setup(() => Promise.resolve(new Response('<html>proxy error</html>')));
    await expect(call(deps)).resolves.toEqual(unavailable());
  });
});

describe('callApi: the session token', () => {
  it('is signed out, without calling the server, once Privy has no session', async () => {
    const { deps, fetchImpl } = setup(() => Promise.resolve(Response.json({})), {
      getToken: () => Promise.resolve(null),
    });
    await expect(call(deps)).resolves.toEqual(SIGNED_OUT);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is unavailable when the token refresh fails', async () => {
    const { deps } = setup(() => Promise.resolve(Response.json({})), {
      getToken: () => Promise.reject(new Error('network')),
    });
    await expect(call(deps)).resolves.toEqual(unavailable());
  });
});

describe('callApi: failures and the deadline', () => {
  it('is unavailable when the network fails', async () => {
    const { deps } = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(call(deps)).resolves.toEqual(unavailable());
  });

  it('gives up on a server that never answers, and aborts the request', async () => {
    vi.useFakeTimers();
    const { deps, fetchImpl } = setup(() => never());
    const outcome = call(deps);
    await vi.advanceTimersByTimeAsync(API_DEADLINE_MS);
    await expect(outcome).resolves.toEqual(unavailable());
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('counts a token refresh that never ends against the same deadline', async () => {
    vi.useFakeTimers();
    const { deps } = setup(() => Promise.resolve(Response.json({})), { getToken: never });
    const outcome = call(deps);
    await vi.advanceTimersByTimeAsync(API_DEADLINE_MS - 1);
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toEqual(unavailable());
  });

  it('ends at once when the caller aborts', async () => {
    const { deps } = setup(() => never());
    const controller = new AbortController();
    const outcome = call(deps, controller.signal);
    controller.abort();
    await expect(outcome).resolves.toEqual(unavailable());
  });

  it('ends at once for a signal that was already aborted', async () => {
    const { deps, fetchImpl } = setup(() => never(), { getToken: never });
    await expect(call(deps, AbortSignal.abort())).resolves.toEqual(unavailable());
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
