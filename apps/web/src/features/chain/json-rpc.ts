// scripts/rpc-shape.ts imports this file under plain Node: only packages and
// relative imports with their extension.
import {
  ASK_AGAIN_PAUSES_MS,
  NODE_BEHIND,
  pause,
  SERVER_FAULTS,
  TOO_MANY_REQUESTS,
} from './ask-again.ts';
import { accountsPerRead } from './endpoints.ts';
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
  /** The wait before asking again (ask-again.ts), or a stand-in in tests. */
  readonly pause?: (ms: number) => Promise<void>;
}

/** An endpoint's answer. */
type Answered = { readonly kind: 'answered'; readonly result: ChainResult<unknown> };
/** One endpoint's attempt: its answer, "not now" (ask-again.ts), or a reason to try the next one. */
type Attempt = Answered | 'not-now' | 'move-on';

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
      // An HTTP error is the endpoint's answer, such as a refused origin or a fault.
      await response.body?.cancel().catch(() => undefined);
      if (response.status === TOO_MANY_REQUESTS || SERVER_FAULTS.has(response.status)) {
        return 'not-now';
      }
      return { kind: 'answered', result: { ok: false, failure: 'refused' } };
    }
    const text = await readCapped(response, MAX_RPC_RESPONSE_BYTES);
    if (text === null) return { kind: 'answered', result: { ok: false, failure: 'malformed' } };
    return judge(text, id);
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

/** What an endpoint's 200 answer says: the result, its own refusal, "not now", or nothing usable. */
function judge(text: string, id: number): Answered | 'not-now' {
  const failed = (failure: ChainFailure): Answered => ({
    kind: 'answered',
    result: { ok: false, failure },
  });
  let envelope;
  try {
    envelope = envelopeSchema.parse(parseJsonWithBigInts(text));
  } catch {
    return failed('malformed');
  }
  if ('error' in envelope) {
    return envelope.error.code === NODE_BEHIND ? 'not-now' : failed('refused');
  }
  if (envelope.id !== BigInt(id)) return failed('malformed');
  return { kind: 'answered', result: { ok: true, value: envelope.result } };
}

/**
 * Calls `method` on the first endpoint that answers. Every answer is final,
 * a refusal included: trying elsewhere after a refusal would let a caller
 * shop for a node that says yes. (One that only says "not now", or fails
 * with a server fault, is asked again, ask-again.ts.) Only a network failure or a timeout moves on to the
 * next endpoint, and when none answers the call fails closed as
 * `unreachable`. A result is validated against the method's schema before it
 * is returned. Nothing an endpoint does makes it throw; only a bigint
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
  for (const url of urls) {
    const answer = await askEndpoint(url, method, params, deps);
    if (answer === 'move-on') continue;
    return answer.ok ? { ok: true, value: { result: answer.value, source: url } } : answer;
  }
  return { ok: false, failure: 'unreachable' };
}

/** One call to one endpoint, asked again while it says "not now". */
async function askPatiently(
  url: string,
  method: RpcMethod,
  params: readonly unknown[],
  deps: JsonRpcDeps,
): Promise<Answered | 'move-on'> {
  const ask = () => {
    const id = nextId++;
    const body = stringifyJsonWithBigInts({ jsonrpc: '2.0', id, method, params });
    return askOnce(url, body, id, deps);
  };
  let attempt = await ask();
  for (const ms of ASK_AGAIN_PAUSES_MS) {
    if (attempt !== 'not-now') break;
    await (deps.pause ?? pause)(ms);
    attempt = await ask();
  }
  if (attempt !== 'not-now') return attempt;
  return { kind: 'answered', result: { ok: false, failure: 'refused' } };
}

/** One call to one endpoint, its result validated against the method's schema. */
async function askValidated<M extends RpcMethod>(
  url: string,
  method: M,
  params: readonly unknown[],
  deps: JsonRpcDeps,
): Promise<ChainResult<RpcResult<M>> | 'move-on'> {
  const attempt = await askPatiently(url, method, params, deps);
  if (attempt === 'move-on') return 'move-on';
  if (!attempt.result.ok) return attempt.result;
  try {
    return { ok: true, value: METHODS[method].parse(attempt.result.value, params) as RpcResult<M> };
  } catch {
    return { ok: false, failure: 'malformed' };
  }
}

/** A getMultipleAccounts as the calls `url` allows: each a run of the addresses, the config with each. */
function readsFor(url: string, params: readonly unknown[]): readonly (readonly unknown[])[] {
  const [addresses, ...config] = params;
  const most = accountsPerRead(url);
  if (!Array.isArray(addresses) || addresses.length <= most) return [params];
  const starts = Array.from({ length: Math.ceil(addresses.length / most) }, (_, at) => at * most);
  return starts.map((start) => [addresses.slice(start, start + most), ...config]);
}

/**
 * One method on one endpoint. A read of more accounts than the endpoint
 * allows in a call is made in several at once and joined in order, at the
 * newest slot any of them was read at, so a simulation asked to be no older
 * than that is no older than any. One call failing fails the read.
 */
async function askEndpoint<M extends RpcMethod>(
  url: string,
  method: M,
  params: readonly unknown[],
  deps: JsonRpcDeps,
): Promise<ChainResult<RpcResult<M>> | 'move-on'> {
  const reads = method === 'getMultipleAccounts' ? readsFor(url, params) : [params];
  if (reads.length === 1) return askValidated(url, method, params, deps);
  const answers = await Promise.all(
    reads.map((read) => askValidated(url, 'getMultipleAccounts', read, deps)),
  );
  const parts: RpcResult<'getMultipleAccounts'>[] = [];
  for (const answer of answers) {
    if (answer === 'move-on' || !answer.ok) return answer;
    parts.push(answer.value);
  }
  const slots = parts.map((part) => part.context.slot);
  const slot = slots.reduce((newest, each) => (each > newest ? each : newest), 0n);
  const joined = { context: { slot }, value: parts.flatMap((part) => part.value) };
  return { ok: true, value: joined as RpcResult<M> };
}
