// Per-account reads of an ObservedChange. The netted movements are not used:
// they fold the fee back in and they only see the main wallet's own token
// accounts, so an allowance account's loss would disappear into the net.

import type { Address } from '@solana/kit';
import {
  isUnopened,
  LAMPORTS_PER_SIGNATURE,
  type AccountState,
  type ObservedChange,
  type TokenAccountState,
} from '@voxsol/solana/observe';

import { passes, refuse, type RootChecked, type RootRefusal } from './root-refusals';

export interface Delta {
  readonly address: Address;
  /** After minus before. An account that does not exist holds nothing. */
  readonly lamports: bigint;
  readonly tokens: bigint;
  readonly before: AccountState | null;
  readonly after: AccountState | null;
}

export function deltasOf(observed: ObservedChange): Delta[] {
  return observed.accounts.map((account) => ({
    address: account.address,
    lamports: (account.after?.lamports ?? 0n) - (account.before?.lamports ?? 0n),
    tokens: (account.after?.token?.amount ?? 0n) - (account.before?.token?.amount ?? 0n),
    before: account.before,
    after: account.after,
  }));
}

export function deltaAt(deltas: readonly Delta[], address: Address): RootChecked<Delta> {
  const found = deltas.find((delta) => delta.address === address);
  return found === undefined ? refuse('account_not_observed') : passes(found);
}

/** One signature, paid by the main wallet, with the priority fee inside the approved most. */
export function oneFee(
  observed: ObservedChange,
  main: Address,
  maxPriority: bigint,
): RootChecked<bigint> {
  if (observed.fee.payer !== main) return refuse('fee_payer');
  if (!observed.fee.paidByUser) return refuse('fee_payer');
  if (observed.fee.base !== LAMPORTS_PER_SIGNATURE) return refuse('extra_signature');
  if (observed.fee.priority < 0n) return refuse('fee_too_high');
  if (observed.fee.priority > maxPriority) return refuse('fee_too_high');
  return passes(observed.fee.base + observed.fee.priority);
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

function tokenHands(before: TokenAccountState, after: TokenAccountState): RootRefusal | null {
  if (before.owner !== after.owner) return 'authority_changed';
  if (before.delegate !== after.delegate) return 'authority_changed';
  if (before.delegatedAmount !== after.delegatedAmount) return 'authority_changed';
  if (before.closeAuthority !== after.closeAuthority) return 'authority_changed';
  if (!sameBytes(before.extensions, after.extensions)) return 'authority_changed';
  if (before.mint !== after.mint) return 'wrong_mint';
  return null;
}

/** What a transaction may do to accounts that were there before it. */
export interface MayChange {
  readonly config: Address;
  /** A role was added or removed, so the config account may change length. */
  readonly configData: boolean;
  /** The token accounts it opens. Each is checked in full where it is opened. */
  readonly opens: ReadonlySet<string>;
}

/**
 * An account that existed before and after keeps its program, and a token
 * account keeps its owner, delegate and close authority. The config account
 * may change length when a role was added or removed; its program may not
 * change. An address this transaction opens was never an account before,
 * even if someone had sent lamports to it. Anything the user held before is
 * in this scan, including allowance accounts the observation does not mark
 * as the user's: `authorityChanges` only lists the observed wallet's own.
 */
export function handsChanged(delta: Delta, may: MayChange): RootRefusal | null {
  const { before, after } = delta;
  if (before === null) return null;
  if (after === null) return null;
  if (may.opens.has(delta.address) && isUnopened(before)) return null;
  if (before.programOwner !== after.programOwner) return 'authority_changed';
  if (before.executable !== after.executable) return 'authority_changed';
  const was = before.token;
  const now = after.token;
  if (was === null || now === null) {
    if (was !== now) return 'authority_changed';
    const dataChanged = before.dataLength !== after.dataLength;
    if (delta.address === may.config && may.configData) return null;
    if (dataChanged) return 'authority_changed';
    return null;
  }
  return tokenHands(was, now);
}

export function scanHands(
  observed: ObservedChange,
  deltas: readonly Delta[],
  may: MayChange,
): RootRefusal | null {
  if (observed.authorityChanges.length > 0) return 'authority_changed';
  for (const delta of deltas) {
    const reason = handsChanged(delta, may);
    if (reason !== null) return reason;
  }
  return null;
}

/** Data that is not a token account's: the observation gives its length, never its contents. */
export function holdsUnseenData(state: AccountState | null): boolean {
  return state !== null && state.token === null && state.dataLength > 0;
}

/**
 * An account outside the operation's set must not change at all. One whose
 * contents the observation cannot show must not be there in the first
 * place: another allowance of the user's could be rewritten to a stranger's
 * key with its length and lamports unmoved. No honest transaction names one.
 */
export function outsideSet(
  deltas: readonly Delta[],
  allowed: ReadonlySet<Address>,
): RootRefusal | null {
  for (const delta of deltas) {
    if (allowed.has(delta.address)) continue;
    if (holdsUnseenData(delta.before)) return 'authority_changed';
    if (holdsUnseenData(delta.after)) return 'authority_changed';
    if (delta.lamports !== 0n) return 'unexpected_lamports';
    if (delta.before === null || delta.after === null) {
      if (delta.before !== delta.after) return 'unexpected_lamports';
      continue;
    }
    if (delta.before.dataLength !== delta.after.dataLength) return 'authority_changed';
  }
  return null;
}

/** Main lost more than `expected` (a more negative delta) only by paying a larger fee. */
export function mainDelta(actual: bigint, expected: bigint): RootRefusal | null {
  if (actual < expected) return 'fee_too_high';
  if (actual !== expected) return 'unexpected_lamports';
  return null;
}

export interface PayerParts {
  /** Lamports other accounts gain, from the plan (a setup). Zero for a stop or a move home. */
  readonly gained: bigint;
  readonly fee: bigint;
  /** Rent the main wallet pays to open token accounts. Zero when every one already existed. */
  readonly openRent: bigint;
  /** Lamports closed token accounts release to the main wallet. */
  readonly closed: bigint;
  /** SOL the allowance's wallet address sends to the main wallet. */
  readonly solHome: bigint;
  /** Rent removed roles release to the main wallet, when it is the rent claimer. */
  readonly released: bigint;
}

/**
 * The main wallet's lamport change: minus what it funds and the fee, plus
 * rent and SOL that come home. Each added term is one line.
 */
export function payerBalance(
  deltas: readonly Delta[],
  main: Address,
  parts: PayerParts,
): RootRefusal | null {
  const found = deltaAt(deltas, main);
  if (!found.ok) return 'account_not_observed';
  let expected = 0n;
  expected += -parts.gained;
  expected += -parts.fee;
  expected += -parts.openRent;
  expected += parts.closed;
  expected += parts.solHome;
  expected += parts.released;
  return mainDelta(found.value.lamports, expected);
}
