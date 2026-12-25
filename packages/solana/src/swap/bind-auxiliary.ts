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
 * A System transfer in a swap only wraps SOL: from the wallet into its own
 * wrapped SOL account, when SOL is the input. Nothing else. In particular no
 * transfer to Jupiter's gas sponsor: Jupiter's gasless docs say the sponsor's
 * cost is recovered by a higher swap fee and describe no transfer from the
 * user, so such a transfer would pay the sponsor for nothing.
 */
function checkTransfer(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<null> {
  const [from, to] = addresses(instruction);
  if (from !== approval.wallet) return refuse('unexpected_movement');
  const wrapping = to === accounts.wrappedSol && approval.input.token === 'SOL';
  return wrapping ? passes(null) : refuse('unexpected_movement');
}

/**
 * CreateIdempotent only for the wallet's own account for the input or output
 * token, paid by the wallet or by Jupiter's gas sponsor, which the gasless
 * docs say "can pay the rent to create" a taker's output account. Now and
 * then a route passes through a third token (PayPal's dollar, seen 25 Dec
 * 2026) and opens the wallet an account for it, at the wallet's cost. That is
 * refused too, but as an instruction no swap carries (`instruction_not_allowed`),
 * not as money moving, so the server knows Jupiter's next route may do without.
 */
function checkCreate(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<null> {
  const [payer, , owner] = addresses(instruction);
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
  if (ok) return passes(null);
  return refuse(owner === approval.wallet ? 'instruction_not_allowed' : 'unexpected_movement');
}

function checkOne(
  instruction: IdentifiedInstruction,
  approval: SwapApproval,
  accounts: SwapAccounts,
): Checked<null> {
  const { wallet } = approval;
  switch (instruction.kind) {
    case 'system.transfer':
      return checkTransfer(instruction, approval, accounts);
    case 'token.close_account':
      return sameAccounts(instruction, [accounts.wrappedSol, wallet, wallet])
        ? passes(null)
        : refuse('account_closed');
    case 'token.sync_native':
      return addresses(instruction)[0] === accounts.wrappedSol
        ? passes(null)
        : refuse('instruction_not_allowed');
    case 'associated_token.create_idempotent':
      return checkCreate(instruction, approval, accounts);
    default:
      return passes(null);
  }
}

/**
 * Pins every instruction around a swap's route to its only honest shape: a
 * System transfer from the wallet into its own wrapped SOL account (SOL in);
 * CloseAccount of that account, to and by the wallet; SyncNative of that
 * account; CreateIdempotent of the wallet's own account for the input or
 * output token, paid by the wallet or the sponsor. The network fee the wallet
 * pays must stay under the fee-and-tip cap (`fee_too_high`).
 */
export function verifySwapAuxiliary(
  instructions: readonly IdentifiedInstruction[],
  approval: SwapApproval,
  accounts: SwapAccounts,
  feePaidByUser: bigint,
): Checked<null> {
  for (const instruction of instructions) {
    const each = checkOne(instruction, approval, accounts);
    if (!each.ok) return each;
  }
  return feePaidByUser > approval.maxFeesAndTips ? refuse('fee_too_high') : passes(null);
}
