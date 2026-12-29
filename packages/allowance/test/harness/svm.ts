// A LiteSVM with the Swig program and the swap stand-in loaded, and one way
// to send a transaction that reports what the tests measure: its size, its
// account count, the compute it used, and, if it failed, which program failed
// and with what error.
//
// The Swig binary defaults to the committed fixture: the build swig-live.json
// pins, or the one it names as its test copy. VOXSOL_SWIG_SO points the same tests at another binary, such as the
// program read from mainnet by test:live.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  address,
  appendTransactionMessageInstructions,
  compileTransactionMessage,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type AddressesByLookupTableAddress,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';

import { JUPITER_PROGRAM_ADDRESS, SWIG_PROGRAM_ADDRESS } from '../../src';
import { u32, u64 } from '../../src/bytes';
import { builtinErrorName } from './errors';

/** Solana's packet limit for a serialized transaction (1,280 minus headers). */
export const TRANSACTION_SIZE_LIMIT = 1232;

export const COMPUTE_BUDGET_PROGRAM = address('ComputeBudget111111111111111111111111111111');
export const COMPUTE_UNIT_LIMIT = 1_400_000;
/** Micro-lamports per unit: small, but non-zero, as Helius Sender requires. */
export const COMPUTE_UNIT_PRICE = 1_000n;
/** The priority fee every send pays on top of 5,000 lamports per signature. */
export const PRIORITY_FEE = (BigInt(COMPUTE_UNIT_LIMIT) * COMPUTE_UNIT_PRICE) / 1_000_000n;

/** SetComputeUnitLimit and SetComputeUnitPrice, which every real send carries. */
export function computeBudgetInstructions(): Instruction[] {
  return [
    {
      programAddress: COMPUTE_BUDGET_PROGRAM,
      data: Uint8Array.from([2, ...u32(COMPUTE_UNIT_LIMIT)]),
    },
    {
      programAddress: COMPUTE_BUDGET_PROGRAM,
      data: Uint8Array.from([3, ...u64(COMPUTE_UNIT_PRICE)]),
    },
  ];
}

/** An account's data, failing the test if the account does not exist. */
export function accountData(svm: LiteSVM, at: Address): Uint8Array {
  const account = svm.getAccount(at);
  if (!account.exists) {
    throw new Error(`No account at ${at}`);
  }
  return account.data;
}

export function fixturePath(name: string): string {
  return fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
}

export const SWIG_SO = process.env.VOXSOL_SWIG_SO ?? fixturePath('swig.so');

/**
 * Swig at its mainnet address, and the swap stand-in at Jupiter's, so the
 * trade role's configuration is byte for byte what production would use.
 * The stand-in is not Jupiter: see test/programs/swap-standin.
 */
export function createSvm(): LiteSVM {
  const svm = new LiteSVM();
  svm.addProgram(SWIG_PROGRAM_ADDRESS, readFileSync(SWIG_SO));
  svm.addProgram(JUPITER_PROGRAM_ADDRESS, readFileSync(fixturePath('swap-standin.so')));
  return svm;
}

export interface Measured {
  /** Serialized transaction size in bytes; Solana's limit is 1,232. */
  readonly size: number;
  /** Accounts the transaction loads, static and through lookup tables. */
  readonly accounts: number;
  readonly logs: readonly string[];
}

export type Outcome =
  | (Measured & { readonly ok: true; readonly computeUnits: bigint })
  | (Measured & {
      readonly ok: false;
      readonly instruction: number | null;
      /**
       * The program whose own failure started the refusal: the first
       * "Program X failed" in the logs, so a code is read against the right
       * program (Swig's 12 and the token program's 12 are different errors).
       */
      readonly program: string | null;
      /** A custom code from `program`, such as one of SwigErrorCode. */
      readonly custom: number | null;
      /** A built-in error name, such as InsufficientFunds. */
      readonly builtin: string | null;
    });

export interface SendOptions {
  readonly lookupTables?: AddressesByLookupTableAddress;
  /** Prepend the compute-budget instructions (default true). */
  readonly computeBudget?: boolean;
}

// litesvm does not export its error classes, so they are told apart by
// shape: an instruction error has an index and an inner error.
interface InstructionError {
  readonly index: number;
  err(): unknown;
}

function isInstructionError(err: unknown): err is InstructionError {
  return typeof err === 'object' && err !== null && 'index' in err && 'err' in err;
}

function isCustom(err: unknown): err is { readonly code: number } {
  return typeof err === 'object' && err !== null && 'code' in err;
}

const FAILED = /^Program (\w+) failed: /;

function failingProgram(logs: readonly string[]): string | null {
  for (const line of logs) {
    const match = FAILED.exec(line);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return null;
}

function refusal(result: FailedTransactionMetadata, measured: Measured): Outcome {
  const err: unknown = result.err();
  const program = failingProgram(measured.logs);
  if (!isInstructionError(err)) {
    const name = typeof err === 'number' ? `TransactionError#${String(err)}` : String(err);
    return { ...measured, ok: false, instruction: null, program, custom: null, builtin: name };
  }
  const inner: unknown = err.err();
  const custom = isCustom(inner) ? inner.code : null;
  const builtin = typeof inner === 'number' ? builtinErrorName(inner) : null;
  return { ...measured, ok: false, instruction: err.index, program, custom, builtin };
}

export async function send(
  svm: LiteSVM,
  feePayer: TransactionSigner,
  instructions: readonly Instruction[],
  options: SendOptions = {},
): Promise<Outcome> {
  const budget = options.computeBudget === false ? [] : computeBudgetInstructions();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        m,
      ),
    (m) => appendTransactionMessageInstructions([...budget, ...instructions], m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, options.lookupTables ?? {}),
  );
  return sendMessage(svm, message);
}

type SignableMessage = Parameters<typeof signTransactionMessageWithSigners>[0] &
  Parameters<typeof compileTransactionMessage>[0];

/** Signs a message whose signers are attached, measures it, and sends it. */
export async function sendMessage(svm: LiteSVM, message: SignableMessage): Promise<Outcome> {
  const compiled = compileTransactionMessage(message);
  const tables = 'addressTableLookups' in compiled ? (compiled.addressTableLookups ?? []) : [];
  const lookedUp = tables.reduce(
    (sum, table) => sum + table.writableIndexes.length + table.readonlyIndexes.length,
    0,
  );
  const transaction = await signTransactionMessageWithSigners(message);
  const measured: Measured = {
    size: getTransactionEncoder().encode(transaction).length,
    accounts: compiled.staticAccounts.length + lookedUp,
    logs: [],
  };
  // LiteSVM runs oversized transactions that no validator would accept, so
  // the limit is enforced here, before sending.
  if (measured.size > TRANSACTION_SIZE_LIMIT) {
    return {
      ...measured,
      ok: false,
      instruction: null,
      program: null,
      custom: null,
      builtin: 'TooLarge',
    };
  }
  const result = svm.sendTransaction(transaction);
  // A fresh blockhash per send, so an identical retry is not "already processed".
  svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata) {
    return refusal(result, { ...measured, logs: result.meta().logs() });
  }
  return {
    ...measured,
    ok: true,
    computeUnits: result.computeUnitsConsumed(),
    logs: result.logs(),
  };
}
