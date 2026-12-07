import type { Address } from '@solana/kit';
import type { IdentifiedInstruction } from '../check/allowlist';
import { mintOf } from '../derive';
import { JUPITER_GAS_SPONSOR, SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../programs';
import { passes, refuse, type Checked } from '../refusal';
import type { SwapApproval } from '../verify/approval';
import type { SwapAccounts } from './bind-route';

function addresses(instruction: IdentifiedInstruction): (Address | undefined)[] {
  return instruction.accounts.map((account) => account.address);
}

function sameAccounts(instruction: IdentifiedInstruction, expected: readonly Address[]): boolean {
  const actual = addresses(instruction);
  return expected.every((address, index) => actual[index] === address);
}

/**
 * A System transfer in a swap goes from the wallet either into the wallet's
 * own wrapped SOL account, when SOL is the input (wrapping it), or to
 * Jupiter's gas sponsor (repaying a gasless order). Returns the lamports
 * that leave the user for good.
 */
function transferOut(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<bigint> {
  const [from, to] = addresses(instruction);
  if (from !== approval.wallet) return refuse('unexpected_movement');
  if (to === accounts.wrappedSol && approval.input.token === 'SOL') return passes(0n);
  if (to !== JUPITER_GAS_SPONSOR) return refuse('unexpected_movement');
  const view = new DataView(
    instruction.data.buffer,
    instruction.data.byteOffset,
    instruction.data.byteLength,
  );
  return passes(view.getBigUint64(4, true));
}

/** CreateIdempotent only for the wallet's own account for the input or output token. */
function checkCreate(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<null> {
  const [payer] = addresses(instruction);
  if (payer !== approval.wallet && payer !== JUPITER_GAS_SPONSOR) {
    return refuse('unexpected_movement');
  }
  const own = (account: Address, token: SwapApproval['input']['token']) =>
    sameAccounts(instruction, [
      payer,
      account,
      approval.wallet,
      mintOf(token),
      SYSTEM_PROGRAM,
      TOKEN_PROGRAM,
    ]);
  const ok =
    own(accounts.input, approval.input.token) || own(accounts.output, approval.output.token);
  return ok ? passes(null) : refuse('unexpected_movement');
}

function checkOne(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<bigint> {
  const { wallet } = approval;
  switch (instruction.kind) {
    case 'system.transfer':
      return transferOut(instruction, approval, accounts);
    case 'token.close_account':
      return sameAccounts(instruction, [accounts.wrappedSol, wallet, wallet])
        ? passes(0n)
        : refuse('account_closed');
    case 'token.sync_native':
      return addresses(instruction)[0] === accounts.wrappedSol
        ? passes(0n)
        : refuse('instruction_not_allowed');
    case 'associated_token.create_idempotent': {
      const created = checkCreate(instruction, approval, accounts);
      return created.ok ? passes(0n) : created;
    }
    default:
      return passes(0n);
  }
}

/**
 * Pins every instruction around a swap's route to its only honest shape: a
 * System transfer from the wallet into its own wrapped SOL account (SOL in)
 * or to Jupiter's gas sponsor; CloseAccount of the wallet's wrapped SOL
 * account, to and by the wallet; SyncNative of that account; CreateIdempotent
 * of the wallet's own account for the input or output token, paid by the
 * wallet or the sponsor. Transfers to the sponsor must stay within what is
 * left of the fee-and-tip cap after the network fee the user pays, in every
 * direction of swap (`fee_too_high`).
 */
export function verifySwapAuxiliary(
  instructions: readonly IdentifiedInstruction[],
  approval: SwapApproval,
  accounts: SwapAccounts,
  feePaidByUser: bigint,
): Checked<null> {
  let leaving = 0n;
  for (const instruction of instructions) {
    const each = checkOne(instruction, approval, accounts);
    if (!each.ok) return each;
    leaving += each.value;
  }
  return leaving + feePaidByUser > approval.maxFeesAndTips ? refuse('fee_too_high') : passes(null);
}
