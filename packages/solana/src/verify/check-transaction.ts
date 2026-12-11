import { checkInstructions, type AllowedInstructions } from '../check/allowlist';
import type { Address } from '@solana/kit';
import { checkSigners, type SignerPolicy } from '../check/signers';
import { decodeTransaction } from '../decode/decode';
import type { LookupTableLoader } from '../decode/lookup-tables';
import type { DecodedTransaction } from '../decode/types';
import { userTokenAccountsOf } from '../derive';
import type { ObservationRpc } from '../observe/rpc';
import { observeTransaction } from '../observe/simulate';
import type { ObservedChange } from '../observe/types';
import type { RawAccount } from '../observe/accounts';
import { passes, refuse, type Checked } from '../refusal';
import { checkRecipient } from '../send/recipient';
import { validateApproval, type Approval, type SendApproval, type SwapApproval } from './approval';
import { sendAccountsOf, verifySendInstructions, type SendAccounts } from './send-instructions';
import { verifySendOutcome } from './send';
import { verifySwapOutcome } from './swap';
import { verifySwapAuxiliary } from '../swap/bind-auxiliary';
import { swapAccountsOf, verifySwapRoute } from '../swap/bind-route';
import { LAMPORTS_PER_SIGNATURE } from '../observe/observe';
import { deepFreeze, recordIssued } from './issued';
import { JUPITER_GAS_SPONSOR } from '../programs';

/** What the browser check needs from the browser: its own loader and RPC connection. */
export interface CheckDependencies {
  readonly loadLookupTables: LookupTableLoader;
  readonly rpc: ObservationRpc;
}

/** A transaction that passed, with what it does, for the preview. */
export interface CheckedTransaction {
  readonly wallet: Address;
  readonly transaction: DecodedTransaction;
  readonly observed: ObservedChange;
}

/**
 * Hands back a passed check: the object is frozen all the way down, and what
 * confirmSignedTransaction needs is recorded privately, so neither a lookalike
 * built by hand nor a later change to this object can be signed against.
 */
function issue(wallet: Address, transaction: DecodedTransaction, observed: ObservedChange) {
  const walletSlot = transaction.signers.findIndex((each) => each.address === wallet);
  const checked: CheckedTransaction = deepFreeze({ wallet, transaction, observed });
  recordIssued(checked, {
    wallet,
    wire: transaction.wire,
    walletSlot,
    walletSlotWasEmpty: transaction.signers[walletSlot]?.signed === false,
  });
  return checked;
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

/**
 * What the chain says the contact's address is, read on the browser's own
 * RPC, under the same rule the send builders apply: a wallet, never a
 * program, a token account or a program-derived address.
 */
async function checkRecipientOnChain(
  approval: SendApproval,
  rpc: ObservationRpc,
): Promise<Checked<null>> {
  let account: RawAccount | null;
  try {
    const snapshot = await rpc.getAccounts([approval.recipient]);
    if (snapshot.accounts.length !== 1) return refuse('simulation_unavailable');
    account = snapshot.accounts[0] ?? null;
  } catch {
    // An outage or a malformed answer: a fixed code only, never the RPC's text.
    return refuse('simulation_unavailable');
  }
  return checkRecipient(approval.wallet, approval.recipient, account);
}

/**
 * What a lookup table holds is the RPC's word, while the transaction's own
 * addresses are in the bytes the wallet signs. So the accounts the check
 * rests on may not come from a table: a send names none at all, and in a
 * swap none of the user's own accounts does. An honest transaction loses
 * nothing, since tables are shared and hold nobody's own accounts. Without
 * this, an RPC working with whoever built the transaction could pass a
 * stranger's account off as the user's.
 */
async function namesOwnAccounts(
  transaction: DecodedTransaction,
  approval: Approval,
): Promise<boolean> {
  if (approval.kind === 'send') return transaction.lookupTables.length === 0;
  const own = [approval.wallet, ...(await userTokenAccountsOf(approval.wallet))];
  return !transaction.accounts.some((each) => each.fromLookupTable && own.includes(each.address));
}

async function checkSend(
  transaction: DecodedTransaction,
  allowed: AllowedInstructions,
  approval: SendApproval,
  rpc: ObservationRpc,
): Promise<Checked<ObservedChange>> {
  const signers = checkSigners(transaction, { wallet: approval.wallet });
  if (!signers.ok) return signers;
  const recipient = await checkRecipientOnChain(approval, rpc);
  if (!recipient.ok) return recipient;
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

/**
 * Who may sign a swap, from the transaction's own structure, never from the
 * server: the wallet; Jupiter's gas sponsor, pinned by its documented
 * address, which pays a gasless order's fee and may pay a new account's
 * rent; and the maker a JupiterZ fill names, which pays a fill's fee. A
 * normal route therefore has the wallet as fee payer and sole signer.
 */
function swapSigners(wallet: Address, makers: readonly Address[]): SignerPolicy {
  return {
    wallet,
    counterparties: [JUPITER_GAS_SPONSOR, ...makers].map((address) => ({
      address,
      mayPayFee: true,
    })),
  };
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
  const signers = checkSigners(transaction, swapSigners(approval.wallet, bound.value));
  if (!signers.ok) return signers;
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
 * allow only the instructions this action needs, require the user's accounts
 * to be named in the transaction itself, check the signers and fee payer,
 * bind a send's transfer to the approval, simulate on the browser's own RPC
 * and compare what actually changes with what the user approved.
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
  if (!(await namesOwnAccounts(transaction, approval.value))) {
    return refuse('account_from_lookup_table');
  }
  const observed =
    approval.value.kind === 'send'
      ? await checkSend(transaction, allowed.value, approval.value, dependencies.rpc)
      : await checkSwap(transaction, allowed.value, approval.value, dependencies.rpc);
  if (!observed.ok) return observed;
  return passes(issue(approval.value.wallet, transaction, observed.value));
}
