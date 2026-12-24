import {
  createKeyPairFromPrivateKeyBytes,
  generateKeyPair,
  getAddressDecoder,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase58Encoder,
  getBase64Decoder,
  getOffchainMessageV0Encoder,
  getOffchainMessageV1Encoder,
  offchainMessageApplicationDomain,
  offchainMessageContentUtf8Of1232BytesMax,
  signBytes,
  type Address,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { decodeTransaction } from '../src/decode/index';
import {
  buildSignedMessage,
  parseSignedMessage,
  verifySignedMessage,
  type AddressBookChange,
  type FirstUseStatement,
  type SignedMessage,
} from '../src/message/index';
import { MAX_MESSAGE_BYTES, unwrapText } from '../src/message/envelope';
import { NO_TABLES } from './helpers/transactions';

/** RFC 8032, section 7.1, TEST 1: a published test key, never anyone's wallet. */
const SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const PUBLIC_KEY = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const WALLET = 'FVen3X669xLzsi6N2V91DoiyzHzg1uAgqiT8jZ9nS96Z' as Address;
/** 32 bytes of 7: a valid address that is nobody's. */
const FRIEND = getAddressDecoder().decode(new Uint8Array(32).fill(7));
const SIGNED_AT = '2026-12-07T10:15:30.000Z';

const fromHex = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
const utf8 = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));

/** SHA-256 of "Mummy", a tab and FRIEND: the book after adding Mummy to an empty one. */
const BOOK_AFTER = '8ec5c3154202827a532eca1c780697592b193ab82d048dee251f9dd9243beaa9';

const CONTACT: AddressBookChange = {
  kind: 'address_book_change',
  wallet: WALLET,
  action: 'add',
  name: 'Mummy',
  address: FRIEND,
  change: 1,
  bookAfter: BOOK_AFTER,
  signedAt: SIGNED_AT,
};

const FIRST_USE: FirstUseStatement = {
  kind: 'first_use',
  wallet: WALLET,
  userId: 'did:privy:example000000000000000000',
  termsVersion: '2026-12-02',
  privacyVersion: '2026-12-02',
  signedAt: SIGNED_AT,
};

const CONTACT_TEXT = [
  'VoxSol address book change',
  'I make this change to my VoxSol address book.',
  'Action: add',
  'Name: Mummy',
  `Address: ${FRIEND}`,
  'Change number: 1',
  `Address book after this change: ${BOOK_AFTER}`,
  `Wallet: ${WALLET}`,
  `Signed at: ${SIGNED_AT}`,
].join('\n');

const FIRST_USE_TEXT = [
  'VoxSol first-use statement',
  'I confirm that I am 18 years of age or older.',
  'I accept the VoxSol Terms of Service and Privacy Notice in the versions below.',
  'Terms of Service version: 2026-12-02',
  'Privacy Notice version: 2026-12-02',
  'VoxSol user ID: did:privy:example000000000000000000',
  `Wallet: ${WALLET}`,
  `Signed at: ${SIGNED_AT}`,
].join('\n');

/**
 * The envelope written out by hand from the sRFC 3 layout, without Kit's
 * codec: 0xff "solana offchain", version 1, one signer, the key, the text.
 */
function envelopeByHand(text: string): Uint8Array {
  return concat(
    Uint8Array.of(0xff),
    utf8('solana offchain'),
    Uint8Array.of(1, 1),
    fromHex(PUBLIC_KEY),
    utf8(text),
  );
}

function built(message: SignedMessage): Uint8Array {
  const result = buildSignedMessage(message);
  if (!result.ok) throw new Error(`could not build: ${result.problem}`);
  return result.value;
}

async function testKeys() {
  return createKeyPairFromPrivateKeyBytes(fromHex(SEED));
}

/** Version 1 bytes for any signer list and text, bypassing the layout. */
function rawEnvelope(signers: readonly Address[], text: string): Uint8Array {
  const requiredSignatories = signers.map((address) => ({ address }));
  return Uint8Array.from(
    getOffchainMessageV1Encoder().encode({ version: 1, requiredSignatories, content: text }),
  );
}

describe('the off-chain envelope', () => {
  it('derives the test wallet from RFC 8032 TEST 1', async () => {
    const keys = await testKeys();
    expect(await getAddressFromPublicKey(keys.publicKey)).toBe(WALLET);
    expect(Buffer.from(getAddressEncoder().encode(WALLET)).toString('hex')).toBe(PUBLIC_KEY);
  });

  it('lays out a contact record byte for byte as sRFC 3 version 1 says', () => {
    expect(built(CONTACT)).toEqual(envelopeByHand(CONTACT_TEXT));
  });

  it('lays out a first-use statement byte for byte as sRFC 3 version 1 says', () => {
    expect(built(FIRST_USE)).toEqual(envelopeByHand(FIRST_USE_TEXT));
  });

  it('starts with 0xff, which no transaction message can, so the checker refuses it as one', async () => {
    const bytes = built(CONTACT);
    expect(bytes[0]).toBe(0xff);
    const asWire = getBase64Decoder().decode(concat(Uint8Array.of(1), new Uint8Array(64), bytes));
    const decoded = await decodeTransaction(asWire, NO_TABLES);
    expect(decoded.ok).toBe(false);
  });
});

describe('signatures, with the deterministic RFC 8032 key', () => {
  /** Ed25519 is deterministic: these never change for these bytes and this key. */
  const CONTACT_SIGNATURE =
    '4VsnKiLjcbUcDyYoZaK6Homa472G3kF92o1QxNCusBXzR7F2EjA1QKTFay4Uip84Pn4ht9w7uWc6JcZrXnX46U6T';
  const FIRST_USE_SIGNATURE =
    '3msHEw9CcgCNmhTptxr6yMTXfvWvYduGJeYjQgXFY8LJ7ioR9hNmsJzVy9PDU4bwtqwCSYQ1oM8DV7cZcYpTMXLb';
  const signatureOf = (base58: string) => Uint8Array.from(getBase58Encoder().encode(base58));

  it('signs each kind to its pinned signature', async () => {
    const keys = await testKeys();
    expect(await signBytes(keys.privateKey, built(CONTACT))).toEqual(
      signatureOf(CONTACT_SIGNATURE),
    );
    expect(await signBytes(keys.privateKey, built(FIRST_USE))).toEqual(
      signatureOf(FIRST_USE_SIGNATURE),
    );
  });

  it('verifies each pinned signature for its own kind and wallet', async () => {
    const contact = await verifySignedMessage(built(CONTACT), signatureOf(CONTACT_SIGNATURE), {
      kind: 'address_book_change',
      wallet: WALLET,
    });
    expect(contact).toEqual({ ok: true, value: CONTACT });
    const firstUse = await verifySignedMessage(built(FIRST_USE), signatureOf(FIRST_USE_SIGNATURE), {
      kind: 'first_use',
      wallet: WALLET,
    });
    expect(firstUse).toEqual({ ok: true, value: FIRST_USE });
  });

  it('never lets one kind verify as the other', async () => {
    const asFirstUse = await verifySignedMessage(built(CONTACT), signatureOf(CONTACT_SIGNATURE), {
      kind: 'first_use',
      wallet: WALLET,
    });
    expect(asFirstUse).toEqual({ ok: false, problem: 'wrong_kind' });
    const asContact = await verifySignedMessage(
      built(FIRST_USE),
      signatureOf(FIRST_USE_SIGNATURE),
      { kind: 'address_book_change', wallet: WALLET },
    );
    expect(asContact).toEqual({ ok: false, problem: 'wrong_kind' });
  });

  it('refuses a message for another wallet than the session’s', async () => {
    const result = await verifySignedMessage(built(CONTACT), signatureOf(CONTACT_SIGNATURE), {
      kind: 'address_book_change',
      wallet: FRIEND,
    });
    expect(result).toEqual({ ok: false, problem: 'wrong_wallet' });
  });

  it('refuses a signature by any other key, a changed byte, or the wrong length', async () => {
    const stranger = await generateKeyPair();
    const bytes = built(CONTACT);
    const expected = { kind: 'address_book_change', wallet: WALLET } as const;
    const theirs = await signBytes(stranger.privateKey, bytes);
    expect(await verifySignedMessage(bytes, theirs, expected)).toEqual({
      ok: false,
      problem: 'signature_invalid',
    });
    const flipped = signatureOf(CONTACT_SIGNATURE);
    flipped[10] = (flipped[10] ?? 0) ^ 1;
    expect((await verifySignedMessage(bytes, flipped, expected)).ok).toBe(false);
    const short = signatureOf(CONTACT_SIGNATURE).slice(0, 63);
    expect((await verifySignedMessage(bytes, short, expected)).ok).toBe(false);
  });

  it('refuses the right signature over bytes that changed after signing', async () => {
    const other = built({ ...CONTACT, name: 'Papa' });
    const result = await verifySignedMessage(other, signatureOf(CONTACT_SIGNATURE), {
      kind: 'address_book_change',
      wallet: WALLET,
    });
    expect(result).toEqual({ ok: false, problem: 'signature_invalid' });
  });
});

describe('building', () => {
  it.each([
    ['a line feed', 'Mummy\nAddress: x'],
    ['a carriage return', 'Mummy\rWallet'],
    ['a line separator', 'Mummy\u2028Address'],
    ['a paragraph separator', 'Mummy\u2029Address'],
    ['a tab', 'Mummy\tPapa'],
    ['outer spaces', ' Mummy'],
    ['nothing', ''],
    ['129 characters', 'x'.repeat(129)],
    ['a lone high surrogate', 'Mum\uD800'],
    ['another lone high surrogate', 'Mum\uDBFF'],
    ['the replacement character', 'Mum\uFFFD'],
  ])('refuses a name with %s', (_case, name) => {
    expect(buildSignedMessage({ ...CONTACT, name })).toEqual({
      ok: false,
      problem: 'invalid_field',
    });
  });

  it('keeps a name in Devanagari and with a colon', () => {
    const name = 'माँ: घर';
    expect(parseSignedMessage(built({ ...CONTACT, name }))).toEqual({
      ok: true,
      value: { ...CONTACT, name },
    });
  });

  it.each([
    ['address', { ...CONTACT, address: 'not-an-address' as Address }],
    ['wallet', { ...CONTACT, wallet: 'x' as Address }],
    ['time without milliseconds', { ...CONTACT, signedAt: '2026-12-07T10:15:30Z' }],
    ['time that does not exist', { ...CONTACT, signedAt: '2026-02-30T10:15:30.000Z' }],
    ['time with an offset', { ...CONTACT, signedAt: '2026-12-07T10:15:30.000+05:30' }],
  ] as const)('refuses a contact with a bad %s', (_case, message) => {
    expect(buildSignedMessage(message)).toEqual({ ok: false, problem: 'invalid_field' });
  });

  it.each([
    ['user ID with a line feed', { ...FIRST_USE, userId: 'did:privy:abc\nWallet: x' }],
    ['user ID without the prefix', { ...FIRST_USE, userId: 'abc' }],
    ['Terms version with a space', { ...FIRST_USE, termsVersion: '2026 12 02' }],
    ['privacy version that is empty', { ...FIRST_USE, privacyVersion: '' }],
  ] as const)('refuses a first-use statement with a %s', (_case, message) => {
    expect(buildSignedMessage(message)).toEqual({ ok: false, problem: 'invalid_field' });
  });

  it('writes only the fields its layout names, whatever else the object carries', () => {
    const extra = { ...CONTACT, note: '\nWallet: x' } as AddressBookChange;
    expect(built(extra)).toEqual(built(CONTACT));
  });
});

describe('parsing is strict', () => {
  it('reads back exactly what was built', () => {
    expect(parseSignedMessage(built(CONTACT))).toEqual({ ok: true, value: CONTACT });
    expect(parseSignedMessage(built(FIRST_USE))).toEqual({ ok: true, value: FIRST_USE });
  });

  const lines = CONTACT_TEXT.split('\n');
  it.each([
    ['a trailing line feed', `${CONTACT_TEXT}\n`],
    ['Windows line endings', CONTACT_TEXT.replaceAll('\n', '\r\n')],
    ['an extra line', `${CONTACT_TEXT}\nNote: hi`],
    ['a missing line', lines.slice(0, -1).join('\n')],
    ['two lines swapped', [...lines.slice(0, 3), lines[4], lines[3], ...lines.slice(5)].join('\n')],
    ['another label', CONTACT_TEXT.replace('Name: ', 'Nickname: ')],
    ['another purpose', CONTACT_TEXT.replace('VoxSol address book change', 'VoxSol address book')],
    ['another action', CONTACT_TEXT.replace('Action: add', 'Action: replace')],
    [
      'a change number with a leading zero',
      CONTACT_TEXT.replace('Change number: 1', 'Change number: 01'),
    ],
    ['change number 0', CONTACT_TEXT.replace('Change number: 1', 'Change number: 0')],
    ['an upper-case hash', CONTACT_TEXT.replace(BOOK_AFTER, BOOK_AFTER.toUpperCase())],
    ['a space before a value', CONTACT_TEXT.replace('Name: ', 'Name:  ')],
  ])('refuses %s', (_case, text) => {
    expect(parseSignedMessage(rawEnvelope([WALLET], text))).toEqual({
      ok: false,
      problem: 'malformed',
    });
  });

  it('refuses a signer other than the message’s own wallet', () => {
    expect(parseSignedMessage(rawEnvelope([FRIEND], CONTACT_TEXT)).ok).toBe(false);
  });

  it('refuses two signers, even when the first is the message’s own wallet', () => {
    // 32 bytes of 0xff sort after the wallet's key (0xd7...), so the wallet comes first.
    const last = getAddressDecoder().decode(new Uint8Array(32).fill(0xff));
    expect(parseSignedMessage(rawEnvelope([WALLET, last], CONTACT_TEXT)).ok).toBe(false);
  });

  it('refuses a version 0 envelope with the same text', () => {
    const v0 = getOffchainMessageV0Encoder().encode({
      version: 0,
      applicationDomain: offchainMessageApplicationDomain(WALLET),
      requiredSignatories: [{ address: WALLET }],
      content: offchainMessageContentUtf8Of1232BytesMax(CONTACT_TEXT),
    });
    expect(parseSignedMessage(Uint8Array.from(v0)).ok).toBe(false);
  });

  it('refuses a second spelling: a NUL after the text, or invalid UTF-8', () => {
    const bytes = built(CONTACT);
    expect(parseSignedMessage(concat(bytes, Uint8Array.of(0))).ok).toBe(false);
    expect(parseSignedMessage(concat(bytes, Uint8Array.of(0xc3))).ok).toBe(false);
  });

  it('refuses a second spelling as long as the first: a cut-off character read as U+FFFD', () => {
    // Three bytes of a four-byte character decode to U+FFFD, which is three bytes too.
    const written = rawEnvelope([WALLET], 'Mum\uFFFD');
    const respelled = Uint8Array.from(written);
    respelled.set([0xf0, 0x90, 0x80], written.length - 3);
    expect(unwrapText(written)).toEqual({ signer: WALLET, text: 'Mum\uFFFD' });
    expect(unwrapText(respelled)).toBeNull();
  });

  it('refuses bytes that are no envelope', () => {
    expect(parseSignedMessage(utf8(CONTACT_TEXT)).ok).toBe(false);
  });

  it('refuses an envelope over the size limit before decoding, though it is valid', () => {
    const long = rawEnvelope([WALLET], 'x'.repeat(MAX_MESSAGE_BYTES));
    expect(unwrapText(long)).toBeNull();
    const short = rawEnvelope([WALLET], 'x'.repeat(MAX_MESSAGE_BYTES - 100));
    expect(unwrapText(short)).toEqual({
      signer: WALLET,
      text: 'x'.repeat(MAX_MESSAGE_BYTES - 100),
    });
  });
});
