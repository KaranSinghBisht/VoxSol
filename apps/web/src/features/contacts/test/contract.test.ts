import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  signBytes,
} from '@solana/kit';
import { buildSignedMessage, verifySignedMessage } from '@voxsol/solana/message';
import { describe, expect, it } from 'vitest';
import { base58Of, signatureBytesOf } from '@/features/signing/wire-fields';
import {
  AddContactRequest,
  CONTACT_ERRORS,
  ContactErrorBody,
  ContactsResponse,
  MAX_CONTACTS,
  contactPath,
  contactRecordOf,
} from '../contract';

const FRIEND = getAddressDecoder().decode(new Uint8Array(32).fill(7));

async function signedRequest() {
  const keys = await generateKeyPair();
  const wallet = await getAddressFromPublicKey(keys.publicKey);
  const fields = { name: 'Mummy', address: FRIEND, signedAt: '2026-12-07T10:15:30.000Z' };
  const built = buildSignedMessage(contactRecordOf(wallet, fields));
  if (!built.ok) throw new Error(built.problem);
  const signature = base58Of(await signBytes(keys.privateKey, built.value));
  return { wallet, body: { ...fields, wallet, signature } };
}

describe('POST /api/contacts', () => {
  it('lets the server rebuild exactly the bytes the wallet signed, and verify them', async () => {
    const { wallet, body } = await signedRequest();
    const request = AddContactRequest.parse(JSON.parse(JSON.stringify(body)));
    const rebuilt = buildSignedMessage(contactRecordOf(request.wallet, request));
    if (!rebuilt.ok) throw new Error(rebuilt.problem);
    const verified = await verifySignedMessage(rebuilt.value, signatureBytesOf(request.signature), {
      kind: 'contact_record',
      wallet,
    });
    expect(verified.ok).toBe(true);
  });

  it.each([
    ['a name with a line break', { name: 'Mummy\nAddress: x' }],
    ['a name holding an address', { name: `Mummy ${FRIEND}` }],
    ['a name with outer spaces', { name: ' Mummy' }],
    ['an address that is no address', { address: 'O0O0O0O0O0O0O0O0O0O0O0O0O0O0O0O0' }],
    ['a signature in another encoding', { signature: 'aGVsbG8=' }],
    ['an extra field', { verified: true }],
  ])('refuses %s', async (_case, change) => {
    const { body } = await signedRequest();
    expect(AddContactRequest.safeParse({ ...body, ...change }).success).toBe(false);
  });
});

describe('GET /api/contacts', () => {
  const stored = {
    id: 'c_1',
    name: 'Mummy',
    address: FRIEND,
    signedAt: '2026-12-07T10:15:30.000Z',
    signature: 'x',
  };

  it('reads the list without vouching for any field but the ID', () => {
    expect(ContactsResponse.parse({ contacts: [stored] })).toEqual({ contacts: [stored] });
    expect(
      ContactsResponse.parse({ contacts: [{ ...stored, name: 'line\nbreak' }] }).contacts,
    ).toHaveLength(1);
  });

  it('refuses an ID that would not be safe in a path, and a list over the limit', () => {
    expect(ContactsResponse.safeParse({ contacts: [{ ...stored, id: '../me' }] }).success).toBe(
      false,
    );
    const many = Array.from({ length: MAX_CONTACTS + 1 }, (_, index) => ({
      ...stored,
      id: `c${String(index)}`,
    }));
    expect(ContactsResponse.safeParse({ contacts: many }).success).toBe(false);
  });
});

describe('the contact routes’ errors and paths', () => {
  it('names a status for every fixed error code, and reads only those codes', () => {
    for (const [code, status] of Object.entries(CONTACT_ERRORS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(ContactErrorBody.parse({ error: code })).toEqual({ error: code });
    }
    expect(ContactErrorBody.safeParse({ error: 'not_found' }).success).toBe(false);
  });

  it('builds the path of one contact for DELETE', () => {
    expect(contactPath('c_1-x')).toBe('/api/contacts/c_1-x');
  });
});
