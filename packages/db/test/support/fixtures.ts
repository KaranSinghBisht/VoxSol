import { createHash } from 'node:crypto';
import { TOKENS } from '@voxsol/intents';
import { expect } from 'vitest';
import type { Db } from '../../src/client.ts';
import { DbError, type DbErrorCode } from '../../src/errors.ts';
import { addContact, type Contact } from '../../src/contacts/contacts.ts';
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

/** The fixed clock every test starts from. */
export const T0 = new Date('2026-12-07T10:00:00.000Z');

export function minutesAfter(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60_000);
}

let users = 0;

/** A new user, with a verified wallet of its own. */
export async function newUser(db: Db): Promise<User> {
  users += 1;
  const label = `${String(process.pid)}x${String(users)}`;
  const user = await upsertUser(db, `did:privy:test${label}`, T0);
  return setUserWallet(db, user.id, address(`wallet:${label}`), T0);
}

/** A signed contact, in the shape the browser would send. */
export function contactInput(name: string, label = name) {
  const to = address(`contact:${label}`);
  return {
    name,
    address: to,
    signedMessage: `VoxSol contact\nName: ${name}\nAddress: ${to}`,
    signature: signature(`contact:${label}`),
    signedAt: T0,
  };
}

export async function newContact(db: Db, user: User, name: string): Promise<Contact> {
  return addContact(db, user.id, contactInput(name, `${user.id}:${name}`), T0);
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
