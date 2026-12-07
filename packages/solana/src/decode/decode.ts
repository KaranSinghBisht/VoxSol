import { passes, refuse, type Checked } from '../refusal';
import { resolveAccounts, resolveInstructions } from './accounts';
import { loadAddresses, lookupTablesOf, type LookupTableLoader } from './lookup-tables';
import type { DecodedTransaction, MessageAccount, RequiredSigner } from './types';
import { parseWireTransaction } from './wire';

/**
 * The signer accounts lead the message, one per signature: parseWireTransaction
 * checked the counts agree, and resolveAccounts that there is at least one.
 */
function requiredSigners(
  accounts: readonly MessageAccount[],
  signatures: readonly Uint8Array[],
): RequiredSigner[] {
  return accounts.slice(0, signatures.length).map((account, index) => ({
    address: account.address,
    writable: account.writable,
    signed: signatures[index]?.some((byte) => byte !== 0) ?? false,
  }));
}

/**
 * Decodes a base64 wire transaction (legacy or v0) into what the runtime
 * would execute: the fee payer, the required signers and which of them have
 * signed, and every top-level instruction with its program, its accounts
 * (address, signer, writable) and its data.
 *
 * v0 lookup tables are resolved through `loadLookupTables`, which the caller
 * supplies (the browser reads them over its own RPC connection). A table the
 * loader can't supply, an index past a table's end, a program loaded from a
 * table, a duplicate account, a broken header or a non-canonical encoding is
 * a refusal with a fixed reason. It never throws for a bad transaction.
 */
export async function decodeTransaction(
  wire: string,
  loadLookupTables: LookupTableLoader,
): Promise<Checked<DecodedTransaction>> {
  const parts = parseWireTransaction(wire);
  if (!parts.ok) return parts;
  const { message, signatures, messageBytes } = parts.value;
  const loaded = await loadAddresses(message, loadLookupTables);
  if (!loaded.ok) return loaded;
  const accounts = resolveAccounts(message, loaded.value);
  if (!accounts.ok) return accounts;
  const instructions = resolveInstructions(message, accounts.value);
  if (!instructions.ok) return instructions;
  const signers = requiredSigners(accounts.value, signatures);
  const [feePayer] = signers;
  if (feePayer === undefined) return refuse('malformed_transaction');
  return passes({
    version: message.version,
    feePayer: feePayer.address,
    signers,
    accounts: accounts.value,
    instructions: instructions.value,
    lookupTables: lookupTablesOf(message),
    loadedAddresses: loaded.value,
    lifetimeToken: message.lifetimeToken,
    messageBytes,
    wire,
  });
}
