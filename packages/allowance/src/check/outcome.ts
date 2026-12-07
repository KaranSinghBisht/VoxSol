// checkAllowanceOutcome: the second half of the check, over what a
// simulation says the transaction does. The static check binds the bytes;
// this binds the result. `observed` is @voxsol/solana's ObservedChange, made
// by its observeChange with the allowance's wallet address as the "wallet"
// and the allowance's token accounts as the user's, from accounts the browser
// read itself before and a simulation over its own RPC connection after.
//
// Passes only if:
// - the observation was made for the allowance: its wallet address is in it
//   as the user's, and the accounts marked as the user's are exactly the
//   wallet address and the token accounts it owns. An observation made for
//   another wallet would leave the allowance's other accounts unwatched;
// - nothing the allowance holds changes owner, delegate or close authority,
//   no account of its closes, and no rent moves in or out;
// - the device key pays the fee and loses no more than one signature's base
//   fee plus the approved priority fee;
// - a payment: the allowance's account for the token drops by exactly the
//   amount, the contact's associated account rises by exactly the amount;
// - a swap: the input account drops by at most the approved input, the
//   output account rises by at least the approved minimum;
// - and no other account of the allowance drops, in tokens or lamports.

import type { Address } from '@solana/kit';
import {
  LAMPORTS_PER_SIGNATURE,
  type ObservedAccount,
  type ObservedChange,
} from '@voxsol/solana/observe';

import {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigWalletAddress,
} from '../program';
import type { ExpectedAllowanceTransaction } from './check';
import { isValidApproval } from './expected';
import { passes, refuse, type AllowanceChecked } from './refusals';

export interface CheckedOutcome {
  /** What left the allowance's account for the input token (a swap) or the paid token. */
  readonly spent: bigint;
  /** What reached the output account (a swap) or the contact's account (a payment). */
  readonly received: bigint;
  /** What the device key paid. */
  readonly deviceFee: bigint;
}

/** How much an account's tokens and lamports fell (positive) or rose (negative). */
function drop(account: ObservedAccount): { readonly tokens: bigint; readonly lamports: bigint } {
  const tokens = (account.before?.token?.amount ?? 0n) - (account.after?.token?.amount ?? 0n);
  const lamports = (account.before?.lamports ?? 0n) - (account.after?.lamports ?? 0n);
  return { tokens, lamports };
}

/** Wrapped SOL is lamports: its lamports may fall exactly as far as its tokens do. */
function lamportsExplained(account: ObservedAccount): boolean {
  const d = drop(account);
  const native = account.before?.token?.isNative === true;
  return d.lamports <= 0n || (native && d.lamports === d.tokens);
}

/** The wallet address itself, or a token account it owns before or after. */
function ownedBy(account: ObservedAccount, wallet: Address): boolean {
  const owners = [account.before?.token?.owner, account.after?.token?.owner];
  return account.address === wallet || owners.includes(wallet);
}

/**
 * The observation is the allowance's: the wallet address is observed as the
 * user's, and every observed account is the user's exactly when the wallet
 * address owns it (an account that exists neither before nor after moved nothing).
 */
function observedForAllowance(observed: ObservedChange, wallet: Address): boolean {
  const own = observed.accounts.find((a) => a.address === wallet);
  const consistent = observed.accounts.every(
    (a) => a.userControlled === ownedBy(a, wallet) || (a.before === null && a.after === null),
  );
  return own?.userControlled === true && consistent;
}

function cleanState(observed: ObservedChange): AllowanceChecked<null> {
  if (observed.authorityChanges.length > 0) return refuse('authority_changed');
  if (observed.closedAccounts.length > 0) return refuse('account_closed');
  const d = observed.deposits;
  const opened = d.openedForOthers.length + d.openedOwnAccounts.length;
  const rent = d.intoOwnAccounts + d.refundedFromOwnAccounts;
  return opened === 0 && rent === 0n ? passes(null) : refuse('unexpected_movement');
}

function deviceFee(observed: ObservedChange, expected: ExpectedAllowanceTransaction) {
  const device = observed.accounts.find((a) => a.address === expected.device);
  if (observed.fee.payer !== expected.device) return refuse<bigint>('fee_payer');
  if (device === undefined) return refuse<bigint>('account_not_observed');
  const paid = drop(device).lamports;
  const most = LAMPORTS_PER_SIGNATURE + expected.maxPriorityFeeLamports;
  return paid > most ? refuse<bigint>('fee_too_high') : passes(paid);
}

/** Every account of the allowance other than `spending` keeps its tokens and its lamports. */
function nothingElseDrops(observed: ObservedChange, spending: Address): boolean {
  return observed.accounts
    .filter((a) => a.userControlled && a.address !== spending)
    .every((a) => drop(a).tokens <= 0n && lamportsExplained(a));
}

interface Legs {
  readonly from: ObservedAccount;
  readonly to: ObservedAccount;
}

async function legs(
  observed: ObservedChange,
  expected: ExpectedAllowanceTransaction,
  wallet: Address,
): Promise<AllowanceChecked<Legs>> {
  const [fromAt, toAt] =
    expected.kind === 'pay'
      ? [
          await findAllowanceTokenAccount(wallet, expected.mint),
          await findAssociatedTokenAccount(expected.contact, expected.mint),
        ]
      : [
          await findAllowanceTokenAccount(wallet, expected.inputMint),
          await findAllowanceTokenAccount(wallet, expected.outputMint),
        ];
  const from = observed.accounts.find((a) => a.address === fromAt);
  const to = observed.accounts.find((a) => a.address === toAt);
  return from === undefined || to === undefined
    ? refuse('account_not_observed')
    : passes({ from, to });
}

function amounts(legs: Legs, expected: ExpectedAllowanceTransaction): AllowanceChecked<null> {
  const spent = drop(legs.from).tokens;
  const received = -drop(legs.to).tokens;
  if (!lamportsExplained(legs.from)) return refuse('unexpected_movement');
  if (expected.kind === 'pay') {
    const exact = spent === expected.amount && received === expected.amount;
    return exact ? passes(null) : refuse('wrong_amount');
  }
  if (spent > expected.maxInAmount) return refuse('input_too_high');
  return received >= expected.minOutAmount ? passes(null) : refuse('output_too_low');
}

/** Refuses any simulated result other than the approved payment or swap. */
export async function checkAllowanceOutcome(
  observed: ObservedChange,
  expected: ExpectedAllowanceTransaction,
): Promise<AllowanceChecked<CheckedOutcome>> {
  if (!isValidApproval(expected)) return refuse('invalid_approval');
  const wallet = await findSwigWalletAddress(expected.config);
  if (!observedForAllowance(observed, wallet)) return refuse('not_observed_for_allowance');
  const clean = cleanState(observed);
  if (!clean.ok) return clean;
  const fee = deviceFee(observed, expected);
  if (!fee.ok) return fee;
  const found = await legs(observed, expected, wallet);
  if (!found.ok) return found;
  const bound = amounts(found.value, expected);
  if (!bound.ok) return bound;
  if (!nothingElseDrops(observed, found.value.from.address)) return refuse('unexpected_movement');
  return passes({
    spent: drop(found.value.from).tokens,
    received: -drop(found.value.to).tokens,
    deviceFee: fee.value,
  });
}
