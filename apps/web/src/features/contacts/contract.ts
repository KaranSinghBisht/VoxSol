import type { AddressBookChange } from '@voxsol/solana/message';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { Base58Address, Base58Signature, BookName, IsoTime } from '@/features/signing/wire-fields';

/**
 * The API contract for the signed address book, shared by the browser and
 * the server routes. Every body is JSON; every error is
 * `{ "error": <code> }` with one of the fixed codes below and its status;
 * nothing is cached.
 *
 * The book is a numbered list of changes, each signed by the user's wallet
 * with the state of the whole book after it (@voxsol/solana/message: the
 * `address_book_change` message, its canonical form addressBookText and
 * hash addressBookHash, and bookAfterChange). The server stores the changes
 * and the contacts they leave; it is trusted to store them, never to vouch
 * for them: the browser checks the latest change's signature against the
 * session's own wallet, recomputes the hash from the contacts it is served,
 * and refuses a change number older than it has seen.
 */

/** The most contacts one user keeps during the beta. */
export const MAX_CONTACTS = 100;

/** The largest change number: 2^53 - 1, so it is exact as a JSON number. */
export const MAX_CHANGE_NUMBER = Number.MAX_SAFE_INTEGER;

export const BOOK_ACTIONS = ['add', 'remove'] as const;

/** A change number: 1 for a book's first change, then the previous one plus 1. */
export const ChangeNumber = z.number().int().min(1).max(MAX_CHANGE_NUMBER);

/** addressBookHash: SHA-256 of the canonical form, 64 lowercase hex digits. */
export const BookHash = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * A contact in the book as the server returns it. Only bounded here: the
 * browser recomputes the book's hash from exactly these strings.
 */
export const ServedContact = z.object({
  name: z.string().max(256),
  address: z.string().max(64),
});
export type ServedContact = z.infer<typeof ServedContact>;

/** The latest change as the server returns it, bounded only: the browser verifies it. */
export const ServedChange = z.object({
  action: z.string().max(16),
  name: z.string().max(256),
  address: z.string().max(64),
  change: z.number(),
  bookAfter: z.string().max(64),
  signedAt: z.string().max(64),
  signature: z.string().max(128),
});
export type ServedChange = z.infer<typeof ServedChange>;

/**
 * GET /api/contacts, 200: the contacts the latest change leaves, in any
 * order, and that change with its signature. A book that was never changed
 * has no contacts and `latestChange: null`. The wallet is not sent back:
 * the browser uses its own.
 */
export const BookResponse = z.object({
  contacts: z.array(ServedContact).max(MAX_CONTACTS),
  latestChange: ServedChange.nullable(),
});
export type BookResponse = z.infer<typeof BookResponse>;

/**
 * POST /api/contacts/changes: one signed change. The server rebuilds the
 * exact bytes with `buildSignedMessage(bookChangeOf(body))` and verifies
 * them with `verifySignedMessage(bytes, signature, { kind:
 * 'address_book_change', wallet })`, after checking that `wallet` is the
 * session user's embedded wallet and `signedAt` is recent. Then, in one
 * transaction: `change` must be the stored latest number plus 1 (1 for a
 * new book), `bookAfterChange(storedContacts, body)` must apply, and
 * `addressBookHash` of its result must equal `bookAfter`; it stores the
 * change and the contacts it leaves. A change number is never reused.
 *
 * The canonical form sorts its lines by their UTF-8 bytes, compared byte by
 * byte as unsigned numbers: not by UTF-16 code units (JavaScript's default
 * sort, which puts an emoji before U+E000 to U+FFFF), not by locale and not
 * by name key. Use addressBookText itself rather than re-implementing it.
 *
 * For the server lane: @voxsol/db's `verifiedContactChange` input names
 * three of these fields differently. The route maps `change` to
 * `changeNumber`, `bookAfter` to `bookHash` and `wallet` to `signer`, and
 * after applying the change it must recompute addressBookHash from the
 * database's own contacts, compare it with the signed `bookAfter`, and
 * refuse with `book_mismatch` (409) when they differ, inside the same
 * transaction. @voxsol/db keeps its own name key for lookups, without the
 * look-alike folding of contactNameKey in @voxsol/intents: the route must
 * also apply bookAfterChange, so a name in use under either key is refused.
 */
export const BookChangeRequest = z.strictObject({
  action: z.enum(BOOK_ACTIONS),
  name: BookName,
  address: Base58Address,
  change: ChangeNumber,
  bookAfter: BookHash,
  wallet: Base58Address,
  signedAt: IsoTime,
  signature: Base58Signature,
});
export type BookChangeRequest = z.infer<typeof BookChangeRequest>;

/** POST /api/contacts/changes, 201: the change is stored and is now the latest. */
export const BookChangeResponse = z.object({ change: ChangeNumber });

/**
 * Every error the contact routes may answer with, and its status: the route
 * kit's own (KIT_ERRORS: invalid_request, unauthorized, forbidden_origin,
 * onboarding_required, method_not_allowed, idempotency_key_reused,
 * rate_limited, internal_error, unavailable, not_configured; 503
 * `not_configured` means contacts aren't available yet) and these.
 */
export const CONTACT_ERRORS = {
  ...KIT_ERRORS,
  /** `wallet` is not the session user's embedded wallet. */
  wrong_wallet: 403,
  /** `change` is not the stored latest number plus 1: another device changed the book. Reload. */
  change_conflict: 409,
  /** `bookAfter` is not the hash of the stored book with this change applied. */
  book_mismatch: 409,
  /** Adding: another contact already has this name, compared by contactNameKey. */
  name_taken: 409,
  /** Adding: the name fails today's contact-name rule (contactNameProblem in @voxsol/intents). */
  invalid_name: 422,
  /** Removing: the book holds no contact with exactly this name and address. */
  contact_not_found: 409,
  /** Adding the user's own wallet. */
  address_is_wallet: 409,
  /** Adding past MAX_CONTACTS. */
  limit_reached: 409,
  /**
   * Adding an address sanctions screening lists. Only a listed address is
   * refused: when screening can't say (no current list) the contact is
   * saved, every send to it screens again and refuses unless clear, and the
   * screen must never present a saved contact as checked.
   */
  address_blocked: 422,
  /** `signedAt` is too far in the past or the future. */
  stale_signature: 422,
  /** The signature doesn't verify over the rebuilt bytes. */
  signature_invalid: 422,
} as const;
export type ContactError = keyof typeof CONTACT_ERRORS;

export const ContactErrorBody = z.object({
  error: z.enum(Object.keys(CONTACT_ERRORS) as [ContactError, ...ContactError[]]),
});

/** The message a request stands for, ready for buildSignedMessage. */
export function bookChangeOf(request: BookChangeRequest): AddressBookChange {
  return {
    kind: 'address_book_change',
    wallet: request.wallet,
    action: request.action,
    name: request.name,
    address: request.address,
    change: request.change,
    bookAfter: request.bookAfter,
    signedAt: request.signedAt,
  };
}
