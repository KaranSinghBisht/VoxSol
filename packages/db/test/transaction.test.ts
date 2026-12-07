import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbError } from '../src/errors.ts';
import { transaction } from '../src/transaction.ts';
import { confirmAdult, getUser } from '../src/users/users.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newUser } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

class Rollback extends Error {}

async function thrown(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return null;
}

describe('transaction', () => {
  it('passes on exactly what the work threw, and rolls the work back', async () => {
    const user = await newUser(database.app);
    const mine = new Rollback();
    const error = await thrown(() =>
      transaction(database.app, async (tx) => {
        await confirmAdult(tx, user.id);
        throw mine;
      }),
    );
    expect(error).toBe(mine);
    expect((await getUser(database.app, user.id))?.adultConfirmedAt).toBeNull();
    const own = new DbError('contact_change_out_of_order');
    expect(await thrown(() => transaction(database.app, () => Promise.reject(own)))).toBe(own);
  });

  it('answers a connection that fails before BEGIN with unavailable, not a driver error', async () => {
    const dead = database.connectApp();
    await dead.end();
    const error = await thrown(() => transaction(dead, () => Promise.resolve(1)));
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).code).toBe('unavailable');
  });

  it('answers a COMMIT that fails with unavailable, even for a constraint checked at commit', async () => {
    const error = await thrown(() =>
      transaction(database.owner, async (tx) => {
        await tx`create temp table commit_check (id int unique deferrable initially deferred) on commit drop`;
        await tx`insert into commit_check values (1), (1)`;
      }),
    );
    expect(error).toBeInstanceOf(DbError);
    expect([(error as DbError).code, (error as DbError).sqlState]).toEqual([
      'unavailable',
      '23505',
    ]);
  });

  it('returns the work result', async () => {
    expect(await transaction(database.app, () => Promise.resolve('done'))).toBe('done');
  });
});
