import type { Address } from '@solana/kit';
import {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigWalletAddress,
  WRAPPED_SOL_MINT,
  type PlannedEffect,
} from '@voxsol/allowance';
import { fail, pass, type Check } from '../codes';

/**
 * Move home may pay the connected wallet, and nobody else. The destination
 * of every effect is derived again here, so a plan that names another
 * account is refused before a simulation is even asked.
 */
export async function destinationsAreHome(
  effects: readonly PlannedEffect[],
  session: Address,
  config: Address,
): Promise<Check<Address>> {
  const wallet = await findSwigWalletAddress(config);
  for (const effect of effects) {
    const problem = await oneDestination(effect, session, wallet);
    if (problem !== null) return fail(problem);
  }
  return pass(wallet);
}

async function oneDestination(
  effect: PlannedEffect,
  session: Address,
  wallet: Address,
): Promise<string | null> {
  if (effect.kind === 'move_token') return tokenDestination(effect, session, wallet);
  if (effect.kind === 'move_sol') return effect.to === session ? null : 'money_elsewhere';
  if (effect.kind === 'unwrap_sol') return effect.to === session ? null : 'money_elsewhere';
  if (effect.kind === 'close_token_account') {
    return effect.rentTo === session ? null : 'money_elsewhere';
  }
  if (effect.kind === 'open_token_account') {
    return effect.owner === session ? null : 'money_elsewhere';
  }
  return null;
}

async function tokenDestination(
  effect: Extract<PlannedEffect, { kind: 'move_token' }>,
  session: Address,
  wallet: Address,
): Promise<string | null> {
  const to = await findAssociatedTokenAccount(session, effect.mint);
  const from = await findAllowanceTokenAccount(wallet, effect.mint);
  if (effect.to !== to || effect.from !== from) return 'money_elsewhere';
  if (effect.mint === WRAPPED_SOL_MINT) return 'money_elsewhere';
  return null;
}
