import { mintOf } from '../derive';
import type { ObservedChange } from '../observe/types';
import { passes, refuse, type Checked } from '../refusal';
import type { SwapApproval } from './approval';
import {
  checkAuthorities,
  checkReserve,
  feePaidByUser,
  firstRefusal,
  movementOf,
  onlyMints,
} from './outcome';

const SOL_MINT = mintOf('SOL');

/**
 * SOL goes into the user's own accounts only to open them, and only up to the
 * approved deposit. Left anywhere else of theirs it would still be theirs,
 * but the preview would say nothing about it.
 */
function checkDeposits(observed: ObservedChange, approval: SwapApproval): Checked<null> {
  const { intoOwnAccounts, openedOwnAccounts } = observed.deposits;
  const opening = openedOwnAccounts.reduce((sum, each) => sum + each.lamports, 0n);
  if (intoOwnAccounts > opening) return refuse('unexpected_movement');
  return intoOwnAccounts > approval.maxAccountDeposit ? refuse('deposit_too_high') : passes(null);
}

/** Only wrapped SOL accounts may close in a swap: that is how a route unwraps SOL. */
function checkClosures(observed: ObservedChange): Checked<null> {
  const unexpected = observed.closedAccounts.some((each) => each.mint !== SOL_MINT);
  return unexpected ? refuse('account_closed') : passes(null);
}

/**
 * At most the approved input leaves. When the input is SOL, tips leave as
 * SOL too and can't be told apart, so what is left of the fee-and-tip cap
 * is allowed on top: the user never pays more than input plus that cap.
 */
function checkInput(observed: ObservedChange, approval: SwapApproval, fee: bigint): Checked<null> {
  const mint = mintOf(approval.input.token);
  const input = movementOf(observed, mint);
  if (input.arrives > 0n) return refuse('unexpected_movement');
  const tips = mint === SOL_MINT ? approval.maxFeesAndTips - fee : 0n;
  return input.leaves > approval.input.maxAmount + tips ? refuse('input_too_high') : passes(null);
}

/** At least the approved minimum arrives, and none of it leaves. */
function checkOutput(observed: ObservedChange, approval: SwapApproval): Checked<null> {
  const output = movementOf(observed, mintOf(approval.output.token));
  const short = output.leaves > 0n || output.arrives < approval.output.minAmount;
  return short ? refuse('output_too_low') : passes(null);
}

/**
 * When SOL is neither input nor output, SOL that leaves is a tip and stays
 * under what is left of the cap; SOL that arrives can only be a gasless
 * sponsor paying for an account the swap opens for the user.
 */
function checkOtherSol(
  observed: ObservedChange,
  approval: SwapApproval,
  fee: bigint,
): Checked<null> {
  const involved = [approval.input.token, approval.output.token].includes('SOL');
  if (involved) return passes(null);
  const sol = movementOf(observed, SOL_MINT);
  if (sol.leaves > approval.maxFeesAndTips - fee) return refuse('fee_too_high');
  const sponsored = observed.deposits.intoOwnAccounts;
  return sol.arrives > sponsored ? refuse('unexpected_movement') : passes(null);
}

/**
 * Checks what a swap actually did against the approval: nothing the user
 * controls changes hands (`authority_changed`) or closes except wrapped SOL
 * (`account_closed`); fees and tips stay under the cap (`fee_too_high`);
 * deposits go only into the user's new accounts (`unexpected_movement`) and
 * stay under theirs (`deposit_too_high`); only the input, the output and SOL
 * move (`unexpected_movement`); at most the input leaves (`input_too_high`);
 * at least the minimum arrives (`output_too_low`); and the wallet keeps its
 * SOL reserve (`sol_reserve`).
 */
export function verifySwapOutcome(observed: ObservedChange, approval: SwapApproval): Checked<null> {
  const fee = feePaidByUser(observed);
  const mints = [SOL_MINT, mintOf(approval.input.token), mintOf(approval.output.token)];
  return firstRefusal([
    () => checkAuthorities(observed),
    () => checkClosures(observed),
    () => (fee > approval.maxFeesAndTips ? refuse('fee_too_high') : passes(null)),
    () => checkDeposits(observed, approval),
    () => onlyMints(observed, mints),
    () => checkInput(observed, approval, fee),
    () => checkOutput(observed, approval),
    () => checkOtherSol(observed, approval, fee),
    () => checkReserve(observed),
  ]);
}
