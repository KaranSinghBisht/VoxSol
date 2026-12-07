/// <reference types="node" />
import type { Clock } from './clock';
import { JupiterError, describeThrown } from './errors';

/** What the client hands its transport. `fetch` accepts it as it is. */
export interface TransportRequest {
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal;
  /** Next.js must never cache a quote or an execution. */
  readonly cache: 'no-store';
}

/** The part of a `fetch` Response the client reads. */
export interface TransportResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/**
 * The HTTP transport: `fetch` itself, the web app's own wrapper around it,
 * or a fake in tests. It must reject, or stop, when `signal` aborts.
 */
export type Transport = (url: string, init: TransportRequest) => Promise<TransportResponse>;

/** An HTTP answer, read in full within the deadline. */
export interface RawResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  /** The parsed JSON, or undefined when `bodyProblem` is set. */
  readonly body: unknown;
  /** Set when the body was not JSON. */
  readonly bodyProblem: 'not_json' | null;
}

export interface SendOptions {
  readonly transport: Transport;
  readonly clock: Clock;
  readonly timeoutMs: number;
}

const TIMED_OUT = Symbol('timed out');

/**
 * Sends one request and reads its whole body before `timeoutMs` passes on
 * `clock`, or throws a JupiterError: 'timeout', 'network' (no HTTP answer)
 * or 'body' (the body could not be read). Never retries. The original error
 * is not kept: its message could quote the URL or the body.
 */
export async function send(
  url: string,
  init: Omit<TransportRequest, 'signal' | 'cache'>,
  options: SendOptions,
): Promise<RawResponse> {
  const request = new AbortController();
  const timer = new AbortController();
  const deadline = options.clock
    .sleep(options.timeoutMs, timer.signal)
    .then((): typeof TIMED_OUT => TIMED_OUT);
  try {
    const signal = request.signal;
    const call = attempt(() => options.transport(url, { ...init, cache: 'no-store', signal }));
    const response = await beforeDeadline(call, deadline, request, 'network');
    const text = await beforeDeadline(
      attempt(() => response.text()),
      deadline,
      request,
      'body',
    );
    return { status: response.status, headers: response.headers, ...parseJson(text) };
  } finally {
    timer.abort();
  }
}

/** Runs `work`, turning a synchronous throw into a rejection, so every failure is mapped alike. */
function attempt<T>(work: () => Promise<T>): Promise<T> {
  try {
    return work();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error('non-error thrown'));
  }
}

async function beforeDeadline<T>(
  work: Promise<T>,
  deadline: Promise<typeof TIMED_OUT>,
  request: AbortController,
  failure: 'network' | 'body',
): Promise<T> {
  let result: T | typeof TIMED_OUT;
  try {
    result = await Promise.race([work, deadline]);
  } catch (error) {
    throw new JupiterError(failure, { detail: describeThrown(error) });
  }
  if (result !== TIMED_OUT) return result;
  request.abort();
  // The aborted call rejects later; nobody is waiting for it any more.
  work.catch(() => undefined);
  throw new JupiterError('timeout', { detail: failure === 'network' ? 'no answer' : 'reading' });
}

function parseJson(text: string): Pick<RawResponse, 'body' | 'bodyProblem'> {
  try {
    return { body: JSON.parse(text) as unknown, bodyProblem: null };
  } catch {
    // JSON.parse quotes the start of the body in its message, so it is dropped.
    return { body: undefined, bodyProblem: 'not_json' };
  }
}
