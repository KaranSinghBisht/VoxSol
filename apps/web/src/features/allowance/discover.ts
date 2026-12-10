import { getAddressEncoder, type Address } from '@solana/kit';
import {
  findSwigAccounts,
  readAllowance,
  SWIG_PROGRAM_ADDRESS,
  type AllowanceView,
} from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { ID_DOMAIN } from './constants';

/**
 * Finding a user's allowance accounts from the main wallet alone. An id is
 * SHA-256(ID_DOMAIN, the wallet, one byte n), and the config account for that
 * id is a program derived address of the Swig program. Discovery derives
 * every n from 0 through 255 and reads each config address over the browser's
 * own connection. Agave allows 100 accounts in one getMultipleAccounts
 * (MAX_MULTIPLE_ACCOUNTS), so the 256 ids are three reads. A gap does not
 * end the scan: an earlier absent account can hide a later allowance.
 */

/** Agave's getMultipleAccounts limit (MAX_MULTIPLE_ACCOUNTS). */
const BATCH = 100;
/** One byte of index: n is 0 to 255. */
const MAX_IDS = 256;
/**
 * The config id in the account header: discriminator u8, bump u8, then 32
 * bytes. state.ts reads the role count at offset 34, the byte after this
 * id. readAllowance and decodeSwigState do not return it.
 */
const ID_OFFSET = 2;
const ID_LENGTH = 32;

const addressEncoder = getAddressEncoder();

/**
 * The 32-byte allowance id for a wallet and index: SHA-256(ID_DOMAIN, the
 * encoded wallet address, one byte n), no extra separator. n is 0 to 255.
 */
export async function allowanceId(main: Address, n: number): Promise<Uint8Array> {
  if (!Number.isInteger(n) || n < 0 || n > 255) {
    throw new RangeError('An allowance id index is one byte: 0 to 255.');
  }
  const seed = new Uint8Array(ID_DOMAIN.length + 32 + 1);
  seed.set(ID_DOMAIN, 0);
  seed.set(addressEncoder.encode(main), ID_DOMAIN.length);
  seed[ID_DOMAIN.length + 32] = n;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', seed));
}

/**
 * One allowance id's account.
 *
 * `ours` means role 0's authority is this wallet, and nothing more. It is
 * not permission to sign. Swig's create instruction does not need the root's
 * signature, so anyone can create an account rooted here, including one with
 * roles this app never added and a rent claimer that is not the main wallet.
 * Setup never reuses an existing account. Every signature is decided later,
 * by the gate's own checks. `rentClaimer` is who receives rent an exit
 * frees, so a later screen can say where that rent goes.
 */
export type ClassifiedAccount =
  | { readonly kind: 'absent'; readonly n: number; readonly config: Address }
  | {
      readonly kind: 'ours';
      readonly n: number;
      readonly config: Address;
      readonly view: AllowanceView;
      /** True when any role other than the root exists. */
      readonly hasRoles: boolean;
      /** Where Swig sends rent it frees. Not necessarily the main wallet. */
      readonly rentClaimer: Address | null;
    }
  /** Owned by the Swig program at the derived address, but this version cannot read it. */
  | { readonly kind: 'unreadable'; readonly n: number; readonly config: Address }
  /** Any other owner, or a root that is not the session wallet. Never signed for. */
  | { readonly kind: 'foreign'; readonly n: number; readonly config: Address };

export type Discovery =
  | {
      readonly ok: true;
      readonly accounts: readonly ClassifiedAccount[];
      /** The lowest absent id, or null when every id through 255 is present. */
      readonly nextAbsent: { readonly n: number; readonly config: Address } | null;
    }
  | { readonly ok: false; readonly problem: 'unavailable' };

/**
 * The browser's own read of the derived config addresses, in the order asked.
 * The slot is that call's context slot. An answer carries no address: the
 * address classified is the one this module derived for that position, and
 * the id classified is the one this module derived for that index.
 */
export type DiscoveryRead = (
  addresses: readonly Address[],
) => Promise<{ readonly slot: bigint; readonly accounts: readonly (RawAccount | null)[] }>;

interface DerivedId {
  readonly n: number;
  readonly id: Uint8Array;
  readonly config: Address;
}

function deriveRange(main: Address, start: number, count: number): Promise<readonly DerivedId[]> {
  return Promise.all(
    Array.from({ length: count }, async (_unused, index) => {
      const n = start + index;
      const id = await allowanceId(main, n);
      const { config } = await findSwigAccounts(id);
      return { n, id, config };
    }),
  );
}

/** A raw account, or null for none. Anything else is a malformed read. */
function isAccount(value: unknown): value is RawAccount | null {
  if (value === null) return true;
  if (typeof value !== 'object') return false;
  const account = value as Partial<RawAccount>;
  return (
    typeof account.lamports === 'bigint' &&
    account.lamports >= 0n &&
    typeof account.programOwner === 'string' &&
    typeof account.executable === 'boolean' &&
    account.data instanceof Uint8Array
  );
}

function usableRead(
  result: { readonly slot: bigint; readonly accounts: readonly (RawAccount | null)[] },
  count: number,
): boolean {
  if (typeof result.slot !== 'bigint' || result.slot < 0n) return false;
  if (result.accounts.length !== count) return false;
  for (let index = 0; index < count; index += 1) {
    if (!isAccount(result.accounts[index])) return false;
  }
  return true;
}

async function readBatch(
  read: DiscoveryRead,
  batch: readonly DerivedId[],
): Promise<{ readonly slot: bigint; readonly raws: readonly (RawAccount | null)[] } | null> {
  try {
    const result = await read(batch.map((entry) => entry.config));
    if (!usableRead(result, batch.length)) return null;
    return { slot: result.slot, raws: result.accounts };
  } catch {
    return null;
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/** The 32-byte id at the start of a config header, or null when it cannot fit. */
function storedId(data: Uint8Array): Uint8Array | null {
  if (data.length < ID_OFFSET + ID_LENGTH) return null;
  return data.subarray(ID_OFFSET, ID_OFFSET + ID_LENGTH);
}

/**
 * Owner and address are checked here. readAllowance checks neither: it only
 * reads bytes. The address is the one this module derived. The id in the
 * bytes must be the id derived for this index. A mismatch is not a kind of
 * account: the read is inconsistent, and the whole scan is unavailable.
 */
function classify(
  raw: RawAccount | null,
  entry: DerivedId,
  main: Address,
  slot: bigint,
): ClassifiedAccount | 'inconsistent' {
  const { n, config, id } = entry;
  if (raw === null) return { kind: 'absent', n, config };
  if (raw.programOwner !== SWIG_PROGRAM_ADDRESS) return { kind: 'foreign', n, config };
  let view: AllowanceView;
  try {
    view = readAllowance(raw.data, slot);
  } catch {
    return { kind: 'unreadable', n, config };
  }
  const found = storedId(raw.data);
  if (found === null || !sameBytes(found, id)) return 'inconsistent';
  if (view.root !== main) return { kind: 'foreign', n, config };
  return {
    kind: 'ours',
    n,
    config,
    view,
    hasRoles: view.roles.some((role) => role.id !== 0),
    rentClaimer: view.rentClaimer,
  };
}

/** Classifies one batch. The first absent id in it, or unavailable when a row disagrees with its id. */
function readRows(
  found: ClassifiedAccount[],
  raws: readonly (RawAccount | null)[],
  batch: readonly DerivedId[],
  main: Address,
  slot: bigint,
): DerivedId | null | 'unavailable' {
  let absent: DerivedId | null = null;
  for (const [index, entry] of batch.entries()) {
    const raw = raws[index];
    if (raw === undefined) return 'unavailable';
    const row = classify(raw, entry, main, slot);
    if (row === 'inconsistent') return 'unavailable';
    found.push(row);
    if (row.kind === 'absent' && absent === null) absent = entry;
  }
  return absent;
}

/**
 * Finds the user's allowance accounts from `main`. Every id from 0 through
 * 255 is read, and every account found is returned. nextAbsent is the lowest
 * absent id, or null when all 256 are present. A read that throws, whose
 * slot or accounts are not the shape asked for, or that pairs an account
 * with a different id than the one derived for that index, is `unavailable`.
 * That is a different answer from a scan that found no accounts.
 */
export async function discoverAllowances(main: Address, read: DiscoveryRead): Promise<Discovery> {
  const accounts: ClassifiedAccount[] = [];
  let nextAbsent: DerivedId | null = null;
  for (let start = 0; start < MAX_IDS; start += BATCH) {
    const count = Math.min(BATCH, MAX_IDS - start);
    const batch = await deriveRange(main, start, count);
    const readResult = await readBatch(read, batch);
    if (readResult === null) return { ok: false, problem: 'unavailable' };
    const absent = readRows(accounts, readResult.raws, batch, main, readResult.slot);
    if (absent === 'unavailable') return { ok: false, problem: 'unavailable' };
    if (nextAbsent === null) nextAbsent = absent;
  }
  return {
    ok: true,
    accounts,
    nextAbsent: nextAbsent === null ? null : { n: nextAbsent.n, config: nextAbsent.config },
  };
}
