import type { Address } from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { parseTokenAccount, type RawAccount } from '@voxsol/solana/observe';
import type { GateCode } from './constants';

/**
 * The payee's account, read here, before the device key signs. An address
 * derived from the contact is not enough: the account must be the token
 * program's, for this mint, owned by the contact's own wallet.
 */
export function payeeCode(
  account: RawAccount | null,
  contact: Address,
  mint: Address,
): GateCode | null {
  if (account === null) return 'payee_no_account';
  if (account.programOwner !== TOKEN_PROGRAM_ADDRESS) return 'payee_program';
  const parsed = parseTokenAccount(account);
  if (parsed === null) return 'payee_program';
  if (parsed.mint !== mint) return 'payee_mint';
  if (parsed.owner !== contact) return 'payee_owner';
  return null;
}

/** The same account after simulation. A changed owner, mint or program is not the one that was read. */
export function payeeStill(
  before: RawAccount,
  after: RawAccount | null,
  contact: Address,
  mint: Address,
): GateCode | null {
  if (after === null) return 'payee_changed';
  if (after.programOwner !== before.programOwner) return 'payee_changed';
  const prev = parseTokenAccount(before);
  const next = parseTokenAccount(after);
  if (prev === null || next === null) return 'payee_changed';
  if (next.owner !== prev.owner || next.owner !== contact) return 'payee_changed';
  if (next.mint !== prev.mint || next.mint !== mint) return 'payee_changed';
  return null;
}
