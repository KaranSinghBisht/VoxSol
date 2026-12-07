import 'server-only';
import {
  applyContactChange,
  getAddressBook,
  inTransaction,
  verifiedContactChange,
  type AddressBook,
  type Db,
} from '@voxsol/db';
import { addressBookHash } from '@voxsol/solana/message';
import type { ScreeningVerdict } from '@/features/screening/screen';
import { answerOk, refuse, type RouteAnswer } from '@/server/route-answers';
import { screeningAuditFields, type ScreenAddresses } from '@/server/route-screening';
import { isRecentlySigned, isSignedBy } from '@/server/signed-message';
import { writeRoute, type UserCall, type UserRoute } from '@/server/user-route';
import { bookChangeOf, BookChangeRequest, CONTACT_ERRORS, type ContactError } from '../contract';
import { bookContactsOf, changeProblem } from './change-checks';

export interface ChangeDeps {
  readonly screen: ScreenAddresses;
  /** Reads the stored book; getAddressBook unless a test slips another device's change in. */
  readonly readBook?: (db: Db, userId: string) => Promise<AddressBook>;
}

/**
 * What the database's own refusals mean to the client. Every one of them
 * comes after this route's checks passed on the book as it read it, so
 * another device changed the book in between: the number is taken
 * (change_conflict), or that device added the same name (name_taken) or
 * removed the same contact (contact_not_found). The browser reloads on each.
 */
export const CHANGE_DB_ERRORS = {
  contact_change_out_of_order: 'change_conflict',
  contact_change_replayed: 'change_conflict',
  contact_name_taken: 'name_taken',
  contact_not_found: 'contact_not_found',
  wallet_mismatch: 'wrong_wallet',
} as const;

/** POST /api/contacts/changes: stores one signed change (README.md). */
export function changeRoute(deps: ChangeDeps): UserRoute {
  return writeRoute({
    name: 'contacts.change',
    routePath: '/api/contacts/changes/route',
    errors: CONTACT_ERRORS,
    onboarding: 'required',
    input: BookChangeRequest,
    dbErrors: CHANGE_DB_ERRORS,
    handle: (call) => applyChange(call, deps),
  });
}

/** Checks one signed change against the stored book, screens an added address, then stores it. */
export async function applyChange(
  call: UserCall<BookChangeRequest>,
  deps: ChangeDeps,
): Promise<RouteAnswer<ContactError>> {
  const signed = await signatureProblem(call);
  if (signed !== null) return refuse(signed);
  const book = await (deps.readBook ?? getAddressBook)(call.db, call.user.id);
  const problem = await changeProblem(book, call.input, call.input.wallet);
  if (problem !== null) return refuse(problem);
  const verdict = call.input.action === 'add' ? await deps.screen([call.input.address]) : null;
  if (verdict?.outcome === 'listed') {
    auditChange(call, verdict, 'refused');
    return refuse('address_blocked');
  }
  if (!(await storeChange(call))) return refuse('book_mismatch');
  auditChange(call, verdict, 'stored');
  return answerOk({ change: call.input.change }, 201);
}

/**
 * The signature checks, in order: the posted wallet is the one stored for
 * the user at first use, the signed time is recent, and the signature
 * verifies over the bytes rebuilt from the fields, for that wallet.
 */
async function signatureProblem({
  user,
  input,
  now,
}: UserCall<BookChangeRequest>): Promise<ContactError | null> {
  if (user.walletAddress === null || input.wallet !== user.walletAddress) return 'wrong_wallet';
  if (!isRecentlySigned(input.signedAt, now())) return 'stale_signature';
  const signed = await isSignedBy(bookChangeOf(input), input.signature, input.wallet);
  return signed ? null : 'signature_invalid';
}

/** Raised inside the transaction to roll the change back. */
class StoredBookMismatch extends Error {
  override readonly name = 'StoredBookMismatch';
}

/**
 * Stores the change and, in the same transaction, recomputes the hash from
 * the contacts the database now holds: they must be exactly the book the
 * user signed, or nothing is kept (false: book_mismatch). The database
 * checks the number again under the book's lock, so of two devices that
 * read the same book, one lands and the other is refused (CHANGE_DB_ERRORS).
 */
async function storeChange({
  user,
  input,
  db,
  log,
}: UserCall<BookChangeRequest>): Promise<boolean> {
  const change = verifiedContactChange({
    changeNumber: input.change,
    action: input.action,
    name: input.name,
    address: input.address,
    bookHash: input.bookAfter,
    signer: input.wallet,
    signature: input.signature,
    signedAt: new Date(input.signedAt),
  });
  try {
    await inTransaction(db, async (tx) => {
      const stored = await applyContactChange(tx, user.id, change);
      const hash = await addressBookHash(bookContactsOf(stored));
      if (hash !== input.bookAfter) throw new StoredBookMismatch();
    });
    return true;
  } catch (error) {
    if (!(error instanceof StoredBookMismatch)) throw error;
    // Our checks agreed with the signed hash and the database derived another book: a bug.
    log('contacts.stored_book_mismatch', { change: input.change, action: input.action });
    return false;
  }
}

/** What the user signed (never the name, the address or the signature) and how screening answered. */
function auditChange(
  call: UserCall<BookChangeRequest>,
  verdict: ScreeningVerdict | null,
  decision: 'stored' | 'refused',
): void {
  const { action, change, signedAt } = call.input;
  const screening = verdict === null ? {} : screeningAuditFields(verdict);
  call.audit({
    event: 'contact_change',
    fields: { decision, action, change, signedAt, ...screening },
  });
}
