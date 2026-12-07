import type { Address } from '@solana/kit';
import { passes, refuse, type Checked } from '../refusal';
import type { LoadedAddresses } from './lookup-tables';
import type { DecodedInstruction, MessageAccount } from './types';
import type { SupportedCompiledMessage } from './wire';

/** Account indexes are one byte, so a transaction can name at most 256 accounts. */
const MAX_ACCOUNTS = 256;

type Header = SupportedCompiledMessage['header'];
type CompiledInstruction = SupportedCompiledMessage['instructions'][number];

/**
 * The header rules the runtime's sanitizer applies: at least one signer, the
 * fee payer writable, and no more read-only accounts than there are.
 */
function headerIsSound(header: Header, staticCount: number): boolean {
  const { numSignerAccounts, numReadonlySignerAccounts, numReadonlyNonSignerAccounts } = header;
  return (
    numSignerAccounts >= 1 &&
    numSignerAccounts <= staticCount &&
    numReadonlySignerAccounts < numSignerAccounts &&
    numReadonlyNonSignerAccounts <= staticCount - numSignerAccounts
  );
}

/** A static account's role, from its position and the header. */
function staticAccount(address: Address, index: number, header: Header, count: number) {
  const signer = index < header.numSignerAccounts;
  const writable = signer
    ? index < header.numSignerAccounts - header.numReadonlySignerAccounts
    : index < count - header.numReadonlyNonSignerAccounts;
  return { address, signer, writable, fromLookupTable: false };
}

function loadedAccounts(loaded: LoadedAddresses): MessageAccount[] {
  return [
    ...loaded.writable.map((address) => ({
      address,
      signer: false,
      writable: true,
      fromLookupTable: true,
    })),
    ...loaded.readonly.map((address) => ({
      address,
      signer: false,
      writable: false,
      fromLookupTable: true,
    })),
  ];
}

/**
 * Every account the message names, in the runtime's order: static accounts
 * with roles from the header, then writable and read-only lookups. A broken
 * header, more than 256 accounts or any address twice is a refusal.
 */
export function resolveAccounts(
  message: SupportedCompiledMessage,
  loaded: LoadedAddresses,
): Checked<MessageAccount[]> {
  const { header, staticAccounts } = message;
  if (!headerIsSound(header, staticAccounts.length)) return refuse('malformed_transaction');
  const accounts = [
    ...staticAccounts.map((address, index) =>
      staticAccount(address, index, header, staticAccounts.length),
    ),
    ...loadedAccounts(loaded),
  ];
  if (accounts.length > MAX_ACCOUNTS) return refuse('malformed_transaction');
  const unique = new Set(accounts.map((account) => account.address));
  if (unique.size !== accounts.length) return refuse('duplicate_account');
  return passes(accounts);
}

/**
 * The program must be a static account other than the fee payer: the runtime
 * never loads a program from a lookup table.
 */
function programOf(
  instruction: CompiledInstruction,
  accounts: readonly MessageAccount[],
  staticCount: number,
): Checked<Address> {
  const index = instruction.programAddressIndex;
  if (index >= staticCount) {
    return refuse(index < accounts.length ? 'program_from_lookup_table' : 'malformed_transaction');
  }
  const program = accounts[index];
  if (index === 0 || program === undefined) return refuse('malformed_transaction');
  return passes(program.address);
}

function resolveInstruction(
  instruction: CompiledInstruction,
  accounts: readonly MessageAccount[],
  staticCount: number,
): Checked<DecodedInstruction> {
  const program = programOf(instruction, accounts, staticCount);
  if (!program.ok) return program;
  const refs = [];
  for (const index of instruction.accountIndices ?? []) {
    const account = accounts[index];
    if (account === undefined) return refuse('malformed_transaction');
    refs.push({ address: account.address, signer: account.signer, writable: account.writable });
  }
  return passes({
    programAddress: program.value,
    accounts: refs,
    data: Uint8Array.from(instruction.data ?? []),
  });
}

/** Every top-level instruction, with its program and accounts resolved to addresses. */
export function resolveInstructions(
  message: SupportedCompiledMessage,
  accounts: readonly MessageAccount[],
): Checked<DecodedInstruction[]> {
  const resolved: DecodedInstruction[] = [];
  for (const instruction of message.instructions) {
    const each = resolveInstruction(instruction, accounts, message.staticAccounts.length);
    if (!each.ok) return each;
    resolved.push(each.value);
  }
  return passes(resolved);
}
