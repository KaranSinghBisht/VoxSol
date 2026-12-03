import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  fetchJson,
  parseShape,
  redactSecrets,
  UpstreamError,
  type Fetch,
} from '../server/upstream';
import { upstreamFailure as failure } from './upstream-helpers';

const KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const URL_WITH_KEY = new URL(`https://mainnet.helius-rpc.com/?api-key=${KEY}`);

function rejectingWith(error: unknown): Fetch {
  return vi.fn<Fetch>().mockRejectedValue(error);
}

describe('redactSecrets', () => {
  it('removes an api-key query parameter', () => {
    expect(redactSecrets('GET https://x.example/?api-key=abc123&foo=1 failed')).toBe(
      'GET https://x.example/?api-key=[redacted]&foo=1 failed',
    );
  });

  it('removes a UUID wherever it appears', () => {
    expect(redactSecrets(`key ${KEY.toUpperCase()} rejected`)).toBe('key [redacted] rejected');
  });

  it('leaves other text alone', () => {
    expect(redactSecrets('TypeError: fetch failed (ECONNRESET)')).toBe(
      'TypeError: fetch failed (ECONNRESET)',
    );
  });
});

describe('fetchJson', () => {
  it('returns the JSON, asking with no-store and a timeout signal', async () => {
    const fetchImpl = vi.fn<Fetch>().mockResolvedValue(Response.json({ ok: 1 }));
    await expect(fetchJson('helius', URL_WITH_KEY, { method: 'POST' }, fetchImpl)).resolves.toEqual(
      { ok: 1 },
    );
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('turns an HTTP error into a status failure that names only the status', async () => {
    const fetchImpl = vi
      .fn<Fetch>()
      .mockResolvedValue(new Response(`bad key ${KEY}`, { status: 401 }));
    const error = await failure(fetchJson('helius', URL_WITH_KEY, {}, fetchImpl));
    expect(error).toMatchObject({ source: 'helius', failure: 'status' });
    expect(error.message).toBe('helius status: HTTP 401');
  });

  it('turns a network error into a network failure, without the URL or key it quoted', async () => {
    const cause = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    const thrown = new TypeError(`fetch failed for ${URL_WITH_KEY.href}`, { cause });
    const error = await failure(fetchJson('helius', URL_WITH_KEY, {}, rejectingWith(thrown)));
    expect(error.failure).toBe('network');
    expect(error.message).toContain('(ENOTFOUND)');
    expect(error.message).not.toContain(KEY);
    expect(error.cause).toBeUndefined();
  });

  it('turns a timeout into a timeout failure', async () => {
    const thrown = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const error = await failure(fetchJson('jupiter', URL_WITH_KEY, {}, rejectingWith(thrown)));
    expect(error).toMatchObject({ source: 'jupiter', failure: 'timeout' });
  });

  it('turns a body that is not JSON into a body failure that quotes none of it', async () => {
    const body = '<html>upstream-private-text 4111111111111111</html>';
    const fetchImpl = vi.fn<Fetch>().mockResolvedValue(new Response(body));
    const error = await failure(fetchJson('frankfurter', URL_WITH_KEY, {}, fetchImpl));
    expect(error).toMatchObject({ source: 'frankfurter', failure: 'body' });
    expect(error.message).toBe('frankfurter body: not JSON');
    for (const part of ['<html', 'upstream-private-text', '4111111111111111']) {
      expect(String(error.stack)).not.toContain(part);
    }
  });

  it('turns a body that stops arriving into a timeout, with a fixed detail', async () => {
    const stalled = new ReadableStream({
      start(controller) {
        controller.error(
          new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
        );
      },
    });
    const fetchImpl = vi.fn<Fetch>().mockResolvedValue(new Response(stalled));
    const error = await failure(fetchJson('helius', URL_WITH_KEY, {}, fetchImpl));
    expect(error.message).toBe('helius timeout: reading the body');
  });

  it('describes something thrown that is not an Error', async () => {
    const error = await failure(fetchJson('helius', URL_WITH_KEY, {}, rejectingWith('nope')));
    expect(error.message).toBe('helius network: non-error thrown');
  });
});

describe('parseShape', () => {
  const Schema = z.object({ value: z.array(z.object({ amount: z.string() })) });

  it('returns data that matches', () => {
    expect(parseShape('helius', Schema, { value: [{ amount: '1' }] })).toEqual({
      value: [{ amount: '1' }],
    });
  });

  it('names where the data went wrong and how, never the value itself', () => {
    const run = () => parseShape('helius', Schema, { value: [{ amount: KEY.length, x: KEY }] });
    expect(run).toThrow(new UpstreamError('helius', 'shape', 'value.0.amount: invalid_type'));
  });

  it('names the root when the whole body is wrong', () => {
    expect(() => parseShape('jupiter', Schema, 'text')).toThrow(
      new UpstreamError('jupiter', 'shape', '(root): invalid_type'),
    );
  });
});

describe('UpstreamError', () => {
  it('shortens a long detail and redacts it', () => {
    const error = new UpstreamError('helius', 'network', `${KEY} ${'x'.repeat(1000)}`);
    expect(error.message.length).toBeLessThan(330);
    expect(error.message).not.toContain(KEY);
    expect(error.name).toBe('UpstreamError');
  });
});
