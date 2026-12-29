import { ContactName } from '@voxsol/intents';
import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { parseVerifiedChange, type VerifiedContactChange } from './contact-change.ts';
import { contactNameKey } from './contact-key.ts';

/** A time as Postgres writes it into JSON, read back as a Date. */
const JsonTime = z.string().transform((text, ctx) => {
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) ctx.addIssue({ code: 'custom', message: 'time' });
  return time;
});

const ContactRow = z
  .object({ id: RowId, name: z.string(), address: z.string(), created_at: JsonTime })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    createdAt: row.created_at,
  }));

/** A contact in the user's book now. */
export type Contact = z.output<typeof ContactRow>;

const ChangeRow = z
  .object({
    change_number: z.string().regex(/^[1-9][0-9]{0,15}$/),
    action: z.enum(['add', 'remove']),
    name: z.string(),
    address: z.string(),
    book_hash: z.string(),
    signer: z.string(),
    signature: z.string(),
    signed_at: JsonTime,
    received_at: JsonTime,
  })
  .transform((row) => ({
    changeNumber: Number(row.change_number),
    action: row.action,
    name: row.name,
    address: row.address,
    bookHash: row.book_hash,
    signer: row.signer,
    signature: row.signature,
    signedAt: row.signed_at,
    receivedAt: row.received_at,
  }));

/** One signed change, as stored. */
export type ContactChange = z.output<typeof ChangeRow>;

/**
 * The book as the browser verifies it: the live contacts, and the latest
 * change, whose signature covers `bookHash`, the hash of exactly these
 * contacts. Null `latest` means the user has never changed the book.
 */
export interface AddressBook {
  readonly contacts: readonly Contact[];
  readonly latest: ContactChange | null;
}

const BookRow = z.object({ contacts: z.array(z.unknown()), latest: z.unknown().nullable() });

/** The book in one statement, so the contacts and the latest change come from one snapshot. */
async function readBook(db: Queryable, userId: string): Promise<AddressBook> {
  const rows = await db`
    select
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'address', c.address, 'created_at', c.created_at
        ) order by c.name_key, c.id)
        from voxsol.contacts c
        where c.user_id = ${userId} and c.removed_by is null
      ), '[]'::jsonb) as contacts,
      (
        select jsonb_build_object(
          'change_number', h.change_number::text, 'action', h.action, 'name', h.name,
          'address', h.address, 'book_hash', h.book_hash, 'signer', h.signer,
          'signature', h.signature, 'signed_at', h.signed_at, 'received_at', h.received_at
        )
        from voxsol.contact_changes h
        where h.user_id = ${userId}
        order by h.change_number desc
        limit 1
      ) as latest
  `;
  const book = parseRow(BookRow, rows[0]);
  return {
    contacts: book.contacts.map((contact) => parseRow(ContactRow, contact)),
    latest: book.latest === null ? null : parseRow(ChangeRow, book.latest),
  };
}

/** The user's live contact whose name matches in this package's stricter form, if any. */
async function liveNamed(db: Queryable, userId: string, name: string): Promise<Contact | null> {
  const key = contactNameKey(name);
  const { contacts } = await readBook(db, userId);
  return contacts.find((contact) => contactNameKey(contact.name) === key) ?? null;
}

/**
 * Applies one signed change to the user's book, atomically. The database
 * checks it is the next change by number (contact_change_out_of_order:
 * reload the book and sign again), that its signature was never stored
 * before (contact_change_replayed), that the signer is the user's own
 * verified wallet (wallet_mismatch), that an `add` names no live contact
 * in its compared form and a `remove` names a live contact by name and
 * address (contact_name_taken, contact_not_found). On top, under the
 * book's lock, an `add` is also refused if its name matches a live one in
 * this package's stricter form (contactNameKey). On any refusal nothing is
 * stored. Returns the book after the change.
 */
export async function applyContactChange(
  db: Queryable,
  userId: string,
  change: VerifiedContactChange,
): Promise<AddressBook> {
  const id = parseInput(UserId, userId);
  const input = parseVerifiedChange(change);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await tx`select voxsol.lock_address_book(${id})`;
      if (input.action === 'add' && (await liveNamed(tx, id, input.name)) !== null) {
        throw new DbError('contact_name_taken');
      }
      await tx`
        insert into voxsol.contact_changes (
          user_id, change_number, action, name, address, book_hash, signer, signature, signed_at
        ) values (
          ${id}, ${input.changeNumber}, ${input.action}, ${input.name}, ${input.address},
          ${input.bookHash}, ${input.signer}, ${input.signature}, ${input.signedAt}
        )
      `;
      return readBook(tx, id);
    }),
  );
}

/** The user's book now: live contacts by name, and the latest signed change. */
export async function getAddressBook(db: Queryable, userId: string): Promise<AddressBook> {
  const id = parseInput(UserId, userId);
  return guard(() => readBook(db, id));
}

const HistoryOptions = z.strictObject({
  limit: z.int().min(1).max(100),
  /** Only changes after this number: pass the last one seen to page. */
  after: z.int().min(0).optional(),
});

/** The user's signed changes, oldest first, `limit` at a time: the book's audit trail. */
export async function listContactChanges(
  db: Queryable,
  userId: string,
  options: z.input<typeof HistoryOptions>,
): Promise<ContactChange[]> {
  const id = parseInput(UserId, userId);
  const { limit, after } = parseInput(HistoryOptions, options);
  return guard(async () => {
    const rows = await db`
      select change_number::text as change_number, action, name, address, book_hash, signer,
        signature, to_jsonb(signed_at) #>> '{}' as signed_at,
        to_jsonb(received_at) #>> '{}' as received_at
      from voxsol.contact_changes
      where user_id = ${id} and change_number > ${after ?? 0}
      order by change_number
      limit ${limit}
    `;
    return rows.map((row) => parseRow(ChangeRow, row));
  });
}

/**
 * The user's live contact with this name, compared in this package's
 * stricter form (contactNameKey), or null. For resolving an intent's contact.
 */
export async function findContactByName(
  db: Queryable,
  userId: string,
  name: string,
): Promise<Contact | null> {
  const id = parseInput(UserId, userId);
  const wanted = parseInput(ContactName, name);
  return guard(() => liveNamed(db, id, wanted));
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
      select id, name, address, to_jsonb(created_at) #>> '{}' as created_at
      from voxsol.contacts
      where user_id = ${id} and id = ${contact} and removed_by is null
    `;
    return rows[0] === undefined ? null : parseRow(ContactRow, rows[0]);
  });
}
