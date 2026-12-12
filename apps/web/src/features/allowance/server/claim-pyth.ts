import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { callServerRpc, ServerRpcError } from '@/features/chain/server/server-rpc';
import {
  CLOCK_SYSVAR,
  MAX_CONFIDENCE_BPS,
  PYTH_SOL_USD_ACCOUNT,
  readSolUsd,
  solPricesAgree,
  type OracleAccount,
  type OracleRead,
  type SolUsdPrice,
} from '@/features/chain/sol-usd-oracle';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import type { SolPricePair } from '../spend/sol-amount';

type AccountRow = { readonly owner: string; readonly data: readonly [string, 'base64'] } | null;

/**
 * True when the pair can be priced the way the server prices it. Confidence
 * wider than MAX_CONFIDENCE_BPS of the price is refused, the same test the
 * server's own Pyth read uses. Price, price plus confidence, and the
 * portfolio price must each sit within 15% of the server's Pyth price.
 * Lamports are priced at price plus confidence, so an unchecked confidence
 * can understate a rupee claim.
 */
export function pairNearPyth(pair: SolPricePair, pyth: SolUsdPrice): boolean {
  if (pair.conf * 10_000n > pair.price * MAX_CONFIDENCE_BPS) return false;
  return (
    solPricesAgree(pair.price, pyth.price) &&
    solPricesAgree(pair.price + pair.conf, pyth.price) &&
    solPricesAgree(pair.portfolio, pyth.price)
  );
}

function accountOf(row: AccountRow | undefined): OracleAccount | null {
  if (row === undefined || row === null) return null;
  return { owner: row.owner, data: row.data[0] };
}

function oracleOf(result: {
  readonly context: { readonly slot: bigint };
  readonly value: readonly AccountRow[];
}): OracleRead {
  return {
    feed: accountOf(result.value[0]),
    clock: accountOf(result.value[1]),
    contextSlot: result.context.slot,
  };
}

/**
 * The whole Pyth read, its retries included. The browser gives the claim
 * call CLAIM_DEADLINE_MS (4 seconds), token refresh and a cold start
 * included, so this read, with its longest pause, takes at most half of
 * that, or the route answers after the browser has stopped listening.
 * Helius answers it in well under 300 ms.
 */
export const CLAIM_PYTH_DEADLINE_MS = 1_000;

/**
 * SOL's dollar price from the same Pyth account the swap route reads, over
 * the server's RPC. Null when the key is missing, the feed cannot be read,
 * or CLAIM_PYTH_DEADLINE_MS passes. Callers refuse the claim rather than
 * trust the pair in the request. The route's signal is passed through so a
 * request that has ended does not keep reading, and does not go on to write
 * the claim.
 */
export async function readServerSolUsd(
  env: EnvSource,
  signal?: AbortSignal,
): Promise<SolUsdPrice | null> {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) return null;
  const deadline = AbortSignal.timeout(CLAIM_PYTH_DEADLINE_MS);
  const bounded = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
  try {
    const result = await callServerRpc(
      { apiKey: keys.keys.helius, signal: bounded, timeoutMs: CLAIM_PYTH_DEADLINE_MS },
      'getMultipleAccounts',
      [[PYTH_SOL_USD_ACCOUNT, CLOCK_SYSVAR], { encoding: 'base64', commitment: 'confirmed' }],
    );
    const reading = readSolUsd(oracleOf(result));
    return reading.ok ? reading.price : null;
  } catch (error) {
    if (error instanceof ServerRpcError) return null;
    throw error;
  }
}
