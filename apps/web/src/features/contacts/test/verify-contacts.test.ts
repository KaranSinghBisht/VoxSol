import { describe, expect, it } from 'vitest';
import { verifyContacts } from '../verify-contacts';
import { SIGNED_AT, addressOf, signatureOf, storedContact, throwawayWallet } from './helpers';

const FRIEND = addressOf(7);
const OTHER = addressOf(8);

describe('verifyContacts', () => {
  it('makes a contact usable once its record verifies against the session’s wallet', async () => {
    const wallet = await throwawayWallet();
    const stored = await storedContact('c1', { name: 'Mummy', address: FRIEND }, wallet);
    expect(await verifyContacts([stored], wallet.address)).toEqual([
      { status: 'usable', id: 'c1', name: 'Mummy', address: FRIEND, signedAt: SIGNED_AT },
    ]);
  });

  it.each([
    ['the address', { address: OTHER }],
    ['the name', { name: 'Papa' }],
    ['the time', { signedAt: '2026-12-07T10:15:31.000Z' }],
    ['the signature', { signature: '1'.repeat(64) }],
    ['the signature to something that is no signature', { signature: 'not base58!' }],
  ])('marks a contact invalid when the server changed %s', async (_case, change) => {
    const wallet = await throwawayWallet();
    const stored = await storedContact('c1', { name: 'Mummy', address: FRIEND }, wallet);
    const [view] = await verifyContacts([{ ...stored, ...change }], wallet.address);
    expect(view).toMatchObject({ status: 'invalid', id: 'c1', reason: 'signature' });
  });

  it('refuses a record signed by another wallet, even one naming this wallet', async () => {
    const wallet = await throwawayWallet();
    const stranger = await throwawayWallet();
    const forged = await storedContact(
      'c1',
      { name: 'Mummy', address: FRIEND },
      stranger,
      wallet.address,
    );
    const theirs = await storedContact('c2', { name: 'Papa', address: FRIEND }, stranger);
    const views = await verifyContacts([forged, theirs], wallet.address);
    expect(views.map((view) => view.status)).toEqual(['invalid', 'invalid']);
  });

  it('refuses another kind of signed message offered as a contact', async () => {
    const wallet = await throwawayWallet();
    const firstUse = await signatureOf(
      {
        kind: 'first_use',
        wallet: wallet.address,
        userId: 'did:privy:example000000000000000000',
        termsVersion: '2026-12-02',
        privacyVersion: '2026-12-02',
        signedAt: SIGNED_AT,
      },
      wallet,
    );
    const stored = {
      id: 'c1',
      name: 'Mummy',
      address: FRIEND,
      signedAt: SIGNED_AT,
      signature: firstUse,
    };
    expect((await verifyContacts([stored], wallet.address))[0]?.status).toBe('invalid');
  });

  it('does not show a stored name that breaks the name rule', async () => {
    const wallet = await throwawayWallet();
    const stored = await storedContact('c1', { name: 'Mummy', address: FRIEND }, wallet);
    const [view] = await verifyContacts(
      [{ ...stored, name: `Mummy\nAddress: ${OTHER}` }],
      wallet.address,
    );
    expect(view).toEqual({ status: 'invalid', id: 'c1', name: null, reason: 'signature' });
  });

  it('sets aside every verified contact whose name another one shares, case and spacing aside', async () => {
    const wallet = await throwawayWallet();
    const views = await verifyContacts(
      [
        await storedContact('c1', { name: 'Ravi Kumar', address: FRIEND }, wallet),
        await storedContact('c2', { name: 'ravikumar', address: OTHER }, wallet),
        await storedContact('c3', { name: 'Mummy', address: OTHER }, wallet),
      ],
      wallet.address,
    );
    expect(views.map((view) => [view.id, view.status])).toEqual([
      ['c1', 'invalid'],
      ['c2', 'invalid'],
      ['c3', 'usable'],
    ]);
    expect(views[0]).toMatchObject({ reason: 'duplicate', name: 'Ravi Kumar' });
  });
});
