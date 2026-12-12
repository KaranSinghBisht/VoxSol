import { TRADE_EXCLUDED_DEXES, TRADE_MAX_ACCOUNTS } from '@voxsol/allowance';
import type { BuildRequest } from '@voxsol/solana/jupiter';
import type { RouteRequest } from './route-schema';

/**
 * The build query. No platform fee, no payer, and no tip: those keys are
 * absent, not set to zero. Extra names are added to the compiled three.
 */
export function routeAsk(input: RouteRequest): BuildRequest {
  const excludeDexes: string[] = [...TRADE_EXCLUDED_DEXES];
  for (const name of input.exclude ?? []) {
    if (!excludeDexes.includes(name)) excludeDexes.push(name);
  }
  return {
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amount: BigInt(input.amount),
    taker: input.taker,
    maxAccounts: TRADE_MAX_ACCOUNTS,
    wrapAndUnwrapSol: false,
    excludeDexes,
  };
}
