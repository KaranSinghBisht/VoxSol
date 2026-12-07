// What the browser's simulation will report, made from a real run instead:
// read the accounts, send the planned transaction to the program in
// LiteSVM, read them again, and hand both to @voxsol/solana's observeChange
// with the allowance's wallet address as the user. The accounts read are the
// ones a browser must ask for: the wallet address, every account the
// transaction can write, and the allowance's token accounts.

import type { Address, KeyPairSigner } from '@solana/kit';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import { observeChange, type ObservedChange, type RawAccount } from '@voxsol/solana/observe';
import type { LiteSVM } from 'litesvm';
import { expect } from 'vitest';

import type { PlannedTransaction } from '../../src';
import { COMPUTE } from './beta';
import { sendPlanned } from './plan';
import { PRIORITY_FEE, type Outcome } from './svm';

export const BUDGET: ComputeBudget = {
  unitLimit: COMPUTE.unitLimit,
  unitPrice: COMPUTE.unitPrice,
  priorityFee: PRIORITY_FEE,
};

function raw(svm: LiteSVM, at: Address): RawAccount | null {
  const account = svm.getAccount(at);
  if (!account.exists) {
    return null;
  }
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}

export interface Observed {
  readonly outcome: Outcome;
  readonly observed: ObservedChange;
}

export interface ObserveRun {
  readonly svm: LiteSVM;
  /** Sends the transaction that `decoded` decodes. */
  readonly send: () => Promise<Outcome>;
  readonly decoded: DecodedTransaction;
  /** The "user" whose changes are observed: the allowance's wallet address, unless a test says otherwise. */
  readonly wallet: Address;
  readonly tokenAccounts: readonly Address[];
  readonly budget?: ComputeBudget;
}

/** Sends a planned transaction, signed by `signer`. */
export function sendingPlanned(svm: LiteSVM, planned: PlannedTransaction, signer: KeyPairSigner) {
  return () => sendPlanned(svm, planned, signer);
}

/** Sends the transaction and returns what changed, as the browser would observe it. */
export async function runAndObserve(run: ObserveRun): Promise<Observed> {
  const writable = run.decoded.accounts.filter((a) => a.writable).map((a) => a.address);
  const addresses = [...new Set([run.wallet, ...writable, ...run.tokenAccounts])];
  const before = addresses.map((at) => raw(run.svm, at));
  const outcome = await run.send();
  const after = addresses.map((at) => raw(run.svm, at));
  const observed = observeChange({
    transaction: run.decoded,
    computeBudget: run.budget ?? BUDGET,
    wallet: run.wallet,
    userTokenAccounts: run.tokenAccounts,
    addresses,
    before,
    simulation: {
      failed: !outcome.ok,
      accounts: after,
      fee: null,
      preBalances: null,
      preTokenBalances: null,
      loadedAddresses: null,
    },
  });
  if (!observed.ok) {
    expect.fail(`Not observed: ${observed.reason}`);
  }
  return { outcome, observed: observed.value };
}
