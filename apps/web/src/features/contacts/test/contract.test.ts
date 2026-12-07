import { addressBookHash, buildSignedMessage, verifySignedMessage } from '@voxsol/solana/message';
import { describe, expect, it } from 'vitest';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { signatureBytesOf } from '@/features/signing/wire-fields';
import {
  BookChangeRequest,
  BookResponse,
  CONTACT_ERRORS,
  ContactErrorBody,
  MAX_CONTACTS,
  bookChangeOf,
} from '../contract';
import { addressOf, servedBook, servedChange, throwawayWallet } from './helpers';

const MUMMY = { name: 'Mummy', address: addressOf(7) };

async function signedRequest() {
  const wallet = await throwawayWallet();
  const bookAfter = (await addressBookHash([MUMMY])) ?? '';
  const change = await servedChange({ action: 'add', ...MUMMY, change: 1, bookAfter }, wallet);
  return { wallet, body: { ...change, wallet: wallet.address } };
}

describe('POST /api/contacts/changes', () => {
  it('lets the server rebuild exactly the bytes the wallet signed, and verify them', async () => {
    const { wallet, body } = await signedRequest();
    const request = BookChangeRequest.parse(JSON.parse(JSON.stringify(body)));
    const rebuilt = buildSignedMessage(bookChangeOf(request));
    if (!rebuilt.ok) throw new Error(rebuilt.problem);
    const verified = await verifySignedMessage(rebuilt.value, signatureBytesOf(request.signature), {
      kind: 'address_book_change',
      wallet: wallet.address,
    });
    expect(verified.ok).toBe(true);
  });

  it.each([
    ['another action', { action: 'replace' }],
    ['change number 0', { change: 0 }],
    ['a fractional change number', { change: 1.5 }],
    ['a change number past 2^53', { change: 2 ** 53 }],
    ['an upper-case hash', { bookAfter: 'A'.repeat(64) }],
    ['a short hash', { bookAfter: 'a'.repeat(63) }],
    ['a name with a line break', { name: 'Mummy\nAddress: x' }],
    ['a name with a tab', { name: 'Mum\tmy' }],
    ['a name with a lone high surrogate', { name: 'Mum\uD800' }],
    ['a name with another one', { name: 'Mum\uDBFF' }],
    ['a name with the replacement character', { name: 'Mum\uFFFD' }],
    ['an address that is no address', { address: 'O0O0O0O0O0O0O0O0O0O0O0O0O0O0O0O0' }],
    ['a signature in another encoding', { signature: 'aGVsbG8=' }],
    ['an extra field', { verified: true }],
  ])('refuses %s', async (_case, change) => {
    const { body } = await signedRequest();
    expect(BookChangeRequest.safeParse({ ...body, ...change }).success).toBe(false);
  });
});

describe('GET /api/contacts', () => {
  it('reads the contacts and the latest change, bounding but not vouching for them', async () => {
    const wallet = await throwawayWallet();
    const book = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    expect(BookResponse.parse(JSON.parse(JSON.stringify(book)))).toEqual(book);
    const odd = { ...book, contacts: [{ name: 'line\nbreak', address: 'x' }] };
    expect(BookResponse.parse(odd).contacts).toHaveLength(1);
  });

  it('reads a book never changed, and refuses one over the limit', () => {
    expect(BookResponse.parse({ contacts: [], latestChange: null })).toEqual({
      contacts: [],
      latestChange: null,
    });
    const many = Array.from({ length: MAX_CONTACTS + 1 }, () => MUMMY);
    expect(BookResponse.safeParse({ contacts: many, latestChange: null }).success).toBe(false);
  });
});

describe('the contact routes’ errors', () => {
  it('names a status for every fixed error code, and reads only those codes', () => {
    for (const [code, status] of Object.entries(CONTACT_ERRORS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(ContactErrorBody.parse({ error: code })).toEqual({ error: code });
    }
    expect(CONTACT_ERRORS.change_conflict).toBe(409);
    expect(CONTACT_ERRORS).toMatchObject(KIT_ERRORS);
    expect(ContactErrorBody.safeParse({ error: 'not_found' }).success).toBe(false);
  });
});
