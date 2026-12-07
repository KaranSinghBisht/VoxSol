// Running a plan in LiteSVM the way the app will: take the unsigned message,
// set a fresh blockhash, attach the signer for the key the plan names, sign
// and send. Every send also asserts that the size the plan reported is the
// size of the transaction that was sent.

import {
  addSignersToTransactionMessage,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import type { LiteSVM } from 'litesvm';
import { expect } from 'vitest';

import type { PlannedTransaction, PlanResult } from '../../src';
import { sendMessage, type Outcome } from './svm';

/** The plan's value, failing the test with the refusal if there is none. */
export function expectPlanned<T>(result: PlanResult<T>): T {
  if (!result.ok) {
    expect.fail(`Plan refused: ${JSON.stringify(result.refusal)}`);
  }
  return result.value;
}

function withLifetime(svm: LiteSVM, planned: PlannedTransaction) {
  return setTransactionMessageLifetimeUsingBlockhash(
    { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
    planned.message,
  );
}

/** Signs a planned transaction with `signer` (which must be the key the plan names) and sends it. */
export async function sendPlanned(
  svm: LiteSVM,
  planned: PlannedTransaction,
  signer: TransactionSigner,
): Promise<Outcome> {
  expect(signer.address).toBe(planned.signer.address);
  const message = pipe(withLifetime(svm, planned), (m) =>
    addSignersToTransactionMessage([signer], m),
  );
  const outcome = await sendMessage(svm, message);
  expect(outcome.size, 'the plan measured its own size').toBe(planned.size);
  return outcome;
}

/** Sends a plan's transactions in order, stopping at the first refusal. */
export async function sendAll(
  svm: LiteSVM,
  transactions: readonly PlannedTransaction[],
  signer: TransactionSigner,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const planned of transactions) {
    const outcome = await sendPlanned(svm, planned, signer);
    outcomes.push(outcome);
    if (!outcome.ok) {
      break;
    }
  }
  return outcomes;
}

export type Tables = Readonly<Record<Address, Address[]>>;

async function decodeWire(wire: string, tables: Tables): Promise<DecodedTransaction> {
  const decoded = await decodeTransaction(wire, (wanted) =>
    Promise.resolve(Object.fromEntries(wanted.map((at) => [at, tables[at] ?? []]))),
  );
  if (!decoded.ok) {
    expect.fail(`Did not decode: ${decoded.reason}`);
  }
  return decoded.value;
}

/** Any instructions, with a fee payer and no signatures, compiled and decoded as the browser would. */
export async function decodeInstructions(
  svm: LiteSVM,
  feePayer: Address,
  instructions: readonly Instruction[],
  tables: Tables = {},
): Promise<DecodedTransaction> {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(feePayer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, tables),
  );
  return decodeWire(getBase64EncodedWireTransaction(compileTransaction(message)), tables);
}

/**
 * The planned transaction as the browser receives it: compiled with a
 * blockhash, unsigned, in base64; then decoded by @voxsol/solana's decoder,
 * with lookup tables served from `tables` (the browser reads them itself).
 */
export async function decodePlanned(
  svm: LiteSVM,
  planned: PlannedTransaction,
  tables: Tables = {},
): Promise<DecodedTransaction> {
  const wire = getBase64EncodedWireTransaction(compileTransaction(withLifetime(svm, planned)));
  return decodeWire(wire, tables);
}
