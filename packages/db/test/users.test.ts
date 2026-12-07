import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptPrivacyNotice,
  acceptTerms,
  confirmAdult,
  getUser,
  setUserPreferences,
  setUserWallet,
  upsertUser,
} from '../src/users/users.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError, minutesAfter, newUser, T0 } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

describe('upsertUser', () => {
  it('creates the user on first sight with nothing but the Privy ID and times', async () => {
    const user = await upsertUser(database.app, 'did:privy:cmx5firstsight000000000000', T0);
    expect(user).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
      privyUserId: 'did:privy:cmx5firstsight000000000000',
      walletAddress: null,
      walletVerifiedAt: null,
      language: null,
      currency: null,
      adultConfirmedAt: null,
      termsVersion: null,
      termsAcceptedAt: null,
      privacyVersion: null,
      privacyAcceptedAt: null,
      createdAt: T0,
      lastSeenAt: T0,
    });
  });

  it('returns the same user later, with last_seen_at moved forward but never back', async () => {
    const first = await upsertUser(database.app, 'did:privy:cmx5returning0000000000000', T0);
    const later = await upsertUser(
      database.app,
      'did:privy:cmx5returning0000000000000',
      minutesAfter(T0, 5),
    );
    expect(later.id).toBe(first.id);
    expect(later.createdAt).toEqual(T0);
    expect(later.lastSeenAt).toEqual(minutesAfter(T0, 5));
    const earlier = await upsertUser(database.app, 'did:privy:cmx5returning0000000000000', T0);
    expect(earlier.lastSeenAt).toEqual(minutesAfter(T0, 5));
  });

  it('refuses anything that is not a Privy user ID', async () => {
    for (const id of [
      '',
      'did:privy:',
      'user-1',
      'did:privy:abc def',
      "did:privy:x'; drop table users;--",
    ]) {
      await expectDbError(upsertUser(database.app, id, T0), 'invalid_input');
    }
  });
});

describe('getUser', () => {
  it('finds a user by our ID and returns null for an unknown one', async () => {
    const user = await newUser(database.app);
    expect((await getUser(database.app, user.id))?.id).toBe(user.id);
    expect(await getUser(database.app, '00000000-0000-4000-8000-000000000000')).toBeNull();
    await expectDbError(getUser(database.app, 'not-a-uuid'), 'invalid_input');
  });
});

describe('setUserWallet', () => {
  it('records the verified wallet once; the same address again keeps the first time', async () => {
    const user = await upsertUser(database.app, 'did:privy:cmx5wallet00000000000000000', T0);
    const wallet = address('wallet one');
    const set = await setUserWallet(database.app, user.id, wallet, T0);
    expect(set.walletAddress).toBe(wallet);
    expect(set.walletVerifiedAt).toEqual(T0);
    const again = await setUserWallet(database.app, user.id, wallet, minutesAfter(T0, 1));
    expect(again.walletVerifiedAt).toEqual(T0);
  });

  it('refuses a different wallet, a wallet another user has, and a non-address', async () => {
    const user = await newUser(database.app);
    const other = await newUser(database.app);
    await expectDbError(
      setUserWallet(database.app, user.id, address('a new one'), T0),
      'wallet_mismatch',
    );
    const fresh = await upsertUser(database.app, 'did:privy:cmx5walletclash0000000000', T0);
    await expectDbError(
      setUserWallet(database.app, fresh.id, other.walletAddress ?? '', T0),
      'wallet_taken',
    );
    await expectDbError(
      setUserWallet(database.app, fresh.id, '0OIl'.repeat(10), T0),
      'invalid_input',
    );
    await expectDbError(
      setUserWallet(database.app, '00000000-0000-4000-8000-000000000000', address('nobody'), T0),
      'user_not_found',
    );
  });
});

describe('preferences, age and legal acceptance', () => {
  it('sets language and currency, each on its own', async () => {
    const user = await newUser(database.app);
    const hindi = await setUserPreferences(database.app, user.id, { language: 'hi' });
    expect([hindi.language, hindi.currency]).toEqual(['hi', null]);
    const rupees = await setUserPreferences(database.app, user.id, { currency: 'INR' });
    expect([rupees.language, rupees.currency]).toEqual(['hi', 'INR']);
    await expectDbError(setUserPreferences(database.app, user.id, {}), 'invalid_input');
    await expectDbError(
      setUserPreferences(database.app, user.id, { currency: 'inr' }),
      'invalid_input',
    );
  });

  it('keeps the first 18+ confirmation', async () => {
    const user = await newUser(database.app);
    expect((await confirmAdult(database.app, user.id, T0)).adultConfirmedAt).toEqual(T0);
    expect(
      (await confirmAdult(database.app, user.id, minutesAfter(T0, 9))).adultConfirmedAt,
    ).toEqual(T0);
  });

  it('records the Terms and privacy notice versions accepted, and when', async () => {
    const user = await newUser(database.app);
    await acceptTerms(database.app, user.id, '2026-12-02', T0);
    const updated = await acceptPrivacyNotice(database.app, user.id, 'v1.1', minutesAfter(T0, 1));
    expect(updated).toMatchObject({
      termsVersion: '2026-12-02',
      termsAcceptedAt: T0,
      privacyVersion: 'v1.1',
      privacyAcceptedAt: minutesAfter(T0, 1),
    });
    await expectDbError(acceptTerms(database.app, user.id, 'not a version!', T0), 'invalid_input');
  });

  it('reports a missing user', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expectDbError(confirmAdult(database.app, nobody, T0), 'user_not_found');
    await expectDbError(
      setUserPreferences(database.app, nobody, { language: 'en' }),
      'user_not_found',
    );
  });
});
