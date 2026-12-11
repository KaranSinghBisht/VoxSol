// checkAllowanceTransaction: what the browser runs on a decoded transaction
// before the device key signs it. It passes exactly one shape and refuses
// everything else with a typed reason:
// - the device key is the fee payer and the only signer;
// - beside the compute budget (checked by @voxsol/solana's allowlist, with
//   the priority fee under the approved most), exactly one Swig instruction;
// - it is SignV2, for the user's own Swig account and wallet address, the
//   approved role, authenticated by the device key;
// - inside it, exactly one instruction, for the role's one program, naming
//   neither the device key nor the Swig account;
// - that instruction is the approved payment or swap (./inner.ts);
// - no account of the allowance's is named only by a lookup table.
// The decoded transaction must come from @voxsol/solana's decodeTransaction,
// with lookup tables read over the browser's own connection.

import type { Address } from '@solana/kit';
import { checkInstructions, type ComputeBudget } from '@voxsol/solana/check';
import type { DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';

import { JUPITER_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from '../presets';
import { findAllowanceTokenAccount, findSwigWalletAddress, SWIG_PROGRAM_ADDRESS } from '../program';
import { COMPUTE_BUDGET_PROGRAM_ADDRESS } from '../plan/message';
import { isValidApproval } from './expected';
import { checkPayInner, checkTradeInner, type ExpectedPay, type ExpectedTrade } from './inner';
import { passes, refuse, type AllowanceChecked } from './refusals';
import { decodeSignV2, type DecodedSignV2 } from './sign-v2';

export interface ExpectedCommon {
  /** The user's Swig config account. */
  readonly config: Address;
  /** The device key: the only signer and the fee payer. */
  readonly device: Address;
  /** The role the approval is for, as matchesPreset found it. */
  readonly roleId: number;
  /** The most priority fee, in lamports, the device key may pay. */
  readonly maxPriorityFeeLamports: bigint;
}

export type ExpectedAllowanceTransaction = ExpectedCommon & (ExpectedPay | ExpectedTrade);

export interface CheckedAllowanceTransaction {
  readonly kind: 'pay' | 'trade';
  readonly roleId: number;
  /** The instruction Swig will run as the wallet address. */
  readonly inner: DecodedInstruction;
  /** What the compute budget makes the device key pay on top of the base fee. */
  readonly priorityFee: bigint;
  /** The compute budget as @voxsol/solana reads it, for observing the simulation. */
  readonly computeBudget: ComputeBudget;
}

function checkSigners(tx: DecodedTransaction, device: Address): AllowanceChecked<null> {
  if (tx.feePayer !== device) {
    return refuse('fee_payer');
  }
  return tx.signers.length === 1 ? passes(null) : refuse('extra_signer');
}

interface Split {
  readonly swig: DecodedInstruction;
  readonly computeBudget: ComputeBudget;
}

/** The one Swig instruction, and the priority fee the compute budget beside it sets. */
function splitTopLevel(tx: DecodedTransaction, maxFee: bigint): AllowanceChecked<Split> {
  const budget = tx.instructions.filter((i) => i.programAddress === COMPUTE_BUDGET_PROGRAM_ADDRESS);
  const swig = tx.instructions.filter((i) => i.programAddress === SWIG_PROGRAM_ADDRESS);
  if (budget.length + swig.length !== tx.instructions.length) {
    return refuse('unexpected_instruction');
  }
  const [only, ...more] = swig;
  if (only === undefined || more.length > 0) {
    return refuse('swig_instruction_count');
  }
  const allowed = checkInstructions({ ...tx, instructions: budget }, 'send');
  if (!allowed.ok) {
    return refuse('compute_budget_invalid');
  }
  const { computeBudget } = allowed.value;
  return computeBudget.priorityFee > maxFee
    ? refuse('fee_too_high')
    : passes({ swig: only, computeBudget });
}

function checkSign(
  sign: DecodedSignV2,
  expected: ExpectedAllowanceTransaction,
  wallet: Address,
): AllowanceChecked<DecodedInstruction> {
  if (sign.config !== expected.config) return refuse('wrong_swig');
  if (sign.wallet !== wallet) return refuse('wrong_wallet');
  // The key Swig authenticates is a signer (decodeSignV2 requires it), and
  // the device key is the only signer (checkSigners), so it is the device's.
  if (sign.roleId !== expected.roleId) return refuse('wrong_role');
  const [inner, ...more] = sign.inner;
  if (inner === undefined || more.length > 0) return refuse('inner_count');
  const program = expected.kind === 'pay' ? TOKEN_PROGRAM_ADDRESS : JUPITER_PROGRAM_ADDRESS;
  if (inner.programAddress !== program) return refuse('inner_program');
  const named = inner.accounts.some(
    (a) => a.address === expected.device || a.address === expected.config,
  );
  return named ? refuse('inner_names_device') : passes(inner);
}

/**
 * What a lookup table holds is the RPC's word, while the transaction's own
 * addresses are in the bytes the device key signs. So the accounts this
 * check rests on may not come from a table: a payment uses none at all, and
 * in a swap none of the allowance's own accounts is in one (a table is
 * shared and holds nobody's). Without this, an RPC working with whoever
 * built the route could pass a stranger's account off as the allowance's.
 */
async function namesOwnAccounts(
  tx: DecodedTransaction,
  expected: ExpectedAllowanceTransaction,
  wallet: Address,
): Promise<boolean> {
  if (expected.kind === 'pay') return tx.lookupTables.length === 0;
  const own = [
    expected.config,
    wallet,
    await findAllowanceTokenAccount(wallet, expected.inputMint),
    await findAllowanceTokenAccount(wallet, expected.outputMint),
  ];
  return !tx.accounts.some((each) => each.fromLookupTable && own.includes(each.address));
}

/** Refuses anything but exactly the approved payment or swap, through the approved role. */
export async function checkAllowanceTransaction(
  tx: DecodedTransaction,
  expected: ExpectedAllowanceTransaction,
): Promise<AllowanceChecked<CheckedAllowanceTransaction>> {
  if (!isValidApproval(expected)) return refuse('invalid_approval');
  const signers = checkSigners(tx, expected.device);
  if (!signers.ok) return signers;
  const split = splitTopLevel(tx, expected.maxPriorityFeeLamports);
  if (!split.ok) return split;
  const sign = decodeSignV2(split.value.swig);
  if (!sign.ok) return sign;
  const wallet = await findSwigWalletAddress(expected.config);
  if (!(await namesOwnAccounts(tx, expected, wallet))) return refuse('account_from_lookup_table');
  const inner = checkSign(sign.value, expected, wallet);
  if (!inner.ok) return inner;
  const bound =
    expected.kind === 'pay'
      ? await checkPayInner(inner.value, expected, wallet)
      : await checkTradeInner(inner.value, expected, wallet);
  if (!bound.ok) return bound;
  return passes({
    kind: expected.kind,
    roleId: sign.value.roleId,
    inner: inner.value,
    priorityFee: split.value.computeBudget.priorityFee,
    computeBudget: split.value.computeBudget,
  });
}
