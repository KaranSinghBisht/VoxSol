import type { Address } from '@solana/kit';
import type { AllowanceView } from '@voxsol/allowance';
import { ALLOWANCE_TOKENS } from '../constants';
import type { SpendLoaded } from './spend-types';
import type { SpendShown } from './summary';

function heldOf(loaded: SpendLoaded, mint: Address): bigint {
  const sol = ALLOWANCE_TOKENS.find((token) => token.symbol === 'SOL');
  if (sol !== undefined && mint === sol.mint) return loaded.balances.wrappedSol?.lamports ?? 0n;
  return loaded.balances.tokens.find((token) => token.mint === mint)?.amount ?? 0n;
}

function contactLeft(
  view: AllowanceView,
  roleId: number,
  destination: Address,
): { readonly leftNow: bigint; readonly risesAt: bigint | null } | null {
  const role = view.roles.find((item) => item.id === roleId);
  const row = role?.contacts.find((contact) => contact.destination === destination);
  return row === undefined ? null : { leftNow: row.leftNow, risesAt: row.risesAt };
}

function tokenLeft(
  view: AllowanceView,
  roleId: number,
  mint: Address,
): { readonly leftNow: bigint; readonly risesAt: bigint | null } | null {
  const role = view.roles.find((item) => item.id === roleId);
  const row = role?.tokens.find((token) => token.mint === mint);
  return row === undefined ? null : { leftNow: row.leftNow, risesAt: row.risesAt };
}

function leftAfter(leftNow: bigint, amount: bigint): bigint {
  return leftNow > amount ? leftNow - amount : 0n;
}

/** What a payment sheet shows: the contact's remaining today, after this amount. */
export function payShown(
  loaded: SpendLoaded,
  input: {
    readonly contact: Address;
    readonly mint: Address;
    readonly amount: bigint;
    readonly roleId: number;
    readonly destination: Address;
  },
): SpendShown {
  const left = contactLeft(loaded.view, input.roleId, input.destination);
  return {
    kind: 'pay',
    roleId: input.roleId,
    amount: input.amount,
    minimum: input.amount,
    inputMint: input.mint,
    outputMint: input.mint,
    contact: input.contact,
    leftAfter: leftAfter(left?.leftNow ?? 0n, input.amount),
    risesAt: left?.risesAt ?? null,
    held: heldOf(loaded, input.mint),
  };
}

/** What a swap sheet shows: the input token's remaining today, and the minimum. */
export function tradeShown(
  loaded: SpendLoaded,
  input: {
    readonly inputMint: Address;
    readonly outputMint: Address;
    readonly amount: bigint;
    readonly minimum: bigint;
    readonly roleId: number;
  },
): SpendShown {
  const left = tokenLeft(loaded.view, input.roleId, input.inputMint);
  return {
    kind: 'trade',
    roleId: input.roleId,
    amount: input.amount,
    minimum: input.minimum,
    inputMint: input.inputMint,
    outputMint: input.outputMint,
    contact: null,
    leftAfter: leftAfter(left?.leftNow ?? 0n, input.amount),
    risesAt: left?.risesAt ?? null,
    held: heldOf(loaded, input.inputMint),
  };
}
