import 'server-only';
import {
  applyContactChange,
  getAddressBook,
  verifiedContactChange,
  type AddressBook,
  type Db,
  type Queryable,
} from '@voxsol/db';
import { addressBookHash } from '@voxsol/solana/message';
import type { ScreeningVerdict } from '@/features/screening/screen';
import { answerOk, refuse } from '@/server/route-answers';
import { screeningAuditFields } from '@/server/route-screening';
import { isRecentlySigned, isSignedBy } from '@/server/signed-message';
import { writeRoute, type HandlerAnswer, type UserCall, type UserRoute } from '@/server/user-route';
import { bookChangeOf, BookChangeRequest, CONTACT_ERRORS, type ContactError } from '../contract';
import { bookContactsOf, changeProblem } from './change-checks';

export interface ChangeDeps {
  /** Reads the stored book; getAddressBook unless a test slips another device's change in. */
  readonly readBook?: (db: Db, userId: string) => Promise<AddressBook>;
}

type Call = UserCall<BookChangeRequest, undefined, ContactError>;
type Answer = HandlerAnswer<ContactError>;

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
    // Listed is refused; "cannot say" saves the contact: a send to it screens again.
    screening: 'refuse_listed',
    // A change number is used once: a retry after an unknown commit gets
    // change_conflict, and the browser reloads and sees whether it landed.
    idempotency: 'none',
    dbErrors: CHANGE_DB_ERRORS,
    handle: (call) => applyChange(call, deps),
  });
}

/** Checks one signed change against the stored book, screens an added address, then stores it. */
export async function applyChange(call: Call, deps: ChangeDeps): Promise<Answer> {
  const signed = await signatureProblem(call);
  if (signed !== null) return refuse(signed);
  const book = await (deps.readBook ?? getAddressBook)(call.db, call.user.id);
  const problem = await changeProblem(book, call.input, call.input.wallet);
  if (problem !== null) return refuse(problem);
  const screened = call.input.action === 'add' ? await call.screen([call.input.address]) : null;
  if (screened !== null && !screened.ok) {
    // Recorded in a transaction of its own, which never stands for the answer.
    await call.recordRefusal((tx) => auditChange(call, tx, screened.verdict, 'refused'));
    return refuse(screened.error);
  }
  return call.transaction((tx) => storeChange(call, tx, screened?.verdict ?? null));
}

/**
 * The signature checks, in order: the posted wallet is the one stored for
 * the user at first use, the signed time is recent, and the signature
 * verifies over the bytes rebuilt from the fields, for that wallet.
 */
async function signatureProblem({ user, input, now }: Call): Promise<ContactError | null> {
  if (user.walletAddress === null || input.wallet !== user.walletAddress) return 'wrong_wallet';
  if (!isRecentlySigned(input.signedAt, now())) return 'stale_signature';
  const signed = await isSignedBy(bookChangeOf(input), input.signature, input.wallet);
  return signed ? null : 'signature_invalid';
}

/**
 * Inside one transaction: stores the change (the database checks the number
 * again under the book's lock), recomputes the hash from the contacts the
 * database now holds, and refuses `book_mismatch` unless it is exactly the
 * book the user signed, which rolls the change back. Then the audit entry.
 */
async function storeChange(
  call: Call,
  tx: Queryable,
  verdict: ScreeningVerdict | null,
): Promise<Answer> {
  const { input, user } = call;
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
  const stored = await applyContactChange(tx, user.id, change);
  if ((await addressBookHash(bookContactsOf(stored))) !== input.bookAfter) {
    // Our checks agreed with the signed hash and the database derived another book.
    call.log('contacts.stored_book_mismatch', { change: input.change, action: input.action });
    return refuse('book_mismatch');
  }
  await auditChange(call, tx, verdict, 'stored');
  return answerOk({ change: input.change }, 201);
}

/** The signed change (never the name) and how screening answered, into the audit chain. */
async function auditChange(
  call: Call,
  tx: Queryable,
  verdict: ScreeningVerdict | null,
  decision: 'stored' | 'refused',
): Promise<void> {
  const { action, change, address, bookAfter, signedAt, signature } = call.input;
  await call.audit(tx, {
    kind: 'contact_change',
    proposalId: null,
    data: {
      decision,
      changeNumber: String(change),
      action,
      address,
      bookHash: bookAfter,
      signedAt,
      signature,
      ...screeningAuditFields(verdict),
    },
  });
}
