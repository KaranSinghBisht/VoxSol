import { buildQuery, BuildResponse, summarizeBuild, type Build, type BuildRequest } from './build';
import type { Clock } from './clock';
import { JupiterError, parseShape } from './errors';
import {
  classifyExecute,
  unansweredOutcome,
  type ExecuteContext,
  type ExecuteOutcome,
} from './execute-outcome';
import { createSubmittedOrders, prepareExecution, type ExecuteRequest } from './execute-request';
import { summarizeOrder, type Order } from './order-facts';
import { orderQuery, type OrderRequest } from './order-request';
import { OrderResponse } from './order-schema';
import {
  createRateLimiter,
  resetMs,
  retryAtFromHeaders,
  windowExhausted,
  type RateLimiter,
} from './rate-limit';
import { send, type RawResponse, type SendOptions, type Transport } from './transport';

/** Swap API V2. The key goes in the `x-api-key` header, never in the URL. */
export const JUPITER_SWAP_BASE_URL = 'https://api.jup.ag/swap/v2';

/** /order and /build give up after 8 seconds, like every other upstream call. */
export const QUOTE_TIMEOUT_MS = 8000;

/**
 * /execute waits while Jupiter lands and confirms the transaction, which can
 * take until the blockhash expires. Past this, the outcome is 'unknown'.
 */
export const EXECUTE_TIMEOUT_MS = 60_000;

export interface JupiterClientOptions {
  /** `fetch`, the web app's wrapper around it, or a fake in tests. */
  readonly transport: Transport;
  /** JUPITER_API_KEY, read from the server environment by the caller. */
  readonly apiKey: string;
  readonly clock: Clock;
  /** Share one limiter across every client and call that uses the same key. */
  readonly limiter?: RateLimiter;
  readonly timeoutMs?: number;
  readonly executeTimeoutMs?: number;
}

export interface JupiterClient {
  /** A quote and an unsigned transaction for the taker. Throws JupiterError. */
  order(request: OrderRequest): Promise<Order>;
  /**
   * Hands a signed order to Jupiter to land, once. Throws JupiterError only
   * before anything is sent; afterwards every answer, or none, is an outcome.
   * Never retried: see the README before calling it again for any order.
   */
  execute(request: ExecuteRequest): Promise<ExecuteOutcome>;
  /** Raw Metis instructions for a transaction the caller assembles. Throws JupiterError. */
  build(request: BuildRequest): Promise<Build>;
}

/** Printable ASCII without spaces, so the key can't break the header it travels in. */
const API_KEY = /^[\x21-\x7e]{1,512}$/;

/** Creates a server-side client. Throws if called in a browser. */
export function createJupiterClient(options: JupiterClientOptions): JupiterClient {
  if ('document' in globalThis) {
    throw new JupiterError('invalid_request', { detail: 'server only' });
  }
  if (!API_KEY.test(options.apiKey)) {
    throw new JupiterError('invalid_request', { detail: 'malformed API key' });
  }
  const { clock } = options;
  const limiter = options.limiter ?? createRateLimiter({ clock });
  const quote: Quoting = {
    headers: { accept: 'application/json', 'x-api-key': options.apiKey },
    limiter,
    send: { transport: options.transport, clock, timeoutMs: options.timeoutMs ?? QUOTE_TIMEOUT_MS },
  };
  const submitted = createSubmittedOrders();
  const executeSend: SendOptions = {
    transport: options.transport,
    clock,
    timeoutMs: options.executeTimeoutMs ?? EXECUTE_TIMEOUT_MS,
  };
  return {
    async order(request) {
      const body = await getJson(quote, '/order', orderQuery(request));
      return summarizeOrder(parseShape(OrderResponse, body), request, clock.now());
    },
    async build(request) {
      const body = await getJson(quote, '/build', buildQuery(request));
      return summarizeBuild(parseShape(BuildResponse, body), request, clock.now());
    },
    async execute(request) {
      const prepared = prepareExecution(request);
      const { requestId } = prepared.context;
      if (!submitted.claim(requestId)) {
        throw new JupiterError('already_submitted', { detail: 'one execute per order' });
      }
      const headers = { ...quote.headers, 'content-type': 'application/json' };
      const outcome = await postExecute(prepared.body, headers, executeSend, prepared.context);
      // The gateway refused before /execute saw it: the same signed bytes may be sent again.
      if (outcome.kind === 'not_sent') submitted.release(requestId);
      return outcome;
    },
  };
}

interface Quoting {
  readonly headers: Readonly<Record<string, string>>;
  readonly limiter: RateLimiter;
  readonly send: SendOptions;
}

/** One GET through the shared limiter. No retries: a 429 pauses the limiter and throws. */
async function getJson(quoting: Quoting, path: string, query: string): Promise<unknown> {
  await quoting.limiter.acquire();
  const url = `${JUPITER_SWAP_BASE_URL}${path}?${query}`;
  const raw = await send(url, { method: 'GET', headers: quoting.headers }, quoting.send);
  return readAnswer(raw, quoting.limiter, quoting.send.clock.now());
}

function readAnswer(raw: RawResponse, limiter: RateLimiter, nowMs: number): unknown {
  if (raw.status === 429) {
    const retryAtMs = retryAtFromHeaders(raw.headers, nowMs);
    limiter.pauseUntil(retryAtMs);
    throw new JupiterError('rate_limited', { detail: 'HTTP 429', retryAtMs });
  }
  const status = `HTTP ${String(raw.status)}`;
  if (raw.status === 401 || raw.status === 403) {
    throw new JupiterError('unauthorized', { detail: status });
  }
  if (raw.status < 200 || raw.status > 299) throw new JupiterError('status', { detail: status });
  const reset = windowExhausted(raw.headers) ? resetMs(raw.headers) : null;
  if (reset !== null) limiter.pauseUntil(reset);
  if (raw.bodyProblem !== null) throw new JupiterError('body', { detail: 'not JSON' });
  return raw.body;
}

async function postExecute(
  body: string,
  headers: Readonly<Record<string, string>>,
  options: SendOptions,
  context: ExecuteContext,
): Promise<ExecuteOutcome> {
  const url = `${JUPITER_SWAP_BASE_URL}/execute`;
  let raw: RawResponse;
  try {
    raw = await send(url, { method: 'POST', headers, body }, options);
  } catch (error) {
    const code = error instanceof JupiterError ? error.code : 'network';
    const reason = code === 'timeout' ? 'timeout' : code === 'body' ? 'unreadable' : 'network';
    return unansweredOutcome(reason, context);
  }
  return classifyExecute(raw, context, options.clock.now());
}
