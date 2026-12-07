// scripts/rpc-shape.ts imports this file under plain Node: only packages and
// relative imports with their extension.
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from './json.ts';
import { METHODS, envelopeSchema, type RpcMethod, type RpcResult } from './rpc-schemas.ts';
import { readCapped } from './read-capped.ts';

/**
 * Why the browser's RPC gave no usable answer. A fixed list, so the UI can
 * translate each and a log can carry it as a code:
 * - unreachable: no endpoint answered (a network failure or a timeout on
 *   every one, or none configured);
 * - refused: an endpoint answered with an HTTP error or a JSON-RPC error;
 * - malformed: an endpoint answered with something that isn't the answer
 *   asked for.
 */
export const CHAIN_FAILURES = ['unreachable', 'refused', 'malformed'] as const;
export type ChainFailure = (typeof CHAIN_FAILURES)[number];

export type ChainResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ChainFailure };

/** How long one endpoint has to answer, body included, before the next is tried. */
export const RPC_TIMEOUT_MS = 8_000;
/** The largest answer read: a simulation with its accounts is far smaller. */
export const MAX_RPC_RESPONSE_BYTES = 4 * 1024 * 1024;

export interface JsonRpcDeps {
  /** `fetch`, or a stand-in in tests. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** One endpoint's attempt: an answer to judge, or a reason to try the next one. */
type Attempt = { readonly kind: 'answered'; readonly result: ChainResult<unknown> } | 'move-on';

let nextId = 1;

async function askOnce(url: string, body: string, id: number, deps: JsonRpcDeps): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, deps.timeoutMs ?? RPC_TIMEOUT_MS);
  try {
    const response = await (deps.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
    if (!response.ok) {
      // An HTTP error is the endpoint's answer: a rate limit, a refused origin, a fault.
      await response.body?.cancel().catch(() => undefined);
      return { kind: 'answered', result: { ok: false, failure: 'refused' } };
    }
    const text = await readCapped(response, MAX_RPC_RESPONSE_BYTES);
    if (text === null) return { kind: 'answered', result: { ok: false, failure: 'malformed' } };
    return { kind: 'answered', result: judge(text, id) };
  } catch {
    // A network failure, a redirect, or this endpoint's time running out
    // (the abort): the next endpoint may answer. That includes a body that
    // stalls after the headers, which counts as a network failure: every
    // endpoint comes from the compiled allowlist (endpoints.ts), so moving on
    // can't reach a node nobody reviewed. Nothing is logged here: a fetch
    // error can quote the URL, and a configured URL may carry a key.
    return 'move-on';
  } finally {
    clearTimeout(timer);
  }
}

/** What an endpoint's 200 answer says: the result, its own refusal, or nothing usable. */
function judge(text: string, id: number): ChainResult<unknown> {
  let envelope;
  try {
    envelope = envelopeSchema.parse(parseJsonWithBigInts(text));
  } catch {
    return { ok: false, failure: 'malformed' };
  }
  if ('error' in envelope) return { ok: false, failure: 'refused' };
  if (envelope.id !== BigInt(id)) return { ok: false, failure: 'malformed' };
  return { ok: true, value: envelope.result };
}

/**
 * Calls `method` on the first endpoint that answers. Every answer is final,
 * a refusal included: trying elsewhere after a refusal would let a caller
 * shop for a node that says yes. Only a network failure or a timeout moves
 * on to the next endpoint, and when none answers the call fails closed as
 * `unreachable`. A result is validated against the method's schema before
 * it is returned. Nothing an endpoint does makes it throw; only a bigint
 * parameter beyond 2^53, which no caller passes, does.
 */
export async function callRpc<M extends RpcMethod>(
  urls: readonly string[],
  method: M,
  params: readonly unknown[],
  deps: JsonRpcDeps = {},
): Promise<ChainResult<RpcResult<M>>> {
  const answer = await callRpcFrom(urls, method, params, deps);
  return answer.ok ? { ok: true, value: answer.value.result } : answer;
}

/** A validated result, and the endpoint (its URL, as configured) that gave it. */
export interface SourcedResult<T> {
  readonly result: T;
  readonly source: string;
}

/**
 * callRpc, saying which endpoint answered: for reads whose meaning depends
 * on the node, such as how far back its history goes (endpoints.ts), or
 * that must come from one node together.
 */
export async function callRpcFrom<M extends RpcMethod>(
  urls: readonly string[],
  method: M,
  params: readonly unknown[],
  deps: JsonRpcDeps = {},
): Promise<ChainResult<SourcedResult<RpcResult<M>>>> {
  const id = nextId++;
  const body = stringifyJsonWithBigInts({ jsonrpc: '2.0', id, method, params });
  for (const url of urls) {
    const attempt = await askOnce(url, body, id, deps);
    if (attempt === 'move-on') continue;
    if (!attempt.result.ok) return attempt.result;
    try {
      const result = METHODS[method].parse(attempt.result.value, params) as RpcResult<M>;
      return { ok: true, value: { result, source: url } };
    } catch {
      return { ok: false, failure: 'malformed' };
    }
  }
  return { ok: false, failure: 'unreachable' };
}
