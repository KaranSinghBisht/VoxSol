import { isSignature, type Address } from '@solana/kit';
import { contactNameKey, contactNameProblem } from '@voxsol/intents/contact-name';
import {
  addressBookHash,
  buildSignedMessage,
  isBookAction,
  verifySignedMessage,
  type AddressBookChange,
} from '@voxsol/solana/message';
import { signatureBytesOf } from '@/features/signing/wire-fields';
import { rememberNewest, type BookMemory } from './book-memory';
import type { BookResponse, ServedChange, ServedContact } from './contract';

/** A contact of a verified book. Set aside: shown, can be removed, can never be paid. */
export interface BookEntry {
  readonly name: string;
  readonly address: Address;
  /** `duplicate`: another contact's name compares the same; `name_rule`: the name fails today's rule. */
  readonly setAside: 'duplicate' | 'name_rule' | null;
}

/** Why a served book can't be used at all. */
export const UNUSABLE_REASONS = ['signature', 'book_mismatch', 'rolled_back'] as const;
export type UnusableReason = (typeof UNUSABLE_REASONS)[number];

export type BookState =
  | {
      readonly status: 'usable';
      readonly entries: readonly BookEntry[];
      /** The latest change's number; 0 for a book never changed. */
      readonly change: number;
      /** The latest change's signing time, or null for a book never changed. */
      readonly signedAt: string | null;
    }
  | { readonly status: 'unusable'; readonly reason: UnusableReason };

const unusable = (reason: UnusableReason): BookState => ({ status: 'unusable', reason });

/** The served change as the message it claims to be, for this wallet; null if it can't be one. */
function claimedChange(served: ServedChange, wallet: Address): AddressBookChange | null {
  if (!isBookAction(served.action) || !Number.isSafeInteger(served.change)) return null;
  return {
    kind: 'address_book_change',
    wallet,
    action: served.action,
    name: served.name,
    // Typed only: buildSignedMessage checks every field again, the address included.
    address: served.address as Address,
    change: served.change,
    bookAfter: served.bookAfter,
    signedAt: served.signedAt,
  };
}

async function signedByWallet(served: ServedChange, wallet: Address): Promise<boolean> {
  const claimed = claimedChange(served, wallet);
  const built = claimed === null ? null : buildSignedMessage(claimed);
  if (built?.ok !== true || !isSignature(served.signature)) return false;
  const expected = { kind: 'address_book_change', wallet } as const;
  const verified = await verifySignedMessage(
    built.value,
    signatureBytesOf(served.signature),
    expected,
  );
  return verified.ok;
}

function entriesOf(contacts: readonly ServedContact[]): BookEntry[] {
  const keys = contacts.map((each) => contactNameKey(each.name));
  return contacts.map((each, index) => ({
    name: each.name,
    address: each.address as Address,
    setAside:
      keys.indexOf(keys[index] ?? '') !== keys.lastIndexOf(keys[index] ?? '')
        ? 'duplicate'
        : contactNameProblem(each.name) === null
          ? null
          : 'name_rule',
  }));
}

/**
 * Whether a served book is the one this wallet signed last, checked in this
 * browser: the latest change carries the wallet's valid signature, the
 * served contacts hash to exactly the book that change signed, and its
 * number is not older than this device has seen (`memory`). Any failure
 * makes the whole book unusable. `wallet` must come from the Privy session
 * in this browser, never from a server.
 */
export async function verifyBook(
  served: BookResponse,
  wallet: Address,
  memory: BookMemory,
): Promise<BookState> {
  const seen = memory.read(wallet);
  const latest = served.latestChange;
  if (latest === null) {
    if (served.contacts.length > 0) return unusable('book_mismatch');
    return seen === null
      ? { status: 'usable', entries: [], change: 0, signedAt: null }
      : unusable('rolled_back');
  }
  if (!(await signedByWallet(latest, wallet))) return unusable('signature');
  if ((await addressBookHash(served.contacts)) !== latest.bookAfter)
    return unusable('book_mismatch');
  const older = seen !== null && latest.change < seen.change;
  const forked = seen?.change === latest.change && seen.bookAfter !== latest.bookAfter;
  if (older || forked) return unusable('rolled_back');
  rememberNewest(memory, wallet, { change: latest.change, bookAfter: latest.bookAfter });
  const entries = entriesOf(served.contacts);
  return { status: 'usable', entries, change: latest.change, signedAt: latest.signedAt };
}
