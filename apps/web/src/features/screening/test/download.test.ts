import { describe, expect, it, vi } from 'vitest';
import { DownloadError, downloadBytes, type DownloadProblem, type Fetch } from '../server/download';
import { OFAC_DOWNLOAD_HOSTS, SDN_ZIP_URL } from '../server/fetch-list';
import { urlOf } from './fetch-helpers';

/** Where OFAC's service sent the download on 7 Dec 2026, with a stand-in signature. */
const STORAGE =
  'https://wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com/Published/SDN_XML.ZIP?X-Amz-Security-Token=secret';

function redirectTo(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

/** A fetch that answers each call with the next response, in order. */
function answering(...responses: Response[]) {
  const queue = [...responses];
  return vi.fn<Fetch>(() => {
    const next = queue.shift();
    return next === undefined
      ? Promise.reject(new Error('no more answers'))
      : Promise.resolve(next);
  });
}

/** A body that arrives in chunks of `size` bytes, `count` times. */
function chunked(size: number, count: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent === count) {
        controller.close();
        return;
      }
      sent += 1;
      controller.enqueue(new Uint8Array(size).fill(sent));
    },
  });
}

async function problemOf(work: Promise<unknown>): Promise<DownloadProblem | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (error instanceof DownloadError) return error.problem;
    throw error;
  }
}

const OPTIONS = {
  allowedHosts: OFAC_DOWNLOAD_HOSTS,
  maxBytes: 1_000,
  signal: new AbortController().signal,
};

function download(fetchImpl: Fetch, options: Partial<typeof OPTIONS> = {}) {
  return downloadBytes(SDN_ZIP_URL, { ...OPTIONS, ...options, fetch: fetchImpl });
}

describe('downloadBytes and redirects', () => {
  it('follows OFAC to its storage by hand, and keeps the file stamp', async () => {
    const stored = new Response(chunked(100, 3), {
      headers: { 'last-modified': 'Wed, 02 Dec 2026 14:33:12 GMT', etag: '"9f16afc9"' },
    });
    const fetchImpl = answering(redirectTo(STORAGE), stored);
    const result = await download(fetchImpl);
    expect(result.bytes).toHaveLength(300);
    expect(result).toMatchObject({ lastModified: '2026-12-02T14:33:12.000Z', etag: '"9f16afc9"' });
    expect(fetchImpl.mock.calls.map(([url]) => urlOf(url))).toEqual([SDN_ZIP_URL, STORAGE]);
    for (const [, init] of fetchImpl.mock.calls) expect(init).toMatchObject({ redirect: 'manual' });
  });

  it('takes the file straight from OFAC too, without a stamp it can read', async () => {
    const fetchImpl = answering(new Response('zip', { headers: { etag: 'not quoted' } }));
    expect(await download(fetchImpl)).toMatchObject({ lastModified: null, etag: null });
  });

  it.each([
    ['another host', 'https://example.com/SDN_XML.ZIP'],
    [
      'a host that only ends with an allowed name',
      'https://evil-sanctionslistservice.ofac.treas.gov/x',
    ],
    ['another bucket on the same storage', 'https://other.s3.us-gov-west-1.amazonaws.com/x'],
    [
      'a subdomain of the storage host',
      'https://x.wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com/x',
    ],
    ['a subdomain of the service host', 'https://cdn.sanctionslistservice.ofac.treas.gov/x'],
    ['plain http', 'http://wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com/x'],
    ['another port', 'https://sanctionslistservice.ofac.treas.gov:8443/x'],
    ['credentials in the URL', 'https://user:pw@sanctionslistservice.ofac.treas.gov/x'],
    ['no location at all', ''],
  ])('refuses a redirect to %s without fetching it', async (_label, location) => {
    const fetchImpl = answering(redirectTo(location), new Response('never'));
    expect(await problemOf(download(fetchImpl))).toBe('redirect_refused');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses a second redirect, even to an allowed host', async () => {
    const fetchImpl = answering(redirectTo(STORAGE), redirectTo(SDN_ZIP_URL, 301));
    expect(await problemOf(download(fetchImpl))).toBe('redirect_refused');
  });

  it('refuses to start from a host not allowed', async () => {
    const fetchImpl = answering(new Response('zip'));
    const work = downloadBytes('https://example.com/SDN_XML.ZIP', { ...OPTIONS, fetch: fetchImpl });
    expect(await problemOf(work)).toBe('redirect_refused');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('downloadBytes and the body', () => {
  it('accepts a body of exactly the size allowed, and refuses one byte more', async () => {
    expect((await download(answering(new Response(chunked(500, 2))))).bytes).toHaveLength(1_000);
    const over = answering(new Response(chunked(1_001, 1)));
    expect(await problemOf(download(over))).toBe('too_large');
  });

  it('refuses a body that declares a length over the limit without reading it', async () => {
    const fetchImpl = answering(new Response('x', { headers: { 'content-length': '5000' } }));
    expect(await problemOf(download(fetchImpl))).toBe('too_large');
  });

  it('refuses an HTTP error, and keeps the URL out of the message', async () => {
    const fetchImpl = answering(
      redirectTo(STORAGE),
      new Response('Access Denied', { status: 403 }),
    );
    const error: unknown = await download(fetchImpl).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DownloadError);
    expect(String(error)).toBe('DownloadError: download status: HTTP 403');
  });

  it('names a network failure by its class, never its message', async () => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.reject(new TypeError(`fetch failed for ${STORAGE}`)),
    );
    const error: unknown = await download(fetchImpl).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ problem: 'network' });
    expect(String(error)).not.toContain('secret');
  });

  it('gives up when the time runs out before an answer', async () => {
    const timer = new AbortController();
    const fetchImpl = vi.fn<Fetch>((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason as Error);
        });
      });
    });
    const work = download(fetchImpl, { signal: timer.signal });
    timer.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    expect(await problemOf(work)).toBe('timeout');
  });

  it('gives up when the time runs out in the middle of the body', async () => {
    const timer = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10));
        timer.signal.addEventListener('abort', () => {
          controller.error(timer.signal.reason);
        });
      },
    });
    const work = download(answering(new Response(body)), { signal: timer.signal });
    timer.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    expect(await problemOf(work)).toBe('timeout');
  });
});
