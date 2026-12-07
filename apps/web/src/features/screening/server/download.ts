import 'server-only';
import { describeError } from '@/observability/error-detail';

/** `fetch`, or a stand-in for it in tests. */
export type Fetch = typeof fetch;

/**
 * - timeout: no whole answer within the time allowed
 * - network: the request never got an HTTP answer
 * - status: an HTTP status outside 200 to 299
 * - not_https: a redirect led off HTTPS
 * - too_large: the body passed the size allowed
 */
export type DownloadProblem = 'timeout' | 'network' | 'status' | 'not_https' | 'too_large';

/**
 * A download failed. The message is built from fixed words, a status code
 * and an error's class name only: never the URL (OFAC redirects to a signed
 * storage URL whose query carries a token) or the body. Safe to log.
 */
export class DownloadError extends Error {
  override readonly name = 'DownloadError';
  readonly problem: DownloadProblem;

  constructor(problem: DownloadProblem, detail: string) {
    super(`download ${problem}: ${detail}`);
    this.problem = problem;
  }
}

export interface DownloadOptions {
  readonly fetch: Fetch;
  /** The body is refused once it passes this many bytes. */
  readonly maxBytes: number;
  /** Ends the download, body included: AbortSignal.timeout(...) in production. */
  readonly signal: AbortSignal;
}

/**
 * The body of a GET, as bytes. Redirects are followed, but the final address
 * must still be HTTPS. The body is read in chunks and abandoned as soon as it
 * passes `maxBytes`, so a runaway answer can't fill the function's memory.
 */
export async function downloadBytes(url: string, options: DownloadOptions): Promise<Uint8Array> {
  const { signal } = options;
  let response: Response;
  try {
    response = await options.fetch(url, { cache: 'no-store', redirect: 'follow', signal });
  } catch (error) {
    throw new DownloadError(isTimeout(error) ? 'timeout' : 'network', describeError(error));
  }
  if (!response.ok) {
    discardBody(response.body);
    throw new DownloadError('status', `HTTP ${String(response.status)}`);
  }
  if (response.url !== '' && !response.url.startsWith('https://')) {
    discardBody(response.body);
    throw new DownloadError('not_https', 'redirected off https');
  }
  return readCapped(response, options.maxBytes);
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (declared > maxBytes) {
    discardBody(response.body);
    throw new DownloadError('too_large', 'declared length');
  }
  if (response.body === null) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      total += read.value.byteLength;
      if (total > maxBytes) throw new DownloadError('too_large', 'body');
      chunks.push(read.value);
    }
  } catch (error) {
    discardBody(reader);
    if (error instanceof DownloadError) throw error;
    throw new DownloadError(isTimeout(error) ? 'timeout' : 'network', describeError(error));
  }
  return concat(chunks, total);
}

/** Frees the connection an unread body holds. */
function discardBody(body: { cancel(): Promise<void> } | null): void {
  body?.cancel().catch(() => {
    // Nothing to do: the connection is released when the response is collected.
  });
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}
