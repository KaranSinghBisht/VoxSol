import type { Address } from '@solana/kit';
import { mintOf } from '@voxsol/solana/observe';

export interface HoldingToken {
  readonly symbol: 'SOL' | 'USDC' | 'USDT';
  readonly mint: Address;
  readonly decimals: number;
}

/**
 * The three tokens an allowance holds, in the order the balances are read.
 * The mints come from the same registry the rest of VoxSol uses. SOL is the
 * wrapped SOL mint. Decimals are that mint's own.
 */
export const HOLDINGS: readonly HoldingToken[] = [
  { symbol: 'SOL', mint: mintOf('SOL'), decimals: 9 },
  { symbol: 'USDC', mint: mintOf('USDC'), decimals: 6 },
  { symbol: 'USDT', mint: mintOf('USDT'), decimals: 6 },
];

export function tokenByMint(mint: Address): HoldingToken | null {
  return HOLDINGS.find((token) => token.mint === mint) ?? null;
}
