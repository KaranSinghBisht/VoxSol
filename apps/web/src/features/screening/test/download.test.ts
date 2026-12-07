import { describe, expect, it, vi } from 'vitest';
import { DownloadError, downloadBytes, type DownloadProblem, type Fetch } from '../server/download';

const URL_ =
  'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_XML.ZIP';
const SIGNED = 'https://bucket.s3.us-gov-west-1.amazonaws.com/SDN.XML?X-Amz-Security-Token=secret';

function respondWith(response: Response) {
  return vi.fn<Fetch>(() => Promise.resolve(response));
}

/** A response as fetch gives it after following a redirect to `url`. */
function redirectedTo(url: string, body: BodyInit, init: ResponseInit = {}): Response {
  const response = new Response(body, init);
  Object.defineProperty(response, 'url', { value: url });
  return response;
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

const OPTIONS = { maxBytes: 1_000, signal: new AbortController().signal };

describe('downloadBytes', () => {
  it('returns the body after following the redirect to storage', async () => {
    const fetchImpl = respondWith(redirectedTo(SIGNED, chunked(100, 3)));
    const bytes = await downloadBytes(URL_, { ...OPTIONS, fetch: fetchImpl });
    expect(bytes).toHaveLength(300);
    expect(bytes[0]).toBe(1);
    expect(bytes[299]).toBe(3);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ redirect: 'follow', cache: 'no-store' });
  });

  it('accepts a body of exactly the size allowed, and refuses one byte more', async () => {
    const exact = respondWith(new Response(chunked(500, 2)));
    expect(await downloadBytes(URL_, { ...OPTIONS, fetch: exact })).toHaveLength(1_000);
    const over = respondWith(new Response(chunked(1_001, 1)));
    expect(await problemOf(downloadBytes(URL_, { ...OPTIONS, fetch: over }))).toBe('too_large');
  });

  it('refuses a body that declares a length over the limit without reading it', async () => {
    const fetchImpl = respondWith(new Response('x', { headers: { 'content-length': '5000' } }));
    expect(await problemOf(downloadBytes(URL_, { ...OPTIONS, fetch: fetchImpl }))).toBe(
      'too_large',
    );
  });

  it('refuses an HTTP error, and keeps the URL out of the message', async () => {
    const fetchImpl = respondWith(redirectedTo(SIGNED, 'Access Denied', { status: 403 }));
    const error: unknown = await downloadBytes(URL_, { ...OPTIONS, fetch: fetchImpl }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(DownloadError);
    expect(String(error)).toBe('DownloadError: download status: HTTP 403');
  });

  it('refuses a redirect that leaves HTTPS', async () => {
    const fetchImpl = respondWith(redirectedTo('http://example.com/SDN.XML', 'data'));
    expect(await problemOf(downloadBytes(URL_, { ...OPTIONS, fetch: fetchImpl }))).toBe(
      'not_https',
    );
  });

  it('names a network failure by its class, never its message', async () => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.reject(new TypeError(`fetch failed for ${SIGNED}`)),
    );
    const error: unknown = await downloadBytes(URL_, { ...OPTIONS, fetch: fetchImpl }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ problem: 'network' });
    expect(String(error)).not.toContain('Token');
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
    const work = downloadBytes(URL_, { ...OPTIONS, signal: timer.signal, fetch: fetchImpl });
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
    const work = downloadBytes(URL_, {
      ...OPTIONS,
      signal: timer.signal,
      fetch: respondWith(new Response(body)),
    });
    timer.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    expect(await problemOf(work)).toBe('timeout');
  });
});
