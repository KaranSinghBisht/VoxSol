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
import { dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError, newUser } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

const NOBODY = '00000000-0000-4000-8000-000000000000';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Moves one of a user's recorded times a day into the past, as the owner. */
async function backdate(userId: string, column: 'last_seen' | 'verified' | 'adult'): Promise<void> {
  await database.asOwner(async (sql) => {
    if (column === 'last_seen') {
      await sql`update voxsol.users set created_at = created_at - interval '1 day',
        last_seen_at = last_seen_at - interval '1 day' where id = ${userId}`;
    }
    if (column === 'verified') {
      await sql`update voxsol.users set wallet_verified_at = wallet_verified_at - interval '1 day'
        where id = ${userId}`;
    }
    if (column === 'adult') {
      await sql`update voxsol.users set adult_confirmed_at = adult_confirmed_at - interval '1 day'
        where id = ${userId}`;
    }
  });
}

describe('upsertUser', () => {
  it('creates the user on first sight with only the Privy ID, timed by the database', async () => {
    const before = await dbNow(database);
    const user = await upsertUser(database.app, 'did:privy:cmx5firstsight000000000000');
    expect(user).toMatchObject({
      privyUserId: 'did:privy:cmx5firstsight000000000000',
      walletAddress: null,
      walletVerifiedAt: null,
      language: null,
      currency: null,
      adultConfirmedAt: null,
      termsVersion: null,
      privacyVersion: null,
    });
    expectBetween(user.createdAt, before, await dbNow(database));
    expect(user.lastSeenAt).toEqual(user.createdAt);
  });

  it('returns the same user later, with last_seen_at moved to now', async () => {
    const first = await upsertUser(database.app, 'did:privy:cmx5returning0000000000000');
    await backdate(first.id, 'last_seen');
    const later = await upsertUser(database.app, 'did:privy:cmx5returning0000000000000');
    expect(later.id).toBe(first.id);
    expect(later.createdAt.getTime()).toBe(first.createdAt.getTime() - DAY_MS);
    expect(later.lastSeenAt.getTime()).toBeGreaterThanOrEqual(first.lastSeenAt.getTime());
  });

  it('refuses anything that is not a Privy user ID', async () => {
    const bad = ['', 'did:privy:', 'user-1', 'did:privy:abc def', "did:privy:x'; drop table x;--"];
    for (const id of bad) await expectDbError(upsertUser(database.app, id), 'invalid_input');
  });

  it('lets the app write no time of its own', async () => {
    const write = database.app`
      insert into voxsol.users (privy_user_id, created_at) values ('did:privy:cmx5x', '2000-01-01')
    `;
    await expect(write).rejects.toThrow(/permission denied/);
  });

  it('lets the app backdate nothing: every time on a user is the database stamp', async () => {
    const user = await newUser(database.app);
    const columns = [
      'wallet_verified_at',
      'adult_confirmed_at',
      'terms_accepted_at',
      'privacy_accepted_at',
      'last_seen_at',
      'created_at',
    ];
    for (const column of columns) {
      const write = database.app`
        update voxsol.users set ${database.app(column)} = '2000-01-01' where id = ${user.id}
      `;
      await expect(write).rejects.toThrow(/permission denied/);
    }
  });

  it('keeps an 18+ confirmation once given', async () => {
    const user = await newUser(database.app);
    await confirmAdult(database.app, user.id);
    const undo = database.app`update voxsol.users set adult_confirmed = false where id = ${user.id}`;
    await expect(undo).rejects.toThrow();
    expect((await getUser(database.app, user.id))?.adultConfirmedAt).not.toBeNull();
  });
});

describe('getUser', () => {
  it('finds a user by our ID and returns null for an unknown one', async () => {
    const user = await newUser(database.app);
    expect((await getUser(database.app, user.id))?.id).toBe(user.id);
    expect(await getUser(database.app, NOBODY)).toBeNull();
    await expectDbError(getUser(database.app, 'not-a-uuid'), 'invalid_input');
  });
});

describe('setUserWallet', () => {
  it('records the verified wallet once; the same address again keeps the first time', async () => {
    const user = await upsertUser(database.app, 'did:privy:cmx5wallet00000000000000000');
    const wallet = address('wallet one');
    const before = await dbNow(database);
    const set = await setUserWallet(database.app, user.id, wallet);
    expect(set.walletAddress).toBe(wallet);
    expectBetween(set.walletVerifiedAt, before, await dbNow(database));
    await backdate(user.id, 'verified');
    const again = await setUserWallet(database.app, user.id, wallet);
    expect(again.walletVerifiedAt?.getTime()).toBe((set.walletVerifiedAt?.getTime() ?? 0) - DAY_MS);
  });

  it('refuses a different wallet, a wallet another user has, and a non-address', async () => {
    const user = await newUser(database.app);
    const other = await newUser(database.app);
    await expectDbError(setUserWallet(database.app, user.id, address('new')), 'wallet_mismatch');
    const fresh = await upsertUser(database.app, 'did:privy:cmx5walletclash0000000000');
    const taken = other.walletAddress ?? '';
    await expectDbError(setUserWallet(database.app, fresh.id, taken), 'wallet_taken');
    await expectDbError(setUserWallet(database.app, fresh.id, '0OIl'.repeat(10)), 'invalid_input');
    await expectDbError(setUserWallet(database.app, NOBODY, address('nobody')), 'user_not_found');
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
    const lower = setUserPreferences(database.app, user.id, { currency: 'inr' });
    await expectDbError(lower, 'invalid_input');
  });

  it('keeps the first 18+ confirmation', async () => {
    const user = await newUser(database.app);
    const before = await dbNow(database);
    const first = await confirmAdult(database.app, user.id);
    expectBetween(first.adultConfirmedAt, before, await dbNow(database));
    await backdate(user.id, 'adult');
    const second = await confirmAdult(database.app, user.id);
    const firstTime = first.adultConfirmedAt?.getTime() ?? 0;
    expect(second.adultConfirmedAt?.getTime()).toBe(firstTime - DAY_MS);
  });

  it('records the Terms and privacy notice versions accepted, and when', async () => {
    const user = await newUser(database.app);
    const before = await dbNow(database);
    await acceptTerms(database.app, user.id, '2026-12-02');
    const updated = await acceptPrivacyNotice(database.app, user.id, 'v1.1');
    const after = await dbNow(database);
    expect(updated).toMatchObject({ termsVersion: '2026-12-02', privacyVersion: 'v1.1' });
    expectBetween(updated.termsAcceptedAt, before, after);
    expectBetween(updated.privacyAcceptedAt, before, after);
    await expectDbError(acceptTerms(database.app, user.id, 'not a version!'), 'invalid_input');
  });

  it('reports a missing user', async () => {
    await expectDbError(confirmAdult(database.app, NOBODY), 'user_not_found');
    const prefs = setUserPreferences(database.app, NOBODY, { language: 'en' });
    await expectDbError(prefs, 'user_not_found');
  });
});
