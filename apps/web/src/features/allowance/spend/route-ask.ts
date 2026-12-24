import { TRADE_EXCLUDED_DEXES, TRADE_MAX_ACCOUNTS } from '@voxsol/allowance';
import { TOKENS } from '@voxsol/intents/tokens';
import type { BuildRequest } from '@voxsol/solana/jupiter';
import type { RouteRequest } from './route-schema';

/**
 * How far the price may move between the quote and the landing, in basis
 * points. What a route is sure of has to clear the browser's own bound on it
 * (swap/bounds.ts), so this is never left to Jupiter's default of 50: between
 * the two dollar tokens the bound is 30, and every quote was refused until
 * 24 Dec 2026. Those two hardly move in the half minute a quote lives.
 */
export const SOL_SLIPPAGE_BPS = 50;
export const DOLLAR_SLIPPAGE_BPS = 10;

/**
 * The build query. No platform fee, no payer, and no tip: those keys are
 * absent, not set to zero. Extra names are added to the compiled three.
 */
export function routeAsk(input: RouteRequest): BuildRequest {
  const excludeDexes: string[] = [...TRADE_EXCLUDED_DEXES];
  for (const name of input.exclude ?? []) {
    if (!excludeDexes.includes(name)) excludeDexes.push(name);
  }
  const withSol = [input.inputMint, input.outputMint].some((mint) => mint === TOKENS.SOL.mint);
  return {
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    amount: BigInt(input.amount),
    taker: input.taker,
    slippageBps: withSol ? SOL_SLIPPAGE_BPS : DOLLAR_SLIPPAGE_BPS,
    maxAccounts: TRADE_MAX_ACCOUNTS,
    wrapAndUnwrapSol: false,
    excludeDexes,
  };
}
