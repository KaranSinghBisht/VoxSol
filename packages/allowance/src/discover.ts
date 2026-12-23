import { getAddressEncoder, type Address } from '@solana/kit';
import type { RawAccount } from '@voxsol/solana/observe';
import { findSwigAccounts, SWIG_PROGRAM_ADDRESS } from './program';
import { readAllowance, type AllowanceView } from './read/allowance';

/**
 * An allowance id is SHA-256 of this domain, the wallet, and one byte n, with
 * no separator. Setup in the app takes the lowest absent id, so discovery
 * uses the same derivation or it would look in the wrong place.
 */
export const ID_DOMAIN = new TextEncoder().encode('voxsol:allowance:v1');

const READ_AT_ONCE = 20;
/** Twenty missing ids in a row ends the scan. Nobody closes that many in a row. */
const ABSENT_RUN_LIMIT = 20;
const MAX_IDS = 256;
/** discriminator, bump, then the 32-byte id. The role count sits at byte 34. */
const ID_OFFSET = 2;
const ID_LENGTH = 32;

const addressEncoder = getAddressEncoder();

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

export type ClassifiedAccount =
  | { readonly kind: 'absent'; readonly n: number; readonly config: Address }
  | {
      readonly kind: 'ours';
      readonly n: number;
      readonly config: Address;
      readonly view: AllowanceView;
      readonly hasRoles: boolean;
      readonly rentClaimer: Address | null;
      readonly data: Uint8Array;
    }
  | { readonly kind: 'unreadable'; readonly n: number; readonly config: Address }
  | { readonly kind: 'foreign'; readonly n: number; readonly config: Address };

export type Discovery =
  | {
      readonly ok: true;
      readonly accounts: readonly ClassifiedAccount[];
      readonly nextAbsent: { readonly n: number; readonly config: Address } | null;
    }
  | { readonly ok: false; readonly problem: 'unavailable' };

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
  return result.accounts.every((account) => isAccount(account));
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
  return left.every((byte, index) => byte === right[index]);
}

function storedId(data: Uint8Array): Uint8Array | null {
  if (data.length < ID_OFFSET + ID_LENGTH) return null;
  return data.subarray(ID_OFFSET, ID_OFFSET + ID_LENGTH);
}

/**
 * The address is the one this module derived. The id in the bytes must be
 * that id. A mismatch means the read and the derivation disagree, so the
 * whole scan is unavailable rather than an account of some other kind.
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
    data: Uint8Array.from(raw.data),
  };
}

interface BatchStep {
  readonly absentRun: number;
  readonly firstAbsent: DerivedId | null;
}

function readRows(
  found: ClassifiedAccount[],
  raws: readonly (RawAccount | null)[],
  batch: readonly DerivedId[],
  main: Address,
  slot: bigint,
  absentRun: number,
): BatchStep | 'unavailable' {
  let run = absentRun;
  let firstAbsent: DerivedId | null = null;
  for (const [index, entry] of batch.entries()) {
    const raw = raws[index];
    if (raw === undefined) return 'unavailable';
    const row = classify(raw, entry, main, slot);
    if (row === 'inconsistent') return 'unavailable';
    found.push(row);
    if (row.kind === 'absent') {
      run += 1;
      if (firstAbsent === null) firstAbsent = entry;
    } else {
      run = 0;
    }
  }
  return { absentRun: run, firstAbsent };
}

/**
 * Finds allowance accounts from the main wallet. A bad read is `unavailable`,
 * not an empty list. `maxIds` stops the scan early, for a reader that only
 * lists what is there and must cost one call. Anything that sets up, stops or
 * brings money home leaves it out, so it sees every id.
 */
export async function discoverAllowances(
  main: Address,
  read: DiscoveryRead,
  maxIds = MAX_IDS,
): Promise<Discovery> {
  if (!Number.isInteger(maxIds) || maxIds < 1 || maxIds > MAX_IDS) {
    throw new RangeError('A scan looks at 1 to 256 ids.');
  }
  const accounts: ClassifiedAccount[] = [];
  let nextAbsent: DerivedId | null = null;
  let absentRun = 0;
  for (let start = 0; start < maxIds && absentRun < ABSENT_RUN_LIMIT; start += READ_AT_ONCE) {
    const count = Math.min(READ_AT_ONCE, maxIds - start);
    const batch = await deriveRange(main, start, count);
    const readResult = await readBatch(read, batch);
    if (readResult === null) return { ok: false, problem: 'unavailable' };
    const step = readRows(accounts, readResult.raws, batch, main, readResult.slot, absentRun);
    if (step === 'unavailable') return { ok: false, problem: 'unavailable' };
    nextAbsent ??= step.firstAbsent;
    absentRun = step.absentRun;
  }
  return {
    ok: true,
    accounts,
    nextAbsent: nextAbsent === null ? null : { n: nextAbsent.n, config: nextAbsent.config },
  };
}
