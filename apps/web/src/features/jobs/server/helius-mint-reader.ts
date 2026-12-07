import 'server-only';
import { z } from 'zod';
import {
  fetchJson,
  parseShape,
  UpstreamError,
  type Fetch,
} from '@/features/portfolio/server/upstream';
import type { MintReader } from '@/features/token-policy/check-facts';

/**
 * Helius mainnet RPC, as the portfolio reads it (portfolio/server/helius.ts):
 * the key in the `x-api-key` header, never in the URL, and every call
 * through upstream.ts, so a failure is a fixed UpstreamError and nothing
 * the server sent reaches a log.
 */
const HELIUS_MAINNET_RPC = 'https://mainnet.helius-rpc.com/';

/** A JSON-RPC answer: a result or an error, whose code alone is kept. */
const RpcEnvelope = z.object({
  jsonrpc: z.literal('2.0'),
  result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

/** getAccountInfo's result; `value` is the account, or null, which check-facts.ts reads. */
const AccountInfo = z.object({ value: z.unknown() });

export interface HeliusMintReaderOptions {
  /** HELIUS_API_KEY. */
  readonly apiKey: string;
  readonly fetch?: Fetch;
}

/**
 * Reads a mint account with getAccountInfo (jsonParsed, finalized, as the
 * recorded facts were read) and returns its `value`, for checkTokenFacts.
 * Throws an UpstreamError on any failure, which the check counts as
 * unreadable.
 */
export function heliusMintReader(options: HeliusMintReaderOptions): MintReader {
  return async (mint) => {
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': options.apiKey },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getAccountInfo',
        params: [mint, { encoding: 'jsonParsed', commitment: 'finalized' }],
      }),
    };
    const url = new URL(HELIUS_MAINNET_RPC);
    const answer = await fetchJson('helius', url, init, options.fetch);
    const envelope = parseShape('helius', RpcEnvelope, answer);
    if (envelope.error !== undefined) {
      throw new UpstreamError('helius', 'rpc', 'getAccountInfo error');
    }
    return parseShape('helius', AccountInfo, envelope.result).value;
  };
}
