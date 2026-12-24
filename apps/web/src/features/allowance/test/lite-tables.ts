import { getAddressDecoder, type Address, type CompiledTransactionMessage } from '@solana/kit';
import type { LiteSVM } from 'litesvm';

/** Before the addresses in a lookup table's account: what it is, when it was extended, and by whom. */
const TABLE_HEADER_LENGTH = 56;
const ADDRESS_LENGTH = 32;

/** What a lookup table on the test chain holds. Nothing when there is no such table. */
function tableAt(svm: LiteSVM, at: Address): readonly Address[] {
  const account = svm.getAccount(at);
  if (!account.exists) return [];
  const { data } = account;
  const decoder = getAddressDecoder();
  const count = (data.length - TABLE_HEADER_LENGTH) / ADDRESS_LENGTH;
  return Array.from({ length: count }, (_, index) =>
    decoder.decode(data, TABLE_HEADER_LENGTH + index * ADDRESS_LENGTH),
  );
}

/** For tests: the lookup tables a transaction names, read from the test chain. */
export function tablesOn(svm: LiteSVM) {
  return (tables: readonly Address[]): Promise<Record<Address, readonly Address[]>> =>
    Promise.resolve(Object.fromEntries(tables.map((at) => [at, tableAt(svm, at)])));
}

/** The addresses a message takes from its tables, the writable ones of every table first. */
export function loadedBy(svm: LiteSVM, message: CompiledTransactionMessage) {
  const lookups = message.version === 0 ? (message.addressTableLookups ?? []) : [];
  const held = lookups.map((lookup) => ({
    ...lookup,
    addresses: tableAt(svm, lookup.lookupTableAddress),
  }));
  const pick = (addresses: readonly Address[], indexes: readonly number[]) =>
    indexes.flatMap((index) => addresses[index] ?? []);
  return {
    writable: held.flatMap((table) => pick(table.addresses, table.writableIndexes)),
    readonly: held.flatMap((table) => pick(table.addresses, table.readonlyIndexes)),
  };
}
