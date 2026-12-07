import { checkInstructions, type AllowedInstructions } from '../check/allowlist';
import { checkSigners } from '../check/signers';
import { decodeTransaction } from '../decode/decode';
import type { LookupTableLoader } from '../decode/lookup-tables';
import type { DecodedTransaction } from '../decode/types';
import { userTokenAccountsOf } from '../derive';
import type { ObservationRpc } from '../observe/rpc';
import { observeTransaction } from '../observe/simulate';
import type { ObservedChange } from '../observe/types';
import { passes, type Checked } from '../refusal';
import { validateApproval, type Approval, type SendApproval, type SwapApproval } from './approval';
import { sendAccountsOf, verifySendInstructions, type SendAccounts } from './send-instructions';
import { verifySendOutcome } from './send';
import { verifySwapOutcome } from './swap';
import { verifySwapAuxiliary } from '../swap/bind-auxiliary';
import { swapAccountsOf, verifySwapRoute } from '../swap/bind-route';
import { LAMPORTS_PER_SIGNATURE } from '../observe/observe';

/** What the browser check needs from the browser: its own loader and RPC connection. */
export interface CheckDependencies {
  readonly loadLookupTables: LookupTableLoader;
  readonly rpc: ObservationRpc;
}

/** A transaction that passed, with what it does, for the preview. */
export interface CheckedTransaction {
  readonly transaction: DecodedTransaction;
  readonly observed: ObservedChange;
}

async function observe(
  transaction: DecodedTransaction,
  allowed: AllowedInstructions,
  approval: Approval,
  rpc: ObservationRpc,
): Promise<Checked<ObservedChange>> {
  const request = {
    transaction,
    computeBudget: allowed.computeBudget,
    wallet: approval.wallet,
    userTokenAccounts: await userTokenAccountsOf(approval.wallet),
  };
  return observeTransaction(request, rpc);
}

async function checkSend(
  transaction: DecodedTransaction,
  allowed: AllowedInstructions,
  approval: SendApproval,
  rpc: ObservationRpc,
): Promise<Checked<ObservedChange>> {
  const accounts: SendAccounts = await sendAccountsOf(approval);
  const bound = verifySendInstructions(allowed.instructions, approval, accounts);
  if (!bound.ok) return bound;
  const observed = await observe(transaction, allowed, approval, rpc);
  if (!observed.ok) return observed;
  const verified = verifySendOutcome(observed.value, approval, accounts);
  return verified.ok ? observed : verified;
}

/** The base and priority fee the wallet pays, before simulating: nothing when someone else pays. */
function networkFeePaidBy(
  transaction: DecodedTransaction,
  allowed: AllowedInstructions,
  wallet: SwapApproval['wallet'],
): bigint {
  if (transaction.feePayer !== wallet) return 0n;
  const base = LAMPORTS_PER_SIGNATURE * BigInt(transaction.signers.length);
  return base + allowed.computeBudget.priorityFee;
}

async function checkSwap(
  transaction: DecodedTransaction,
  allowed: AllowedInstructions,
  approval: SwapApproval,
  rpc: ObservationRpc,
): Promise<Checked<ObservedChange>> {
  const accounts = await swapAccountsOf(approval);
  const bound = verifySwapRoute(allowed.instructions, approval, accounts);
  if (!bound.ok) return bound;
  const feePaidByUser = networkFeePaidBy(transaction, allowed, approval.wallet);
  const auxiliary = verifySwapAuxiliary(allowed.instructions, approval, accounts, feePaidByUser);
  if (!auxiliary.ok) return auxiliary;
  const observed = await observe(transaction, allowed, approval, rpc);
  if (!observed.ok) return observed;
  const verified = verifySwapOutcome(observed.value, approval);
  return verified.ok ? observed : verified;
}

/**
 * The whole browser check, before any signature: validate the approval,
 * decode the transaction (lookup tables through the browser's own loader),
 * allow only the instructions this action needs, check the signers and fee
 * payer, bind a send's transfer to the approval, simulate on the browser's
 * own RPC and compare what actually changes with what the user approved.
 * The answer is "passes" with what the transaction does, or one refusal
 * reason from REFUSAL_REASONS. It never throws for a bad transaction.
 */
export async function checkTransaction(
  wire: string,
  approvalInput: Approval,
  dependencies: CheckDependencies,
): Promise<Checked<CheckedTransaction>> {
  const approval = validateApproval(approvalInput);
  if (!approval.ok) return approval;
  const decoded = await decodeTransaction(wire, dependencies.loadLookupTables);
  if (!decoded.ok) return decoded;
  const transaction = decoded.value;
  const allowed = checkInstructions(transaction, approval.value.kind);
  if (!allowed.ok) return allowed;
  const counterparties = approval.value.kind === 'swap' ? approval.value.counterparties : [];
  const signers = checkSigners(transaction, { wallet: approval.value.wallet, counterparties });
  if (!signers.ok) return signers;
  const observed =
    approval.value.kind === 'send'
      ? await checkSend(transaction, allowed.value, approval.value, dependencies.rpc)
      : await checkSwap(transaction, allowed.value, approval.value, dependencies.rpc);
  if (!observed.ok) return observed;
  return passes({ transaction, observed: observed.value });
}
