import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import { recordFirstUse, type FirstUseInput } from '../src/users/first-use.ts';
import { eraseUser } from '../src/users/erase.ts';
import { getUser, setUserWallet, upsertUser } from '../src/users/users.ts';
import { dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, signature } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

let users = 0;

async function freshUser() {
  users += 1;
  return upsertUser(database.app, `did:privy:firstuse${String(process.pid)}x${String(users)}`);
}

function statement(label: string, overrides: Partial<FirstUseInput> = {}): FirstUseInput {
  return {
    wallet: address(`wallet:${label}`),
    termsVersion: '2026-12-02',
    privacyVersion: '2026-12-02',
    signedAt: new Date('2026-12-07T10:00:00.000Z'),
    signature: signature(`first-use:${label}`),
    ...overrides,
  };
}

async function statementsOf(userId: string) {
  return database.app<{ wallet_address: string; signature: string; received_at: Date }[]>`
    select wallet_address, signature, received_at from voxsol.first_use_statements
    where user_id = ${userId}
  `;
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('recordFirstUse', () => {
  it('binds the wallet, records the three facts and stores the statement, timed by the database', async () => {
    const user = await freshUser();
    const before = await dbNow(database);
    const recorded = await recordFirstUse(database.app, user.id, statement('a'));
    const after = await dbNow(database);
    expect(recorded.user.walletAddress).toBe(address('wallet:a'));
    expect(recorded.user.adultConfirmedAt).not.toBeNull();
    expect([recorded.user.termsVersion, recorded.user.privacyVersion]).toEqual([
      '2026-12-02',
      '2026-12-02',
    ]);
    expectBetween(recorded.statement.receivedAt, before, after);
    const [row] = await statementsOf(user.id);
    expect([row?.wallet_address, row?.signature]).toEqual([
      address('wallet:a'),
      signature('first-use:a'),
    ]);
  });

  it('stores nothing at all when the wallet is not the one already bound', async () => {
    const user = await freshUser();
    await setUserWallet(database.app, user.id, address('wallet:bound'));
    const run = () => recordFirstUse(database.app, user.id, statement('other'));
    expect(await outcome(run)).toBe('wallet_mismatch');
    const stored = await getUser(database.app, user.id);
    expect([stored?.adultConfirmedAt, stored?.termsVersion]).toEqual([null, null]);
    expect(await statementsOf(user.id)).toHaveLength(0);
  });

  it("refuses another user's wallet, and the same signature twice, leaving no trace", async () => {
    const owner = await freshUser();
    await recordFirstUse(database.app, owner.id, statement('held'));
    const other = await freshUser();
    const taken = () => recordFirstUse(database.app, other.id, statement('held'));
    expect(await outcome(taken)).toBe('wallet_taken');
    const replay = () =>
      recordFirstUse(
        database.app,
        other.id,
        statement('fresh', { signature: signature('first-use:held') }),
      );
    expect(await outcome(replay)).toBe('first_use_replayed');
    expect((await getUser(database.app, other.id))?.walletAddress).toBeNull();
  });

  it('keeps a new statement for a new document version, beside the first', async () => {
    const user = await freshUser();
    await recordFirstUse(database.app, user.id, statement('v1'));
    const next = statement('v1', { termsVersion: '2027-01-15', signature: signature('again') });
    const recorded = await recordFirstUse(database.app, user.id, next);
    expect(recorded.user.termsVersion).toBe('2027-01-15');
    expect(await statementsOf(user.id)).toHaveLength(2);
  });

  it('never lets a statement change: the app has no grant, the owner meets the trigger', async () => {
    const user = await freshUser();
    await recordFirstUse(database.app, user.id, statement('fixed'));
    const update = () =>
      database.app`update voxsol.first_use_statements set terms_version = 'x' where user_id = ${user.id}`;
    expect(await outcome(update)).toBe('permission_denied');
    const stamp = () =>
      database.app`
        insert into voxsol.first_use_statements (
          user_id, wallet_address, terms_version, privacy_version, signed_at, signature, received_at
        ) values (${user.id}, ${address('wallet:fixed')}, 'a', 'b', now(), ${signature('stamp')}, now())
      `;
    expect(await outcome(stamp)).toBe('permission_denied');
    for (const work of ['update', 'delete', 'truncate'] as const) {
      const asOwner = () =>
        database.asOwner(async (sql) => {
          if (work === 'update')
            await sql`update voxsol.first_use_statements set terms_version = 'x'`;
          if (work === 'delete') await sql`delete from voxsol.first_use_statements`;
          if (work === 'truncate') await sql`truncate voxsol.first_use_statements`;
        });
      expect(await outcome(asOwner)).toBe('immutable');
    }
  });

  it("goes when the user is erased, and every other user's statements stay", async () => {
    const [leaving, staying] = [await freshUser(), await freshUser()];
    await recordFirstUse(database.app, leaving.id, statement('leaving'));
    await recordFirstUse(database.app, staying.id, statement('staying'));
    await database.asOwner((sql) => eraseUser(sql, leaving.id));
    expect(await statementsOf(leaving.id)).toHaveLength(0);
    expect(await statementsOf(staying.id)).toHaveLength(1);
  });
});
