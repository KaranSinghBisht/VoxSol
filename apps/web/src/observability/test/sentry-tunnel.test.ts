import { describe, expect, it, vi } from 'vitest';
import { BROWSER_PLACEHOLDER_DSN } from '../sentry-config';
import { handleTunnelRequest } from '../server/sentry-tunnel';
import { fakeFetch, TEST_DSN, TEST_ENV, UNLIMITED } from './sentry-helpers';

const ENVELOPE_URL = 'https://o123456.ingest.us.sentry.io/api/4507000000000001/envelope/';
const EVENT_ID = 'ab'.repeat(16);
const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const COMMIT = 'c'.repeat(40);

const EVENT = {
  message: `failed for ${ADDRESS}`,
  release: 'from-the-browser',
  environment: 'from-the-browser',
  user: { id: 'did:privy:abc' },
};

/** An envelope as the browser SDK sends it, with any extra items. */
function envelope(dsn: string, extra: string[] = []): string {
  return [
    JSON.stringify({ event_id: EVENT_ID, dsn, trace: { public_key: '0'.repeat(32) } }),
    ...extra,
    JSON.stringify({ type: 'event' }),
    JSON.stringify(EVENT),
  ].join('\n');
}

function post(body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request('https://voxsol.app/api/monitoring/events', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-sentry-envelope',
      cookie: 'privy-token=secret',
      'x-vercel-forwarded-for': '203.0.113.9',
      ...headers,
    },
    body,
    // A stream body needs this in Node's fetch.
    ...({ duplex: 'half' } as RequestInit),
  });
}

const deps = (fetch: typeof globalThis.fetch) => ({ env: TEST_ENV, fetch, budget: UNLIMITED });

describe('handleTunnelRequest', () => {
  it('answers 404 without a DSN and sends nothing', async () => {
    const { fetch } = fakeFetch();
    const response = await handleTunnelRequest(post(envelope(BROWSER_PLACEHOLDER_DSN)), {
      env: {},
      fetch,
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forwards the event under the real DSN, with nothing of the visitor', async () => {
    const { fetch, calls } = fakeFetch();
    const response = await handleTunnelRequest(
      post(envelope(BROWSER_PLACEHOLDER_DSN)),
      deps(fetch),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(ENVELOPE_URL);
    expect(calls[0]?.init.headers).toEqual({ 'Content-Type': 'application/x-sentry-envelope' });
    expect(calls[0]?.init.redirect).toBe('error');
    const [header, item, event] = (await calls[0]?.body)?.split('\n') ?? [];
    expect(JSON.parse(header ?? '')).toEqual({ event_id: EVENT_ID, dsn: TEST_DSN });
    expect(JSON.parse(item ?? '')).toEqual({ type: 'event' });
    expect(event).not.toContain(ADDRESS);
    expect(event).not.toContain('did:privy');
  });

  it("tags the event with the server's environment and release, not the browser's", async () => {
    const { fetch, calls } = fakeFetch();
    const env = { ...TEST_ENV, VERCEL_GIT_COMMIT_SHA: COMMIT };
    await handleTunnelRequest(post(envelope(BROWSER_PLACEHOLDER_DSN)), {
      ...deps(fetch),
      env,
    });
    const event = JSON.parse((await calls[0]?.body)?.split('\n')[2] ?? '{}') as Record<
      string,
      unknown
    >;
    expect(event.environment).toBe('production');
    expect(event.release).toBe(COMMIT);
  });

  it('forwards only the event: attachments, feedback, sessions and the rest are dropped', async () => {
    const { fetch, calls } = fakeFetch();
    const extra = [
      JSON.stringify({ type: 'attachment', length: 5, filename: 'a.txt' }),
      'hello',
      JSON.stringify({ type: 'session' }),
      JSON.stringify({ sid: 'x' }),
      JSON.stringify({ type: 'feedback' }),
      JSON.stringify({ contexts: {} }),
    ];
    await handleTunnelRequest(post(envelope(BROWSER_PLACEHOLDER_DSN, extra)), deps(fetch));
    const lines = (await calls[0]?.body)?.split('\n') ?? [];
    expect(lines).toHaveLength(3);
    expect(lines.join('\n')).not.toMatch(/attachment|session|feedback|hello/);
  });

  it.each([
    ['the real DSN, which the browser never has', envelope(TEST_DSN)],
    ['another DSN', envelope(TEST_DSN.replace('4507000000000001', '9'))],
    ['no DSN', `${JSON.stringify({ event_id: EVENT_ID })}\n{"type":"event"}\n{}`],
    ['no event', JSON.stringify({ dsn: BROWSER_PLACEHOLDER_DSN })],
    ['a header that is not JSON', 'not json\n{}'],
    ['an empty body', ''],
  ])('refuses an envelope with %s, so it is no open relay', async (_, body) => {
    const { fetch } = fakeFetch();
    const response = await handleTunnelRequest(post(body), deps(fetch));
    expect(response.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a body over the limit by its declared length', async () => {
    const { fetch } = fakeFetch();
    const request = post(envelope(BROWSER_PLACEHOLDER_DSN), { 'content-length': '200001' });
    expect((await handleTunnelRequest(request, deps(fetch))).status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops reading a body without a length as soon as it passes the limit', async () => {
    const { fetch } = fakeFetch();
    let pulled = 0;
    const chunk = new Uint8Array(64_000);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 16) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await handleTunnelRequest(post(stream), deps(fetch));
    expect(response.status).toBe(413);
    // 4 chunks pass 200 KB; the other 12 of the 1 MB are never read.
    expect(pulled).toBeLessThanOrEqual(5);
  });

  it('answers 429 from the budget before reading the body', async () => {
    const { fetch } = fakeFetch();
    const budget = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 10 }));
    const request = post(envelope(BROWSER_PLACEHOLDER_DSN));
    const response = await handleTunnelRequest(request, { env: TEST_ENV, fetch, budget });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('10');
    expect(request.bodyUsed).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes Sentry's rate limit back so the browser SDK waits", async () => {
    const limited = new Response(null, {
      status: 429,
      headers: { 'retry-after': '60', 'x-sentry-rate-limits': '60:error:organization' },
    });
    const { fetch } = fakeFetch(() => limited);
    const response = await handleTunnelRequest(
      post(envelope(BROWSER_PLACEHOLDER_DSN)),
      deps(fetch),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(response.headers.get('x-sentry-rate-limits')).toBe('60:error:organization');
  });

  it('answers 502 and logs a status when Sentry fails', async () => {
    const { fetch } = fakeFetch(() => new Response('internal detail', { status: 503 }));
    const log = vi.fn();
    const request = post(envelope(BROWSER_PLACEHOLDER_DSN));
    const response = await handleTunnelRequest(request, { ...deps(fetch), log });
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledWith('observability.sentry_unavailable', { status: 503 });
  });

  it("answers 502 and logs the error's class name only when Sentry can't be reached", async () => {
    const fetch: typeof globalThis.fetch = () =>
      Promise.reject(new TypeError('fetch failed: secret detail'));
    const log = vi.fn();
    const request = post(envelope(BROWSER_PLACEHOLDER_DSN));
    const response = await handleTunnelRequest(request, { ...deps(fetch), log });
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledWith('observability.sentry_unavailable', { error: 'TypeError' });
  });
});
