import { getAddressDecoder, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_ADDRESS_BOOK_HASH,
  addressBookHash,
  addressBookText,
  bookAfterChange,
  buildSignedMessage,
  parseSignedMessage,
  type SignedMessage,
} from '../src/message/index';

const addressOf = (byte: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));
const MUMMY = { name: 'Mummy', address: addressOf(7) };
const PAPA = { name: 'Papa', address: addressOf(8) };

describe('the canonical form of an address book', () => {
  it('is one line per contact, name, tab, address, sorted by bytes, no final line feed', () => {
    expect(addressBookText([PAPA, MUMMY])).toBe(`Mummy\t${MUMMY.address}\nPapa\t${PAPA.address}`);
    expect(addressBookText([MUMMY, PAPA])).toBe(addressBookText([PAPA, MUMMY]));
  });

  it('sorts by UTF-8 bytes, so capitals and Devanagari have one fixed place', () => {
    const book = [
      { name: 'माँ', address: addressOf(1) },
      { name: 'ravi', address: addressOf(2) },
      { name: 'Ravi Kumar', address: addressOf(3) },
    ];
    const names = addressBookText(book)
      ?.split('\n')
      .map((line) => line.split('\t')[0]);
    expect(names).toEqual(['Ravi Kumar', 'ravi', 'माँ']);
  });

  it('is the empty string for an empty book', () => {
    expect(addressBookText([])).toBe('');
  });

  it.each([
    ['a name with a tab', [{ name: 'Mum\tmy', address: MUMMY.address }]],
    ['a name with a line break', [{ name: 'Mum\nmy', address: MUMMY.address }]],
    ['an address that is no address', [{ name: 'Mummy', address: 'not-an-address' }]],
    ['the same contact twice', [MUMMY, MUMMY]],
  ])('has no form for a book with %s', (_case, book) => {
    expect(addressBookText(book)).toBeNull();
  });
});

describe('addressBookHash', () => {
  it('is SHA-256 of the canonical form as lowercase hex, checked against Python hashlib', async () => {
    expect(await addressBookHash([MUMMY])).toBe(
      '8ec5c3154202827a532eca1c780697592b193ab82d048dee251f9dd9243beaa9',
    );
    expect(await addressBookHash([PAPA, MUMMY])).toBe(
      '2227e0169f5bed6f0d8ce6ca8ed2f2b381a7c7ffc9c5faf7a86cdf1c4dcb31d7',
    );
    expect(await addressBookHash([])).toBe(EMPTY_ADDRESS_BOOK_HASH);
  });

  it('has no hash for a book with no canonical form', async () => {
    expect(await addressBookHash([MUMMY, MUMMY])).toBeNull();
  });
});

describe('bookAfterChange', () => {
  it('adds only a name that passes today’s contact-name rule', () => {
    const holdsAddress = {
      action: 'add',
      name: `Mummy ${PAPA.address}`,
      address: addressOf(9),
    } as const;
    expect(bookAfterChange([], holdsAddress)).toBeNull();
    expect(
      bookAfterChange([], { action: 'add', name: 'Papa जी', address: addressOf(9) }),
    ).toBeNull();
  });

  it('still removes, and still hashes, a contact named under an older, looser rule', async () => {
    const older = { name: 'Papa जी', address: PAPA.address };
    expect(await addressBookHash([older])).not.toBeNull();
    expect(bookAfterChange([older], { action: 'remove', ...older })).toEqual([]);
  });

  it('adds a contact, and refuses a name already in use, look-alikes included', () => {
    expect(bookAfterChange([PAPA], { action: 'add', ...MUMMY })).toEqual([PAPA, MUMMY]);
    expect(
      bookAfterChange([MUMMY], { action: 'add', name: 'mummy', address: addressOf(9) }),
    ).toBeNull();
    const cyrillicY = `Mumm${String.fromCodePoint(0x0443)}`;
    expect(
      bookAfterChange([MUMMY], { action: 'add', name: cyrillicY, address: addressOf(9) }),
    ).toBeNull();
  });

  it('removes exactly the contact named, and refuses one the book does not hold', () => {
    expect(bookAfterChange([PAPA, MUMMY], { action: 'remove', ...MUMMY })).toEqual([PAPA]);
    expect(bookAfterChange([PAPA], { action: 'remove', ...MUMMY })).toBeNull();
    expect(
      bookAfterChange([MUMMY], { action: 'remove', name: 'Mummy', address: PAPA.address }),
    ).toBeNull();
  });
});

describe('message kinds', () => {
  it('builds nothing for a kind that does not exist, without throwing', () => {
    const unknown = { kind: 'contact_record', wallet: MUMMY.address } as unknown as SignedMessage;
    expect(buildSignedMessage(unknown)).toEqual({ ok: false, problem: 'invalid_field' });
  });

  it.each([
    ['Cyrillic letters', `did:privy:${String.fromCodePoint(0x0430)}bc`],
    ['Devanagari digits', 'did:privy:१२३'],
    ['fullwidth letters', 'did:privy:ａｂｃ'],
  ])('refuses a user ID with %s', (_case, userId) => {
    const statement = {
      kind: 'first_use',
      wallet: MUMMY.address,
      userId,
      termsVersion: '2026-12-02',
      privacyVersion: '2026-12-02',
      signedAt: '2026-12-07T10:15:30.000Z',
    } as const;
    expect(buildSignedMessage(statement)).toEqual({ ok: false, problem: 'invalid_field' });
    expect(parseSignedMessage(new TextEncoder().encode(userId)).ok).toBe(false);
  });
});
