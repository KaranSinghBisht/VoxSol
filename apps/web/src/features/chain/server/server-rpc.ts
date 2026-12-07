import 'server-only';
import { z } from 'zod';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../json';
import { readCapped } from '../read-capped';
import { METHODS, type RpcMethod, type RpcResult } from '../rpc-schemas';

/**
 * The server's own Solana RPC: Helius mainnet, the endpoint the portfolio
 * reads balances from (features/portfolio/server/helius.ts). The key
 * travels in the `x-api-key` header, never in the URL, which Next.js
 * records in its tracing spans.
 */
export const SERVER_RPC_URL = 'https://mainnet.helius-rpc.com/';

/** How long one call may take, body included. */
export const SERVER_RPC_TIMEOUT_MS = 8_000;
/** The largest answer read: a simulation with its accounts is far smaller. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

/**
 * Why a call gave no usable answer: no HTTP answer in time (unreachable),
 * an HTTP or JSON-RPC error (refused), or not the answer asked for
 * (malformed). The message names the method and this word only: never
 * the URL, the key, or anything the provider sent.
 */
export type ServerRpcFailure = 'unreachable' | 'refused' | 'malformed';

export class ServerRpcError extends Error {
  override readonly name = 'ServerRpcError';
  readonly failure: ServerRpcFailure;

  constructor(failure: ServerRpcFailure, method: string) {
    super(`The server's Solana RPC gave no usable answer to ${method} (${failure}).`);
    this.failure = failure;
  }
}

export interface ServerRpcOptions {
  /** HELIUS_API_KEY. */
  readonly apiKey: string;
  /** Stops a read when the request that needs it ends (UserCall.signal). */
  readonly signal?: AbortSignal;
  /** `fetch`, or a stand-in in tests. */
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** A JSON-RPC answer: its result, or its error's code and data. The error's message is never kept. */
export type RpcAnswer =
  | { readonly kind: 'result'; readonly result: unknown }
  | { readonly kind: 'error'; readonly code: bigint; readonly data: unknown };

const ResultEnvelope = z.object({ jsonrpc: z.literal('2.0'), id: z.bigint(), result: z.unknown() });
const ErrorEnvelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.bigint().nullable(),
  error: z.object({ code: z.bigint(), data: z.unknown().optional() }),
});

let nextId = 1;

function parsed(text: string): unknown {
  try {
    return parseJsonWithBigInts(text);
  } catch {
    return null;
  }
}

/** The answer in `text`: an error, or the result of request `id` (which may be null). */
function judge(text: string, id: number, method: string): RpcAnswer {
  const body = parsed(text);
  const isObject = typeof body === 'object' && body !== null;
  if (isObject && Object.hasOwn(body, 'error')) {
    const error = ErrorEnvelope.safeParse(body);
    if (!error.success) throw new ServerRpcError('malformed', method);
    return { kind: 'error', code: error.data.error.code, data: error.data.error.data };
  }
  const result = ResultEnvelope.safeParse(body);
  if (!isObject || !Object.hasOwn(body, 'result') || !result.success) {
    throw new ServerRpcError('malformed', method);
  }
  if (result.data.id !== BigInt(id)) throw new ServerRpcError('malformed', method);
  return { kind: 'result', result: result.data.result };
}

async function fetchOnce(
  options: ServerRpcOptions,
  body: string,
  method: string,
): Promise<Response> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? SERVER_RPC_TIMEOUT_MS);
  const signal =
    options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);
  try {
    return await (options.fetch ?? fetch)(SERVER_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': options.apiKey },
      body,
      signal,
      cache: 'no-store',
      redirect: 'error',
    });
  } catch {
    // A network failure, a redirect, or the time running out. The fetch
    // error is dropped: its message can quote the request.
    throw new ServerRpcError('unreachable', method);
  }
}

/**
 * Posts one JSON-RPC call to the server's RPC, once: no retry here and no
 * second provider, so a write that may have reached the node is never
 * sent anywhere else. Throws a ServerRpcError for anything but an HTTP 200
 * whose body is a JSON-RPC answer to this request.
 */
export async function postRpc(
  options: ServerRpcOptions,
  method: string,
  params: readonly unknown[],
): Promise<RpcAnswer> {
  const id = nextId++;
  const body = stringifyJsonWithBigInts({ jsonrpc: '2.0', id, method, params });
  const response = await fetchOnce(options, body, method);
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new ServerRpcError('refused', method);
  }
  let text: string | null;
  try {
    text = await readCapped(response, MAX_RESPONSE_BYTES);
  } catch {
    throw new ServerRpcError('unreachable', method);
  }
  if (text === null) throw new ServerRpcError('malformed', method);
  return judge(text, id, method);
}

/**
 * One read, its result validated against the method's schema (the same
 * schemas the browser's connection uses, rpc-schemas.ts). A JSON-RPC
 * error is `refused`; a result of the wrong shape is `malformed`.
 */
export async function callServerRpc<M extends RpcMethod>(
  options: ServerRpcOptions,
  method: M,
  params: readonly unknown[],
): Promise<RpcResult<M>> {
  const answer = await postRpc(options, method, params);
  if (answer.kind === 'error') throw new ServerRpcError('refused', method);
  try {
    return METHODS[method].parse(answer.result, params) as RpcResult<M>;
  } catch {
    throw new ServerRpcError('malformed', method);
  }
}
