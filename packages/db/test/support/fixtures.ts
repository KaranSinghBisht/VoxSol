import { createHash } from 'node:crypto';
import { TOKENS } from '@voxsol/intents';
import { expect } from 'vitest';
import type { Db } from '../../src/client.ts';
import { DbError, type DbErrorCode } from '../../src/errors.ts';
import {
  verifiedContactChange,
  type ContactChangeFields,
} from '../../src/contacts/contact-change.ts';
import { applyContactChange, getAddressBook, type Contact } from '../../src/contacts/contacts.ts';
import type { NewProposal } from '../../src/proposals/proposal-input.ts';
import { setUserWallet, upsertUser } from '../../src/users/users.ts';
import type { User } from '../../src/users/user-row.ts';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58, as Solana writes addresses and signatures. */
export function base58(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = '';
  while (value > 0n) {
    text = BASE58.charAt(Number(value % 58n)) + text;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = `1${text}`;
  }
  return text;
}

function bytesFor(label: string, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 32) {
    bytes.set(
      createHash('sha256')
        .update(`${label}:${String(offset)}`)
        .digest()
        .subarray(0, length - offset),
      offset,
    );
  }
  return bytes;
}

/** A made-up address, the same for the same label. Not anyone's wallet. */
export function address(label: string): string {
  return base58(bytesFor(`address:${label}`, 32));
}

/** A made-up 64-byte signature in base58, the same for the same label. */
export function signature(label: string): string {
  return base58(bytesFor(`signature:${label}`, 64));
}

export const SOL_MINT = TOKENS.SOL.mint;
export const USDC_MINT = TOKENS.USDC.mint;

let users = 0;

/** A new user, with a verified wallet of its own. */
export async function newUser(db: Db): Promise<User> {
  users += 1;
  const label = `${String(process.pid)}x${String(users)}`;
  const user = await upsertUser(db, `did:privy:test${label}`);
  return setUserWallet(db, user.id, address(`wallet:${label}`));
}

/** The address of a made-up contact with this label. */
export function contactAddress(label: string): string {
  return address(`contact:${label}`);
}

/**
 * A change to `user`'s book as the route would hand it over once it has
 * verified it, signed by the user's wallet. The book hash and signature
 * are made up: verifying them is the route's job, not this package's.
 */
export function changeFields(
  user: User,
  changeNumber: number,
  action: 'add' | 'remove',
  name: string,
  label = `${user.id}:${name}`,
): ContactChangeFields {
  return {
    changeNumber,
    action,
    name,
    address: contactAddress(label),
    bookHash: createHash('sha256')
      .update(`${user.id}:${String(changeNumber)}`)
      .digest('hex'),
    signer: user.walletAddress ?? '',
    signature: signature(`change:${user.id}:${String(changeNumber)}:${action}:${name}`),
    signedAt: new Date('2026-12-07T10:00:00.000Z'),
  };
}

/** The number the user's next change must carry. */
export async function nextChange(db: Db, user: User): Promise<number> {
  return ((await getAddressBook(db, user.id)).latest?.changeNumber ?? 0) + 1;
}

/** Adds a contact to the user's book through a signed change. */
export async function newContact(db: Db, user: User, name: string): Promise<Contact> {
  const change = changeFields(user, await nextChange(db, user), 'add', name);
  const book = await applyContactChange(db, user.id, verifiedContactChange(change));
  const contact = book.contacts.find((entry) => entry.name === name);
  if (contact === undefined) throw new Error('contact not added');
  return contact;
}

/** A swap proposal: 0.5 SOL for at least 60 USDC. */
export function swapProposal(): NewProposal {
  return {
    source: 'voice',
    intent: { type: 'swap', from: 'SOL', to: 'USDC', amount: { value: '0.5', unit: 'token' } },
    language: 'hi',
    previewText: 'Aap 0.5 SOL denge aur kam se kam 60 USDC paayenge.',
    previewSpeech: 'Aap aadha SOL denge aur kam se kam saath USDC paayenge.',
    bounds: {
      kind: 'swap',
      inputMint: SOL_MINT,
      inputAmount: '500000000',
      outputMint: USDC_MINT,
      minOutputAmount: '60000000',
      maxFeeLamports: '100000',
    },
    unsignedTransaction: 'AQID',
    rebuild: null,
  };
}

/** A send proposal: 1.5 USDC to a contact. */
export function sendProposal(contact: Contact): NewProposal {
  return {
    source: 'mcp',
    intent: {
      type: 'send',
      contact: contact.name,
      token: 'USDC',
      amount: { value: '1.5', unit: 'token' },
    },
    language: 'en',
    previewText: `You send 1.5 USDC to ${contact.name}.`,
    previewSpeech: null,
    bounds: {
      kind: 'send',
      inputMint: USDC_MINT,
      inputAmount: '1500000',
      contactId: contact.id,
      maxFeeLamports: '10000',
    },
    unsignedTransaction: null,
    rebuild: { quote: 'none', slippageBps: 50 },
  };
}

/** Awaits a call that must fail with this DbError code, and returns the error. */
export async function expectDbError(call: Promise<unknown>, code: DbErrorCode): Promise<DbError> {
  const error: unknown = await call.then(
    () => new Error('expected a DbError, but the call succeeded'),
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).code).toBe(code);
  return error as DbError;
}
