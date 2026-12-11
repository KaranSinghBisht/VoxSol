import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newUser } from '../support/fixtures.ts';
import { eraseDueUsers, keepAccount, requestAccountDeletion } from '../../src/users/deletion.ts';
import {
  startRealDatabase,
  TEST_DATABASE_URL,
  waitForBlocked,
  type RealDatabase,
} from './support/real-database.ts';

/**
 * Keep and the daily erasure share voxsol.lock_account_deletion. This holds
 * that lock, starts both, and waits until both are blocked. Without the lock
 * in either one, waitForBlocked stays false. Runs only when TEST_DATABASE_URL
 * is set: PGlite never overlaps two transactions.
 */

let database: RealDatabase;

describe.skipIf(TEST_DATABASE_URL === undefined)('account deletion races', () => {
  beforeAll(async () => {
    database = await startRealDatabase(TEST_DATABASE_URL ?? '');
  });

  afterAll(async () => {
    await database.stop();
  });

  it('lets keep and erasure pass the lock one at a time', async () => {
    const asker = await database.connectApp();
    const job = await database.connectApp();
    const user = await newUser(asker);
    await requestAccountDeletion(asker, user.id);
    await database.owner.begin(async (tx) => {
      await tx`alter table voxsol.users disable trigger users_stamp`;
      await tx`
        update voxsol.users
        set deletion_requested = true,
            deletion_requested_at = voxsol.clock() - interval '7 days'
        where id = ${user.id}::uuid
      `;
      await tx`alter table voxsol.users enable trigger users_stamp`;
    });
    const gate = await database.hold(
      (tx) => tx`select voxsol.lock_account_deletion(${user.id}::uuid)`,
    );
    const erasing = eraseDueUsers(job, 100).then((batch) => batch.erased);
    const keeping = keepAccount(asker, user.id);
    expect(
      await waitForBlocked(database.owner, 2),
      'keep and erasure never both blocked on the deletion lock',
    ).toBe(true);
    await gate.release();
    const [erased, kept] = await Promise.all([erasing, keeping]);
    const [row] = await database.owner<{ deletion_requested: boolean }[]>`
      select deletion_requested from voxsol.users where id = ${user.id}::uuid
    `;
    if (kept) {
      expect(erased).toBe(0);
      expect(row?.deletion_requested).toBe(false);
      return;
    }
    expect(erased).toBe(1);
    expect(row).toBeUndefined();
  });
});
