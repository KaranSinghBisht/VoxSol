import { ContactName } from '@voxsol/intents';
import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { Base58Signature, parseInput, parseRow, RowId, SolanaAddress, UserId } from '../schemas.ts';
import { contactNameKey } from './contact-key.ts';

const ContactFields = z.strictObject({
  name: ContactName,
  address: SolanaAddress,
  /** The wallet that signed: must be the user's own verified wallet. */
  signer: SolanaAddress,
  /** The exact bytes the wallet signed. */
  signedMessage: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.length >= 1 && bytes.length <= 1024),
  /** The wallet's Ed25519 signature over signedMessage, in base58. */
  signature: Base58Signature,
});

export type ContactFields = z.input<typeof ContactFields>;

declare const verifiedBrand: unique symbol;

/**
 * A contact record whose signature the caller has verified. The only way to
 * make one is verifiedContact(), which a route calls after
 * @voxsol/solana/message has checked that `signature` is `signer`'s over
 * exactly `signedMessage`, and that the message names exactly `name` and
 * `address`. This package can't check that itself, so the type makes
 * skipping it a deliberate act instead of an accident.
 */
export type VerifiedContact = z.output<typeof ContactFields> & { readonly [verifiedBrand]: true };

/**
 * Marks a contact record as verified. Call it only with the fields the
 * signed-message verifier returned, after it accepted them. It checks their
 * shapes, not the signature.
 */
export function verifiedContact(fields: ContactFields): VerifiedContact {
  return parseInput(ContactFields, fields) as VerifiedContact;
}

const ContactRow = z
  .object({
    id: RowId,
    name: z.string(),
    address: z.string(),
    signer: z.string(),
    signed_message: z.instanceof(Uint8Array),
    signature: z.string(),
    created_at: z.date(),
  })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    signer: row.signer,
    signedMessage: new Uint8Array(row.signed_message),
    signature: row.signature,
    createdAt: row.created_at,
  }));

/**
 * A saved contact. The browser must check `signature` over `signedMessage`
 * against the user's wallet before trusting `address`: this server could be
 * the one lying.
 */
export type Contact = z.output<typeof ContactRow>;

/**
 * Saves a contact whose signature the route has verified (see
 * VerifiedContact). The database refuses a signer that is not this user's
 * own verified wallet (wallet_mismatch), and a name that matches one of the
 * user's live contacts in compared form (contact_name_taken; see
 * contactNameKey).
 */
export async function addContact(
  db: Queryable,
  userId: string,
  contact: VerifiedContact,
): Promise<Contact> {
  const id = parseInput(UserId, userId);
  const input = parseInput(ContactFields, contact);
  return guard(async () => {
    const rows = await db`
      insert into voxsol.contacts
        (user_id, name, name_key, address, signer, signed_message, signature)
      values (
        ${id}, ${input.name}, ${contactNameKey(input.name)}, ${input.address}, ${input.signer},
        ${Buffer.from(input.signedMessage)}, ${input.signature}
      )
      returning *
    `;
    return parseRow(ContactRow, rows[0]);
  });
}

/** The user's contacts that are not removed, by name. */
export async function listContacts(db: Queryable, userId: string): Promise<Contact[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.contacts
      where user_id = ${id} and removed_at is null
      order by name_key, id
    `;
    return rows.map((row) => parseRow(ContactRow, row));
  });
}

/** The user's contact with this name in compared form, or null. For resolving an intent's contact. */
export async function findContactByName(
  db: Queryable,
  userId: string,
  name: string,
): Promise<Contact | null> {
  const id = parseInput(UserId, userId);
  const key = contactNameKey(parseInput(ContactName, name));
  return guard(async () => {
    const rows = await db`
      select * from voxsol.contacts
      where user_id = ${id} and name_key = ${key} and removed_at is null
    `;
    return rows[0] === undefined ? null : parseRow(ContactRow, rows[0]);
  });
}

/** The user's contact with this ID, or null if there is none or it was removed. */
export async function getContact(
  db: Queryable,
  userId: string,
  contactId: string,
): Promise<Contact | null> {
  const id = parseInput(UserId, userId);
  const contact = parseInput(RowId, contactId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.contacts
      where id = ${contact} and user_id = ${id} and removed_at is null
    `;
    return rows[0] === undefined ? null : parseRow(ContactRow, rows[0]);
  });
}

/**
 * Marks the contact removed, for good. The row stays, so proposals that
 * named it still say who they paid. contact_not_found if the user has no
 * such contact, or it is already removed.
 */
export async function removeContact(
  db: Queryable,
  userId: string,
  contactId: string,
): Promise<void> {
  const id = parseInput(UserId, userId);
  const contact = parseInput(RowId, contactId);
  await guard(async () => {
    const rows = await db`
      update voxsol.contacts set removed_at = voxsol.clock()
      where id = ${contact} and user_id = ${id} and removed_at is null
      returning id
    `;
    if (rows.length === 0) throw new DbError('contact_not_found');
  });
}
