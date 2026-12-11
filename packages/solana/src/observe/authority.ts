import type { Address } from '@solana/kit';
import { SYSTEM_PROGRAM } from '../programs';
import { isPlainWallet, isUnopened, type AccountState, type TokenAccountState } from './accounts';
import type { AuthorityChange, AuthorityChangeKind, ClosedAccount, ObservedAccount } from './types';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** A delegate that is new, or the same delegate allowed more. Removing one is no change. */
function gainedDelegate(before: TokenAccountState | null, after: TokenAccountState): boolean {
  if (after.delegate === null) return false;
  if (before === null || after.delegate !== before.delegate) return true;
  return after.delegatedAmount > before.delegatedAmount;
}

function gainedCloseAuthority(before: TokenAccountState | null, after: TokenAccountState): boolean {
  return after.closeAuthority !== null && after.closeAuthority !== before?.closeAuthority;
}

/**
 * How a token account of the user's changed hands. A newly opened account is
 * compared with nothing, so a delegate or close authority it starts with
 * counts, and so does an owner other than the wallet. Lamports a stranger
 * sent to the address beforehand don't make it any less new (isUnopened).
 */
function tokenAccountChanges(
  wallet: Address,
  before: AccountState | null,
  after: AccountState,
): AuthorityChangeKind[] {
  const was = before?.token ?? null;
  const now = after.token;
  if (now === null) {
    const stillUnopened = isUnopened(before) && isUnopened(after);
    return before === null || stillUnopened ? [] : ['program_owner'];
  }
  const changes: AuthorityChangeKind[] = [];
  if (!isUnopened(before) && after.programOwner !== before?.programOwner) {
    changes.push('program_owner');
  }
  if (now.owner !== (was?.owner ?? wallet)) changes.push('owner');
  if (gainedDelegate(was, now)) changes.push('delegate');
  if (gainedCloseAuthority(was, now)) changes.push('close_authority');
  if (was !== null && !sameBytes(was.extensions, now.extensions)) changes.push('extensions');
  return changes;
}

/**
 * The wallet must stay a plain System account with no data. If it was
 * something else already (it never is for a Privy wallet), only a change counts.
 */
function walletChanges(before: AccountState | null, after: AccountState): AuthorityChangeKind[] {
  if (isPlainWallet(after)) return [];
  if (before !== null && !isPlainWallet(before)) {
    const changes: AuthorityChangeKind[] = [];
    if (after.programOwner !== before.programOwner || after.executable !== before.executable) {
      changes.push('program_owner');
    }
    if (after.dataLength !== before.dataLength) changes.push('wallet_data');
    return changes;
  }
  const stillSystem = after.programOwner === SYSTEM_PROGRAM && !after.executable;
  return [stillSystem ? 'wallet_data' : 'program_owner'];
}

/**
 * Every way the user's accounts change hands: the wallet assigned to another
 * program or given data; a token account given a new owner, delegate or
 * close authority, moved to another program, or (Token-2022) given changed
 * extensions.
 */
export function authorityChangesOf(
  walletAddress: Address,
  wallet: ObservedAccount,
  tokenAccounts: readonly ObservedAccount[],
): AuthorityChange[] {
  const changes: AuthorityChange[] = [];
  if (wallet.after !== null) {
    for (const change of walletChanges(wallet.before, wallet.after)) {
      changes.push({ address: wallet.address, change });
    }
  }
  for (const { address, before, after } of tokenAccounts) {
    if (after === null) continue;
    for (const change of tokenAccountChanges(walletAddress, before, after)) {
      changes.push({ address, change });
    }
  }
  return changes;
}

/**
 * The user's accounts that existed before and are gone after. An address
 * that held only lamports was never an account of theirs: a swap that opens
 * wrapped SOL there and closes it again closes nothing they had.
 */
export function closedAccountsOf(
  wallet: ObservedAccount,
  tokenAccounts: readonly ObservedAccount[],
): ClosedAccount[] {
  const closed: ClosedAccount[] = [];
  if (wallet.before !== null && wallet.after === null) {
    closed.push({ address: wallet.address, mint: null });
  }
  for (const { address, before, after } of tokenAccounts) {
    if (!isUnopened(before) && after === null) {
      closed.push({ address, mint: before?.token?.mint ?? null });
    }
  }
  return closed;
}
