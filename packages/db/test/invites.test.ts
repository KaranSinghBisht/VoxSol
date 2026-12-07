import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashInviteCode, newInviteCode, normalizeInviteCode } from '../src/invites/invite-code.ts';
import { createInvite, hasRedeemedInvite, redeemInvite } from '../src/invites/invites.ts';
import { expireInvite } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newUser } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

/** Far enough ahead that no test run reaches it; expiry is tested by ageing a row instead. */
const FAR_FUTURE = new Date('2999-01-01T00:00:00.000Z');

function invite(note: string, maxUses: number) {
  return createInvite(database.app, { note, maxUses, expiresAt: FAR_FUTURE });
}

describe('invite codes', () => {
  it('are 20 Crockford base32 characters in four groups, different every time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newInviteCode()));
    expect(codes.size).toBe(200);
    for (const code of codes) {
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
    }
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
    const { code, inviteId } = await invite('Rohit', 1);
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
    const { code, inviteId } = await invite('Lucknow testers', 2);
    const user = await newUser(database.app);
    expect(await hasRedeemedInvite(database.app, user.id)).toBe(false);
    expect(await redeemInvite(database.app, user.id, code.toLowerCase())).toEqual({ inviteId });
    expect(await hasRedeemedInvite(database.app, user.id)).toBe(true);
    await expectDbError(redeemInvite(database.app, user.id, code), 'invite_already_redeemed');
    const counted = await database.asOwner(
      (sql) => sql<{ use_count: number }[]>`
        select use_count from voxsol.invites where id = ${inviteId}
      `,
    );
    expect(counted[0]?.use_count).toBe(1);
  });

  it('refuses a used-up code, an unknown one and nonsense', async () => {
    const single = await invite('One', 1);
    await redeemInvite(database.app, (await newUser(database.app)).id, single.code);
    const late = await newUser(database.app);
    await expectDbError(redeemInvite(database.app, late.id, single.code), 'invite_used_up');
    await expectDbError(redeemInvite(database.app, late.id, newInviteCode()), 'invite_not_found');
    await expectDbError(redeemInvite(database.app, late.id, "' or 1=1 --"), 'invite_not_found');
    expect(await hasRedeemedInvite(database.app, late.id)).toBe(false);
  });

  it('refuses a code past its expiry by the database clock, whatever the caller thinks', async () => {
    const short = await invite('Short', 5);
    await expireInvite(database, short.inviteId);
    const user = await newUser(database.app);
    await expectDbError(redeemInvite(database.app, user.id, short.code), 'invite_expired');
  });
});

describe('createInvite', () => {
  it('refuses a bad note, use limit, or an expiry already past by the database clock', async () => {
    const bad = [
      { note: '', maxUses: 1, expiresAt: FAR_FUTURE },
      { note: 'x', maxUses: 0, expiresAt: FAR_FUTURE },
      { note: 'x', maxUses: 1.5, expiresAt: FAR_FUTURE },
      { note: 'x', maxUses: 1, expiresAt: new Date('2000-01-01T00:00:00.000Z') },
    ];
    for (const input of bad)
      await expectDbError(createInvite(database.app, input), 'invalid_input');
  });
});
