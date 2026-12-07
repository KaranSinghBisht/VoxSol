import 'server-only';
import { DownloadError, discardBody, readCapped, transportError } from './read-body';

export { DownloadError, type DownloadProblem } from './read-body';

/** `fetch`, or a stand-in for it in tests. */
export type Fetch = typeof fetch;

export interface DownloadOptions {
  readonly fetch: Fetch;
  /**
   * Hosts the download may touch, matched exactly or as a parent domain
   * ("example.com" allows "a.example.com"). Checked before the first
   * request and again before following a redirect.
   */
  readonly allowedHosts: readonly string[];
  /** The body is refused once it passes this many bytes. */
  readonly maxBytes: number;
  /** Ends the download, body included: AbortSignal.timeout(...) in production. */
  readonly signal: AbortSignal;
}

/** What the server said about the file, so a replay of an old one can be noticed. */
export interface DownloadStamp {
  /** The Last-Modified header as an ISO date, or null when absent or unreadable. */
  readonly lastModified: string | null;
  /** The ETag header, or null when absent or not a plain quoted tag. */
  readonly etag: string | null;
}

export interface Downloaded extends DownloadStamp {
  readonly bytes: Uint8Array;
}

/**
 * The body of a GET, as bytes. Redirects are followed by hand, and only
 * one: OFAC's service answers with a redirect to its own signed storage, so
 * the next address must be HTTPS on an allowed host, and the storage must
 * answer directly. Anything else is refused before it is fetched.
 */
export async function downloadBytes(url: string, options: DownloadOptions): Promise<Downloaded> {
  const first = await request(allowedUrl(url, options.allowedHosts), options);
  let response = first;
  if (isRedirect(first.status)) {
    discardBody(first.body);
    const next = allowedUrl(first.headers.get('location') ?? '', options.allowedHosts, url);
    response = await request(next, options);
    if (isRedirect(response.status)) {
      discardBody(response.body);
      throw new DownloadError('redirect_refused', 'second redirect');
    }
  }
  if (!response.ok) {
    discardBody(response.body);
    throw new DownloadError('status', `HTTP ${String(response.status)}`);
  }
  const bytes = await readCapped(response, options.maxBytes);
  return { bytes, ...stampOf(response.headers) };
}

async function request(url: URL, options: DownloadOptions): Promise<Response> {
  try {
    return await options.fetch(url, {
      cache: 'no-store',
      redirect: 'manual',
      signal: options.signal,
    });
  } catch (error) {
    throw transportError(error);
  }
}

/** `location`, resolved against `base`, if it is HTTPS on an allowed host on the default port. */
function allowedUrl(location: string, allowedHosts: readonly string[], base?: string): URL {
  // An empty Location would resolve to the page itself: a loop, not a download.
  if (location.trim() === '') throw new DownloadError('redirect_refused', 'no location');
  let url: URL;
  try {
    url = new URL(location, base);
  } catch {
    throw new DownloadError('redirect_refused', 'not a URL');
  }
  const host = url.hostname.toLowerCase();
  const hostAllowed = allowedHosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
  const plain = url.username === '' && url.password === '' && url.port === '';
  if (url.protocol !== 'https:' || !hostAllowed || !plain) {
    throw new DownloadError('redirect_refused', 'host or scheme not allowed');
  }
  return url;
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

/** A plain strong or weak entity tag: quoted, printable, no inner quotes. */
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]{1,128}"$/;

function stampOf(headers: Headers): DownloadStamp {
  const modified = Date.parse(headers.get('last-modified') ?? '');
  const etag = headers.get('etag') ?? '';
  return {
    lastModified: Number.isNaN(modified) ? null : new Date(modified).toISOString(),
    etag: ETAG.test(etag) ? etag : null,
  };
}
