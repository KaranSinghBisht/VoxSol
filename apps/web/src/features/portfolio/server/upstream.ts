import 'server-only';
import type { z } from 'zod';

export type UpstreamSource = 'helius' | 'jupiter' | 'frankfurter';

/**
 * - timeout: no answer within UPSTREAM_TIMEOUT_MS
 * - network: the request never got an HTTP answer
 * - status: an HTTP status outside 200 to 299
 * - body: the body couldn't be read as JSON
 * - shape: the JSON wasn't the shape we expect
 * - rpc: a JSON-RPC error
 */
export type UpstreamFailure = 'timeout' | 'network' | 'status' | 'body' | 'shape' | 'rpc';

/** Every upstream call gives up after 8 seconds. */
export const UPSTREAM_TIMEOUT_MS = 8000;

/** Enough of an error to diagnose it in the logs. */
const MAX_DETAIL_LENGTH = 300;

/**
 * A backstop: no request URL carries a key (Helius and Jupiter both take
 * theirs in a header), but a key-bearing URL quoted anywhere is redacted too.
 */
const API_KEY_PARAM = /api-key=[^&#\s"'<>]*/gi;
/** Helius keys are UUIDs: none may reach a log line, whatever quotes it. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Removes anything in `text` that could be an API key. Every logged upstream detail goes through it. */
export function redactSecrets(text: string): string {
  return text.replace(API_KEY_PARAM, 'api-key=[redacted]').replace(UUID, '[redacted]');
}

/**
 * An upstream call failed. The message is made only from the source, the
 * kind of failure and a redacted, shortened detail: never a URL, a key, a
 * wallet address or a response body, so it is safe to log.
 *
 * Every caller builds `detail` from its own fixed words, names and numbers,
 * never from text the upstream sent, property names included. The redaction
 * here is only a backstop.
 */
export class UpstreamError extends Error {
  override readonly name = 'UpstreamError';
  readonly source: UpstreamSource;
  readonly failure: UpstreamFailure;

  constructor(source: UpstreamSource, failure: UpstreamFailure, detail: string) {
    super(`${source} ${failure}: ${redactSecrets(detail).slice(0, MAX_DETAIL_LENGTH)}`);
    this.source = source;
    this.failure = failure;
  }
}

/** `fetch`, or a stand-in for it in tests. */
export type Fetch = typeof fetch;

/**
 * Fetches JSON with a timeout. Every failure, from the network to a body
 * that isn't JSON, becomes an UpstreamError; the original error is not kept,
 * because its message or cause may quote the URL, or the body.
 */
export async function fetchJson(
  source: UpstreamSource,
  url: URL,
  init: RequestInit,
  fetchImpl: Fetch = fetch,
): Promise<unknown> {
  let response: Response;
  try {
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    response = await fetchImpl(url, { ...init, cache: 'no-store', signal });
  } catch (error) {
    throw new UpstreamError(source, isTimeout(error) ? 'timeout' : 'network', describe(error));
  }
  if (!response.ok) {
    discardBody(response);
    // The status code alone: a number, never the status text or the body.
    throw new UpstreamError(source, 'status', `HTTP ${String(response.status)}`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw bodyFailure(source, error);
  }
}

/**
 * A body that couldn't be read, as a fixed category and nothing else. The
 * parser's own message must never reach a log: a SyntaxError quotes the
 * start of the body, which can be anything the upstream sent.
 */
function bodyFailure(source: UpstreamSource, error: unknown): UpstreamError {
  if (isTimeout(error)) return new UpstreamError(source, 'timeout', 'reading the body');
  const what = error instanceof SyntaxError ? 'not JSON' : 'unreadable';
  return new UpstreamError(source, 'body', what);
}

/**
 * The data if it matches the schema; otherwise a 'shape' error naming the
 * first problem by zod's issue code and where it was, such as
 * "*.0.* (depth 3): invalid_type".
 *
 * Every property name in that path is written as `*`. Under a record, such
 * as Jupiter's price map or Frankfurter's rate table, a property name is
 * whatever the provider sent, so none may reach a log. Array indexes are
 * kept: they are positions, not text. The issue code is zod's own word.
 */
export function parseShape<T>(source: UpstreamSource, schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue === undefined ? '(root)' : describePath(issue.path);
  throw new UpstreamError(source, 'shape', `${where}: ${issue?.code ?? 'invalid'}`);
}

function describePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  const masked = path.map((segment) => (typeof segment === 'number' ? String(segment) : '*'));
  return `${masked.join('.')} (depth ${String(path.length)})`;
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError';
}

/** An error class name, such as TypeError: letters and digits only. */
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** A system error code, such as ECONNRESET or UND_ERR_SOCKET. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * An error's class name, for a log line. Classes set their own names, but
 * anything that isn't a plain identifier is logged as "Error" instead.
 */
export function errorName(error: Error): string {
  return ERROR_NAME.test(error.name) ? error.name : 'Error';
}

/**
 * "TypeError (ECONNRESET)": the error's class name and its cause's system
 * error code, each only when it has the shape of one. The message is left
 * out: fetch's own is always "fetch failed", and anything else that rejects
 * could quote a URL, a header or text it received.
 */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'non-error thrown';
  const cause: unknown = error.cause;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  const suffix = typeof code === 'string' && ERROR_CODE.test(code) ? ` (${code})` : '';
  return `${errorName(error)}${suffix}`;
}

/** Frees the connection an unread error body holds. */
function discardBody(response: Response): void {
  response.body?.cancel().catch(() => {
    // Nothing to do: the connection is released when the response is collected.
  });
}
