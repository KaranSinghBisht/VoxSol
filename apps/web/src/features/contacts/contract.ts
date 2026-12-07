import type { Address } from '@solana/kit';
import type { ContactRecord } from '@voxsol/solana/message';
import { z } from 'zod';
import {
  Base58Address,
  Base58Signature,
  IsoTime,
  SignableContactName,
} from '@/features/signing/wire-fields';

/**
 * The API contract for the signed address book, shared by the browser and
 * the server routes. Every body is JSON; every error is
 * `{ "error": <code> }` with one of the fixed codes below and its status;
 * nothing is cached. Each contact carries the wallet's signature over its
 * contact record (@voxsol/solana/message), which the browser verifies
 * against the session's own wallet before it treats the contact as usable,
 * so the server is trusted to store contacts, never to vouch for them.
 */

/** The most contacts one user keeps during the beta. */
export const MAX_CONTACTS = 100;

/** The server's ID for a stored contact: safe in a URL path as it is. */
export const ContactId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/**
 * A contact as the server returns it. Its fields are only bounded here, not
 * validated: the browser rebuilds the contact record from them and checks
 * the signature itself, and anything that fails is shown as invalid and can
 * only be removed. The wallet is not sent back: the browser uses its own.
 */
export const StoredContact = z.object({
  id: ContactId,
  name: z.string().max(256),
  address: z.string().max(64),
  signedAt: z.string().max(64),
  signature: z.string().max(128),
});
export type StoredContact = z.infer<typeof StoredContact>;

/** GET /api/contacts, 200: the user's contacts, oldest first. */
export const ContactsResponse = z.object({
  contacts: z.array(StoredContact).max(MAX_CONTACTS),
});

/**
 * POST /api/contacts: the contact record's fields and the wallet's
 * signature. The server rebuilds the exact bytes with
 * `buildSignedMessage(contactRecordOf(body))` and verifies them with
 * `verifySignedMessage(bytes, signature, { kind: 'contact_record', wallet })`,
 * after checking that `wallet` is the session user's embedded wallet, that
 * no stored name has the same contactNameKey (features/contacts/name-key.ts)
 * and that `signedAt` is recent. It stores the fields and the signature.
 */
export const AddContactRequest = z.strictObject({
  name: SignableContactName,
  address: Base58Address,
  wallet: Base58Address,
  signedAt: IsoTime,
  signature: Base58Signature,
});
export type AddContactRequest = z.infer<typeof AddContactRequest>;

/** POST /api/contacts, 201: the contact as stored. */
export const AddContactResponse = z.object({ contact: StoredContact });

/** DELETE /api/contacts/{id}, 200: the contact is gone. Removing needs no signature. */
export const RemoveContactResponse = z.object({ deleted: ContactId });

/** Every error the contact routes may answer with, and its status. */
export const CONTACT_ERRORS = {
  /** The body isn't JSON, or doesn't match AddContactRequest; or the ID is malformed. */
  invalid_request: 400,
  /** No valid access token. */
  unauthorized: 401,
  /** The user hasn't confirmed first use (POST /api/onboarding) yet. */
  onboarding_required: 403,
  /** `wallet` is not the session user's embedded wallet. */
  wrong_wallet: 403,
  /** DELETE: no contact with this ID belongs to the user. Unlike a missing route, it says so. */
  contact_not_found: 404,
  /** Another contact already has this name, compared by contactNameKey. */
  name_taken: 409,
  /** The address is the user's own wallet. */
  address_is_wallet: 409,
  /** The user already has MAX_CONTACTS contacts. */
  limit_reached: 409,
  /** Sanctions screening lists the address, or can't say. */
  address_blocked: 422,
  /** `signedAt` is too far in the past or the future. */
  stale_signature: 422,
  /** The signature doesn't verify over the rebuilt bytes. */
  signature_invalid: 422,
  /** Too many requests; Retry-After says when to come back. */
  rate_limited: 429,
  /** The server can't serve contacts now, such as with no database yet. */
  unavailable: 503,
} as const;
export type ContactError = keyof typeof CONTACT_ERRORS;

export const ContactErrorBody = z.object({
  error: z.enum(Object.keys(CONTACT_ERRORS) as [ContactError, ...ContactError[]]),
});

/** The path of one contact, for DELETE. */
export function contactPath(id: string): string {
  return `/api/contacts/${encodeURIComponent(id)}`;
}

/** The record a contact stands for, for `wallet`, ready for buildSignedMessage. */
export function contactRecordOf(
  wallet: Address,
  contact: { readonly name: string; readonly address: string; readonly signedAt: string },
): ContactRecord {
  return {
    kind: 'contact_record',
    wallet,
    name: contact.name,
    // Typed only: buildSignedMessage checks every field again, the address included.
    address: contact.address as Address,
    signedAt: contact.signedAt,
  };
}
