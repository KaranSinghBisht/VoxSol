import {
  getAddressDecoder,
  getBase64Encoder,
  isAddress,
  type Address,
  type GetMultipleAccountsApi,
  type Rpc,
} from '@solana/kit';
import { passes, refuse, type Checked } from '../refusal';
import type { SupportedCompiledMessage } from './wire';

/**
 * Loads the addresses stored in address lookup tables, keyed by table
 * address. The browser supplies its own, reading the tables over its own RPC
 * connection, so the server that built the transaction can't say what a
 * table holds. A table missing from the answer is a refusal.
 */
export type LookupTableLoader = (
  tables: readonly Address[],
) => Promise<Readonly<Record<Address, readonly Address[]>>>;

/** The address lookup table program: a table must be an account it owns. */
export const ADDRESS_LOOKUP_TABLE_PROGRAM =
  'AddressLookupTab1e1111111111111111111111111' as Address;

/**
 * A table's account data: a 56-byte header (a u32 tag, 1 for a lookup table,
 * then the deactivation slot, the last extended slot and its start index, the
 * optional authority and padding), then the addresses, 32 bytes each.
 */
const TABLE_HEADER_LENGTH = 56;
const LOOKUP_TABLE_TAG = 1;

/** The addresses a lookup table account holds, or null if it is not one. */
export function parseLookupTable(owner: string, data: Uint8Array): Address[] | null {
  if (owner !== ADDRESS_LOOKUP_TABLE_PROGRAM || data.length < TABLE_HEADER_LENGTH) return null;
  if ((data.length - TABLE_HEADER_LENGTH) % 32 !== 0) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, true) !== LOOKUP_TABLE_TAG) return null;
  const decoder = getAddressDecoder();
  const addresses: Address[] = [];
  for (let at = TABLE_HEADER_LENGTH; at < data.length; at += 32) {
    addresses.push(decoder.decode(data.subarray(at, at + 32)));
  }
  return addresses;
}

/**
 * A loader that reads the tables itself with one `getMultipleAccounts` call
 * (base64, `confirmed`) and refuses any account the address lookup table
 * program does not own. Kit's `fetchAddressesForLookupTables` does not check
 * the owner, so it is not used. A missing or foreign account leaves the table
 * out, which the decoder refuses as `lookup_table_unavailable`.
 */
export function createLookupTableLoader(rpc: Rpc<GetMultipleAccountsApi>): LookupTableLoader {
  return async (tables) => {
    const response = await rpc
      .getMultipleAccounts([...tables], { commitment: 'confirmed', encoding: 'base64' })
      .send();
    const loaded: Record<Address, readonly Address[]> = {};
    response.value.forEach((account, index) => {
      const table = tables[index];
      if (account === null || table === undefined) return;
      const data = Uint8Array.from(getBase64Encoder().encode(account.data[0]));
      const addresses = parseLookupTable(account.owner, data);
      if (addresses !== null) loaded[table] = addresses;
    });
    return loaded;
  };
}

/** The addresses a v0 message loads, writable ones first, as the runtime orders them. */
export interface LoadedAddresses {
  readonly writable: readonly Address[];
  readonly readonly: readonly Address[];
}

type Lookup = NonNullable<
  Extract<SupportedCompiledMessage, { version: 0 }>['addressTableLookups']
>[number];

const NO_ADDRESSES: LoadedAddresses = { writable: [], readonly: [] };

function lookupsOf(message: SupportedCompiledMessage): readonly Lookup[] {
  return message.version === 0 ? (message.addressTableLookups ?? []) : [];
}

async function loadTables(
  tables: readonly Address[],
  loader: LookupTableLoader,
): Promise<Checked<Readonly<Record<Address, readonly Address[]>>>> {
  try {
    return passes(await loader(tables));
  } catch {
    // The loader's own error (an RPC outage, a closed table) is not shown: a fixed code only.
    return refuse('lookup_table_unavailable');
  }
}

/** The entries of `table` at `indexes`, or a refusal if any index is past its end. */
function pick(table: readonly Address[], indexes: readonly number[]): Checked<Address[]> {
  const picked: Address[] = [];
  for (const index of indexes) {
    const address = table[index];
    if (address === undefined) return refuse('lookup_index_out_of_range');
    picked.push(address);
  }
  return passes(picked);
}

/** The loader's answer comes from an RPC: check its shape rather than trust its type. */
function isAddressList(value: unknown): value is readonly Address[] {
  if (!Array.isArray(value)) return false;
  const entries: readonly unknown[] = value;
  return entries.every((entry) => typeof entry === 'string' && isAddress(entry));
}

function tableOf(
  tables: Readonly<Record<Address, readonly Address[]>>,
  address: Address,
): readonly Address[] | null {
  if (!Object.hasOwn(tables, address)) return null;
  const table: unknown = tables[address];
  return isAddressList(table) ? table : null;
}

function resolveLookups(
  lookups: readonly Lookup[],
  tables: Readonly<Record<Address, readonly Address[]>>,
): Checked<LoadedAddresses> {
  const writable: Address[] = [];
  const readonly: Address[] = [];
  for (const lookup of lookups) {
    const table = tableOf(tables, lookup.lookupTableAddress);
    if (table === null) return refuse('lookup_table_unavailable');
    // The runtime refuses a lookup that loads nothing.
    if (lookup.writableIndexes.length + lookup.readonlyIndexes.length === 0) {
      return refuse('malformed_transaction');
    }
    const pickedWritable = pick(table, lookup.writableIndexes);
    if (!pickedWritable.ok) return pickedWritable;
    const pickedReadonly = pick(table, lookup.readonlyIndexes);
    if (!pickedReadonly.ok) return pickedReadonly;
    writable.push(...pickedWritable.value);
    readonly.push(...pickedReadonly.value);
  }
  return passes({ writable, readonly });
}

/**
 * Resolves a v0 message's lookups through the caller's loader: every
 * writable address from every table in order, then every read-only one, the
 * order the runtime uses. A table the loader can't supply, or an index past
 * the end of a table, is a refusal, never a guess.
 */
export async function loadAddresses(
  message: SupportedCompiledMessage,
  loader: LookupTableLoader,
): Promise<Checked<LoadedAddresses>> {
  const lookups = lookupsOf(message);
  if (lookups.length === 0) return passes(NO_ADDRESSES);
  const tables = await loadTables(
    lookups.map((lookup) => lookup.lookupTableAddress),
    loader,
  );
  if (!tables.ok) return tables;
  return resolveLookups(lookups, tables.value);
}

/** The lookup tables a message names, in order. */
export function lookupTablesOf(message: SupportedCompiledMessage): Address[] {
  return lookupsOf(message).map((lookup) => lookup.lookupTableAddress);
}
