/**
 * Answers in the shapes PublicNode gave on 7 Dec 2026 (scripts/rpc-shape.ts:
 * every field it printed, in its order), filled with made-up values and
 * written as the raw JSON text an endpoint sends, so the integer parsing is
 * part of what the tests exercise. No value here is from mainnet.
 */

/** A raw account as getMultipleAccounts and a simulation's `accounts` send it. */
export function rawAccount(fields: {
  readonly base64: string;
  readonly lamports: string;
  readonly owner: string;
  readonly executable?: boolean;
}): string {
  return `{"data":["${fields.base64}","base64"],"executable":${String(fields.executable ?? false)},"lamports":${fields.lamports},"owner":"${fields.owner}","rentEpoch":18446744073709551615,"space":${String(fields.base64.length)}}`;
}

function context(slot: number): string {
  return `{"apiVersion":"3.0.11","slot":${String(slot)}}`;
}

export function multipleAccountsAnswer(id: number, slot: number, accounts: string[]): string {
  return `{"jsonrpc":"2.0","result":{"context":${context(slot)},"value":[${accounts.join(',')}]},"id":${String(id)}}`;
}

export function latestBlockhashAnswer(id: number, blockhash: string): string {
  return `{"jsonrpc":"2.0","result":{"context":${context(381_000_000)},"value":{"blockhash":"${blockhash}","lastValidBlockHeight":359000150}},"id":${String(id)}}`;
}

/** A successful simulation, with the optional cross-check fields newer nodes send. */
export function simulationAnswer(id: number, accounts: string[], fee = 5000): string {
  const value = [
    `"accounts":[${accounts.join(',')}]`,
    '"err":null',
    `"fee":${String(fee)}`,
    '"innerInstructions":null',
    '"loadedAccountsDataSize":413',
    '"loadedAddresses":{"readonly":[],"writable":[]}',
    '"logs":["Program 11111111111111111111111111111111 invoke [1]","Program 11111111111111111111111111111111 success"]',
    '"postBalances":[2000000000,1000000,1]',
    '"postTokenBalances":[]',
    '"preBalances":[2001005000,0,1]',
    '"preTokenBalances":[]',
    '"replacementBlockhash":null',
    '"returnData":null',
    '"unitsConsumed":150',
  ].join(',');
  return `{"jsonrpc":"2.0","result":{"context":${context(381_000_002)},"value":{${value}}},"id":${String(id)}}`;
}

export function errorAnswer(id: number): string {
  return `{"jsonrpc":"2.0","error":{"code":-32602,"message":"Invalid params"},"id":${String(id)}}`;
}

/** A node that hasn't reached the slot it was asked to be at, as Helius's and PublicNode's say it. */
export function behindAnswer(id: number): string {
  return `{"jsonrpc":"2.0","error":{"code":-32016,"message":"Minimum context slot has not been reached"},"id":${String(id)}}`;
}

/** getAccountInfo's answer: one account (raw JSON) or null, at a slot. */
export function accountInfoAnswer(id: number, slot: number, account: string): string {
  return `{"jsonrpc":"2.0","result":{"context":${context(slot)},"value":${account}},"id":${String(id)}}`;
}

/** getRecentPerformanceSamples' answer: an array of raw sample objects. */
export function performanceSamplesAnswer(id: number, samples: string[]): string {
  return `{"jsonrpc":"2.0","result":[${samples.join(',')}],"id":${String(id)}}`;
}

/** getMinimumBalanceForRentExemption's answer: a lamports value as written. */
export function rentExemptionAnswer(id: number, lamports: string): string {
  return `{"jsonrpc":"2.0","result":${lamports},"id":${String(id)}}`;
}

/** sendTransaction's answer: a base58 signature. */
export function sendTransactionAnswer(id: number, signature: string): string {
  return `{"jsonrpc":"2.0","result":"${signature}","id":${String(id)}}`;
}

export interface FetchCall {
  readonly url: string;
  readonly body: { readonly id: number; readonly method: string; readonly params: unknown[] };
  readonly init: RequestInit;
}

/** What a fake endpoint does with one request: answer with text and a status, or fail. */
export type FakeReply =
  | {
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly text: (id: number) => string;
    }
  | 'network-error'
  | 'hang';

/**
 * A fetch stand-in that answers each request with the next reply in order
 * and records what was asked. 'hang' never answers until the request's
 * signal aborts, as a stalled endpoint would.
 */
export function fakeFetch(replies: readonly FakeReply[]) {
  const calls: FetchCall[] = [];
  let next = 0;
  // The transport always posts a string body to a string URL.
  const fetch = (input: string, init: RequestInit & { body: string }): Promise<Response> => {
    const body = JSON.parse(init.body) as FetchCall['body'];
    calls.push({ url: input, body, init });
    const reply = replies[next++];
    if (reply === undefined) return Promise.reject(new Error('no reply scripted'));
    if (reply === 'network-error') return Promise.reject(new TypeError('Failed to fetch'));
    if (reply === 'hang') return hangUntilAborted(init.signal ?? null);
    const answer = { status: reply.status ?? 200, headers: reply.headers ?? {} };
    return Promise.resolve(new Response(reply.text(body.id), answer));
  };
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

function hangUntilAborted(signal: AbortSignal | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  });
}
