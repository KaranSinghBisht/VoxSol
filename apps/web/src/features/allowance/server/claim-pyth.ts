import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { callServerRpc, ServerRpcError } from '@/features/chain/server/server-rpc';
import {
  CLOCK_SYSVAR,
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

/** True when the submitted price and the portfolio price are each within 15% of Pyth. */
export function pairNearPyth(pair: SolPricePair, pyth: SolUsdPrice): boolean {
  return solPricesAgree(pair.price, pyth.price) && solPricesAgree(pair.portfolio, pyth.price);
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
 * SOL's dollar price from the same Pyth account the swap route reads, over
 * the server's RPC. Null when the key is missing or the feed cannot be read.
 * Callers refuse the claim rather than trust the pair in the request.
 */
export async function readServerSolUsd(env: EnvSource): Promise<SolUsdPrice | null> {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) return null;
  try {
    const result = await callServerRpc(
      { apiKey: keys.keys.helius, signal: AbortSignal.any([]) },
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
