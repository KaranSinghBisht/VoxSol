import { getAddressDecoder, type Address } from '@solana/kit';
import { SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { SWIG_DEPLOY_SLOT, SWIG_PROGRAM_DATA, UPGRADEABLE_LOADER } from './constants';

/**
 * Whether the Swig program on chain is the build the tests ran against, read
 * through the browser's own RPC connection. The pin is the program account
 * (owned by the upgradeable loader, executable, tag 2, pointing at the
 * program data account) and the first 12 bytes of the program data account
 * (owned by the loader, not executable, tag 3, deployed at SWIG_DEPLOY_SLOT).
 *
 * A passing pin returns the older of the two context slots and the source
 * both reads came from. Reads from two sources are unavailable: they are not
 * one node's answer. A node that is behind, or lying, can still answer with
 * the old headers. Only the on-chain caps bind at execution. Requiring the
 * pin to be no older than a simulation is the gate's job, later.
 *
 * The executable hash in swig-live.json is deliberately not checked here:
 * it is a release check the daily job and the coordinator run, not something
 * this browser reads. The slot, tag, owner and pointer are the pin.
 */

export type PinProblem = 'pin_mismatch' | 'unavailable';

export type PinResult =
  | { readonly ok: true; readonly slot: bigint; readonly source: string }
  | { readonly ok: false; readonly problem: PinProblem };

/** One account as the browser read it: the bytes, the context slot, and the endpoint. */
export interface PinAccount {
  readonly account: RawAccount | null;
  readonly contextSlot: bigint;
  readonly source: string;
}

/** The two reads the pin makes, injected so tests can answer without a network. */
export interface PinRead {
  /** getAccountInfo for the program account, full data. */
  program(address: Address): Promise<PinAccount>;
  /** getAccountInfo for the program data account, a 12-byte slice from offset 0. */
  programData(address: Address, dataSlice: { offset: number; length: number }): Promise<PinAccount>;
}

/** The program account's data is a tag u32 then the program data address (32 bytes). */
const PROGRAM_ACCOUNT_LENGTH = 36;
/** The program data slice carries a tag u32 then the deployment slot u64. */
const PROGRAM_DATA_SLICE_LENGTH = 12;

const addressDecoder = getAddressDecoder();

/** A u32 little-endian tag at the start of an account. Shorter than four bytes is not a tag. */
function tagAt(data: Uint8Array): number | null {
  if (data.length < 4) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
}

/** A u64 little-endian slot at offset 4 of the program data slice. */
function slotAt(data: Uint8Array): bigint | null {
  if (data.length < PROGRAM_DATA_SLICE_LENGTH) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
}

/** The program data address the program account points at, or null when it cannot be read. */
function pointedProgramData(data: Uint8Array): Address | null {
  if (data.length < PROGRAM_ACCOUNT_LENGTH) return null;
  return addressDecoder.decode(data.subarray(4, PROGRAM_ACCOUNT_LENGTH));
}

/** True when the program account is exactly the pin: loader-owned, executable, tag 2, right pointer. */
function programMatches(account: RawAccount): boolean {
  return (
    account.programOwner === UPGRADEABLE_LOADER &&
    account.executable &&
    tagAt(account.data) === 2 &&
    pointedProgramData(account.data) === SWIG_PROGRAM_DATA
  );
}

/** True when the program data slice is exactly the pin: loader-owned, not executable, tag 3, right slot. */
function programDataMatches(account: RawAccount): boolean {
  return (
    account.programOwner === UPGRADEABLE_LOADER &&
    !account.executable &&
    tagAt(account.data) === 3 &&
    slotAt(account.data) === SWIG_DEPLOY_SLOT
  );
}

/** A read that throws is unavailable. A throw from a matcher is left thrown. */
async function readOne(call: () => Promise<PinAccount>): Promise<PinAccount | 'unavailable'> {
  try {
    return await call();
  } catch {
    return 'unavailable';
  }
}

/** A context slot and a source this slice can hand to a later gate. */
function usable(read: PinAccount): boolean {
  return (
    typeof read.contextSlot === 'bigint' &&
    read.contextSlot >= 0n &&
    typeof read.source === 'string' &&
    read.source.length > 0
  );
}

function olderSlot(left: bigint, right: bigint): bigint {
  return left < right ? left : right;
}

/**
 * Reads the Swig program and its data through `read` and says whether the
 * pinned build is on chain. A read that throws, a slot that is not a
 * non-negative bigint, an empty source, or two different sources is
 * `unavailable`, never ok. A failed read is a different answer from a
 * program that does not match.
 */
export async function swigPin(read: PinRead): Promise<PinResult> {
  const program = await readOne(() => read.program(SWIG_PROGRAM_ADDRESS));
  if (program === 'unavailable' || !usable(program)) return { ok: false, problem: 'unavailable' };
  if (program.account === null || !programMatches(program.account)) {
    return { ok: false, problem: 'pin_mismatch' };
  }
  const data = await readOne(() =>
    read.programData(SWIG_PROGRAM_DATA, { offset: 0, length: PROGRAM_DATA_SLICE_LENGTH }),
  );
  if (data === 'unavailable' || !usable(data)) return { ok: false, problem: 'unavailable' };
  if (data.account === null || !programDataMatches(data.account)) {
    return { ok: false, problem: 'pin_mismatch' };
  }
  if (program.source !== data.source) return { ok: false, problem: 'unavailable' };
  return {
    ok: true,
    slot: olderSlot(program.contextSlot, data.contextSlot),
    source: program.source,
  };
}
