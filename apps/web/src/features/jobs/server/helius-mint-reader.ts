import 'server-only';
import * as z from 'zod';
import { callRpc, type HeliusOptions } from '@/features/portfolio/server/helius';
import type { MintReader } from '@/features/token-policy/check-facts';

/** getAccountInfo's result; `value` is the account, or null, which check-facts.ts reads. */
const AccountInfo = z.object({ value: z.unknown() });

/**
 * Reads a mint account with getAccountInfo (jsonParsed, finalized, as the
 * recorded facts were read) through the portfolio's Helius client, and
 * returns its `value`, for checkTokenFacts. Throws an UpstreamError on any
 * failure, which the check counts as unreadable.
 */
export function heliusMintReader(options: HeliusOptions): MintReader {
  return async (mint) => {
    const params = [mint, { encoding: 'jsonParsed', commitment: 'finalized' }];
    return (await callRpc(options, 'getAccountInfo', params, AccountInfo)).value;
  };
}
