import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashInviteCode, newInviteCode, normalizeInviteCode } from '../src/invites/invite-code.ts';
import { createInvite, hasRedeemedInvite, redeemInvite } from '../src/invites/invites.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, minutesAfter, newUser, T0 } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

const ONE_DAY_LATER = minutesAfter(T0, 24 * 60);

describe('invite codes', () => {
  it('are 20 Crockford base32 characters in four groups, different every time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newInviteCode()));
    expect(codes.size).toBe(200);
    for (const code of codes)
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
  });

  it('read the same however they are typed', () => {
    const code = 'A0B1C-DEFGH-JKMNP-QRSTV';
    const typed = ' a0b1c defgh-jkmnp qrstv ';
    expect(normalizeInviteCode(typed)).toBe('A0B1CDEFGHJKMNPQRSTV');
    expect(normalizeInviteCode('AOBIC-DEFGH-JKMNP-QRSTV')).toBe(normalizeInviteCode(code));
    expect(normalizeInviteCode('aoblc-defgh-jkmnp-qrstv')).toBe(normalizeInviteCode(code));
    expect(normalizeInviteCode('A0B1C-DEFGH-JKMNP-QRSTU')).toBeNull();
    expect(normalizeInviteCode('A0B1C')).toBeNull();
    expect(normalizeInviteCode('x'.repeat(65))).toBeNull();
  });

  it('are stored as a 32-byte hash, never as the code', async () => {
    const { code, inviteId } = await createInvite(
      database.app,
      { note: 'Rohit', maxUses: 1, expiresAt: ONE_DAY_LATER },
      T0,
    );
    const stored = await database.asOwner(
      (sql) => sql`select * from voxsol.invites where id = ${inviteId}`,
    );
    const row = stored[0] ?? {};
    expect(row.code_hash).toEqual(hashInviteCode(normalizeInviteCode(code) ?? ''));
    expect(JSON.stringify(row)).not.toContain(code.replace(/-/g, ''));
  });
});

describe('redeemInvite', () => {
  it('redeems a code once per user and counts its uses', async () => {
    const { code, inviteId } = await createInvite(
      database.app,
      { note: 'Lucknow testers', maxUses: 2, expiresAt: ONE_DAY_LATER },
      T0,
    );
    const user = await newUser(database.app);
    expect(await hasRedeemedInvite(database.app, user.id)).toBe(false);
    expect(await redeemInvite(database.app, user.id, code.toLowerCase(), T0)).toEqual({ inviteId });
    expect(await hasRedeemedInvite(database.app, user.id)).toBe(true);
    await expectDbError(redeemInvite(database.app, user.id, code, T0), 'invite_already_redeemed');
    const counted = await database.asOwner(
      (sql) => sql`select use_count from voxsol.invites where id = ${inviteId}`,
    );
    expect(counted[0]?.use_count).toBe(1);
  });

  it('refuses a used-up code, an expired one, an unknown one and nonsense', async () => {
    const single = await createInvite(
      database.app,
      { note: 'One', maxUses: 1, expiresAt: ONE_DAY_LATER },
      T0,
    );
    await redeemInvite(database.app, (await newUser(database.app)).id, single.code, T0);
    const late = await newUser(database.app);
    await expectDbError(redeemInvite(database.app, late.id, single.code, T0), 'invite_used_up');

    const short = await createInvite(
      database.app,
      { note: 'Short', maxUses: 5, expiresAt: minutesAfter(T0, 10) },
      T0,
    );
    await expectDbError(
      redeemInvite(database.app, late.id, short.code, minutesAfter(T0, 10)),
      'invite_expired',
    );

    await expectDbError(
      redeemInvite(database.app, late.id, newInviteCode(), T0),
      'invite_not_found',
    );
    await expectDbError(redeemInvite(database.app, late.id, "' or 1=1 --", T0), 'invite_not_found');
    expect(await hasRedeemedInvite(database.app, late.id)).toBe(false);
  });

  it('gives the last use to exactly one of two racing users', async () => {
    const { code } = await createInvite(
      database.app,
      { note: 'Race', maxUses: 1, expiresAt: ONE_DAY_LATER },
      T0,
    );
    const second = database.connectApp();
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    const results = await Promise.allSettled([
      redeemInvite(database.app, a.id, code, T0),
      redeemInvite(second, b.id, code, T0),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('refuses a bad note, use limit or expiry when creating', async () => {
    const bad = [
      { note: '', maxUses: 1, expiresAt: ONE_DAY_LATER },
      { note: 'x', maxUses: 0, expiresAt: ONE_DAY_LATER },
      { note: 'x', maxUses: 1.5, expiresAt: ONE_DAY_LATER },
      { note: 'x', maxUses: 1, expiresAt: T0 },
    ];
    for (const invite of bad)
      await expectDbError(createInvite(database.app, invite, T0), 'invalid_input');
  });
});
