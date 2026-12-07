import { ContactName } from '@voxsol/intents';
import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import {
  Base58Signature,
  Moment,
  parseInput,
  parseRow,
  RowId,
  SolanaAddress,
  StorableText,
  UserId,
} from '../schemas.ts';
import { contactNameKey } from './contact-key.ts';

const NewContact = z
  .strictObject({
    name: ContactName,
    address: SolanaAddress,
    /** The exact text the user's wallet signed. It must name the contact and its address. */
    signedMessage: StorableText.min(1).max(1000),
    /** The wallet's Ed25519 signature over signedMessage, in base58. */
    signature: Base58Signature,
    signedAt: Moment,
  })
  // Without both, the signature would not bind this name to this address.
  .refine(
    (contact) =>
      contact.signedMessage.includes(contact.address) &&
      contact.signedMessage.includes(contact.name),
  );

export type NewContact = z.input<typeof NewContact>;

const ContactRow = z
  .object({
    id: RowId,
    name: z.string(),
    address: z.string(),
    signed_message: z.string(),
    signature: z.string(),
    signed_at: z.date(),
    created_at: z.date(),
  })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    signedMessage: row.signed_message,
    signature: row.signature,
    signedAt: row.signed_at,
    createdAt: row.created_at,
  }));

/**
 * A saved contact. The browser must check `signature` over `signedMessage`
 * against the user's wallet before trusting `address`: this server could be
 * the one lying.
 */
export type Contact = z.output<typeof ContactRow>;

/**
 * Saves a signed contact. contact_name_taken if a contact of this user,
 * not removed, has the same name in compared form (see contactNameKey).
 * Checking the signature itself is the browser's job.
 */
export async function addContact(
  db: Queryable,
  userId: string,
  contact: NewContact,
  now: Date,
): Promise<Contact> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewContact, contact);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      insert into voxsol.contacts
        (user_id, name, name_key, address, signed_message, signature, signed_at, created_at)
      values (
        ${id}, ${input.name}, ${contactNameKey(input.name)}, ${input.address},
        ${input.signedMessage}, ${input.signature}, ${input.signedAt}, ${at}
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
      order by name_key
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
 * Marks the contact removed. The row stays, so proposals that named it
 * still say who they paid. contact_not_found if the user has no such
 * contact, or it is already removed.
 */
export async function removeContact(
  db: Queryable,
  userId: string,
  contactId: string,
  now: Date,
): Promise<void> {
  const id = parseInput(UserId, userId);
  const contact = parseInput(RowId, contactId);
  const at = parseInput(Moment, now);
  await guard(async () => {
    const rows = await db`
      update voxsol.contacts set removed_at = ${at}
      where id = ${contact} and user_id = ${id} and removed_at is null
      returning id
    `;
    if (rows.length === 0) throw new DbError('contact_not_found');
  });
}
