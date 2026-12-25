import type { Address } from '@solana/kit';
import { WRAPPED_SOL_MINT, type PlannedEffect } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import type { HomeWords, StopWords } from '../copy/types';
import { formatAmount } from '../format';
import { tokenByMint } from '../tokens';
import { openingRent } from '../tx/expected';

function nameOf(mint: Address): string {
  if (mint === WRAPPED_SOL_MINT) return 'SOL';
  return tokenByMint(mint)?.symbol ?? 'token';
}

export function stopPreview(
  removed: readonly number[],
  kept: readonly number[],
  moreRemain: boolean,
  fee: bigint,
): StopWords {
  return { removed, kept, moreRemain, feeSol: formatAmount(fee, 9) };
}

function staysOf(effects: readonly PlannedEffect[]): string[] {
  const stays = ['account', 'rent'];
  const left = effects.find((effect) => effect.kind === 'left_behind');
  if (left === undefined) return stays;
  if (left.items.some((item) => item.what === 'token_account')) stays.push('token_rent');
  if (left.items.some((item) => item.what === 'wrapped_sol')) stays.push('wrapped');
  if (left.items.some((item) => item.what === 'unlisted_tokens')) stays.push('other');
  return stays;
}

function moved(effects: readonly PlannedEffect[]): HomeWords['tokens'] {
  return effects.flatMap((effect) => {
    if (effect.kind !== 'move_token') return [];
    return [
      {
        name: nameOf(effect.mint),
        amount: formatAmount(effect.amount, tokenByMint(effect.mint)?.decimals ?? 0),
      },
    ];
  });
}

function opened(
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
  tokenRent: bigint,
): HomeWords['opens'] {
  return effects.flatMap((effect) => {
    if (effect.kind !== 'open_token_account') return [];
    const rent = openingRent(before.get(effect.account) ?? null, tokenRent);
    if (rent === 0n) return [];
    return [{ name: nameOf(effect.mint), amount: formatAmount(rent, 9) }];
  });
}

function unwrapped(
  effects: readonly PlannedEffect[],
  before: ReadonlyMap<Address, RawAccount | null>,
): string | null {
  const unwrap = effects.find((effect) => effect.kind === 'unwrap_sol');
  if (unwrap === undefined) return null;
  return formatAmount(before.get(unwrap.account)?.lamports ?? 0n, 9);
}

export function homePreview(
  effects: readonly PlannedEffect[],
  fee: bigint,
  before: ReadonlyMap<Address, RawAccount | null>,
  tokenRent: bigint,
  claimerBlocked: boolean,
): HomeWords {
  const sol = effects.find((effect) => effect.kind === 'move_sol');
  return {
    feeSol: formatAmount(fee, 9),
    tokens: moved(effects),
    sol: sol === undefined ? null : formatAmount(sol.lamports, 9),
    wrappedSol: unwrapped(effects, before),
    opens: opened(effects, before, tokenRent),
    stays: staysOf(effects),
    claimerBlocked,
  };
}
