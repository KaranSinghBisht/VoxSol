import type { Address } from '@solana/kit';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';
import { LAMPORTS_PER_SIGNATURE, type ObservedChange } from '@voxsol/solana/observe';
import type { GateCode } from './constants';

/** One signature and no priority fee. The sweep carries no compute-budget instruction. */
export const SWEEP_FEE = LAMPORTS_PER_SIGNATURE;

const TRANSFER = 2;
const TRANSFER_BYTES = 12;

export type SweepVerdict =
  { readonly ok: true; readonly amount: bigint } | { readonly ok: false; readonly code: GateCode };

function refused(code: GateCode): SweepVerdict {
  return { ok: false, code };
}

/** The device key is the only signer, and it pays the fee. A filled signature slot is not this permit. */
function signerProblem(transaction: DecodedTransaction, device: Address): GateCode | null {
  const signer = transaction.signers[0];
  if (transaction.signers.length !== 1 || signer === undefined || signer.address !== device) {
    return 'extra_signer';
  }
  if (signer.signed) return 'signature_present';
  if (transaction.feePayer !== device) return 'fee_payer';
  return null;
}

function transferAmount(data: Uint8Array): bigint | null {
  if (data.length !== TRANSFER_BYTES) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== TRANSFER) return null;
  return view.getBigUint64(4, true);
}

/** Exactly one System transfer. Anything else, including a second instruction, is refused. */
function onlyTransfer(transaction: DecodedTransaction): DecodedInstruction | GateCode {
  const instruction = transaction.instructions[0];
  if (transaction.instructions.length !== 1 || instruction === undefined)
    return 'sweep_instruction';
  if (instruction.programAddress !== SYSTEM_PROGRAM) return 'sweep_instruction';
  return instruction;
}

function endpoint(
  instruction: DecodedInstruction,
  device: Address,
  main: Address,
): GateCode | null {
  const source = instruction.accounts[0];
  const destination = instruction.accounts[1];
  if (source === undefined || destination === undefined || instruction.accounts.length !== 2) {
    return 'sweep_instruction';
  }
  if (source.address !== device || destination.address !== main) return 'sweep_destination';
  return null;
}

/** A writable account other than the device key and the main wallet, including one loaded from a lookup table. */
function otherWritable(transaction: DecodedTransaction, device: Address, main: Address): boolean {
  for (const account of transaction.accounts) {
    if (account.writable && account.address !== device && account.address !== main) return true;
  }
  for (const address of transaction.loadedAddresses.writable) {
    if (address !== device && address !== main) return true;
  }
  return false;
}

function amountProblem(amount: bigint, balance: bigint): GateCode | null {
  if (balance < SWEEP_FEE) return 'sweep_remainder';
  const room = balance - SWEEP_FEE;
  if (amount > room) return 'sweep_overdraw';
  if (amount < room) return 'sweep_remainder';
  return null;
}

/**
 * The sweep is one System transfer of the device key's whole balance less the
 * fee, to the main wallet. The device key is the only signer and the fee payer.
 */
export function checkSweepStatic(
  transaction: DecodedTransaction,
  device: Address,
  main: Address,
  balance: bigint,
): SweepVerdict {
  const signer = signerProblem(transaction, device);
  if (signer !== null) return refused(signer);
  const instruction = onlyTransfer(transaction);
  if (typeof instruction === 'string') return refused(instruction);
  const ends = endpoint(instruction, device, main);
  if (ends !== null) return refused(ends);
  if (otherWritable(transaction, device, main)) return refused('sweep_writable');
  const amount = transferAmount(instruction.data);
  if (amount === null) return refused('sweep_instruction');
  const sized = amountProblem(amount, balance);
  if (sized !== null) return refused(sized);
  return { ok: true, amount };
}

function lamportsAfter(observed: ObservedChange, address: Address): bigint | null {
  const row = observed.accounts.find((account) => account.address === address);
  if (row === undefined) return null;
  if (row.after === null) return 0n;
  return row.after.lamports;
}

/**
 * The device key ends at zero, and the main wallet gains exactly the transfer.
 * A closed device account is zero. The fee stayed with the network.
 */
export function judgeSweep(
  observed: ObservedChange,
  device: Address,
  amount: bigint,
): SweepVerdict {
  const left = lamportsAfter(observed, device);
  if (left === null) return refused('observation_incomplete');
  if (left !== 0n) return refused('sweep_remainder');
  const gain = observed.wallet.lamportsAfter - observed.wallet.lamportsBefore;
  if (gain !== amount) return refused('sweep_gain');
  return { ok: true, amount };
}
