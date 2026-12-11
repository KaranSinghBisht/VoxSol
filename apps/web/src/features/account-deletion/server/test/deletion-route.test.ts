import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  newPrivyUserId,
  read,
  routeDeps,
  SITE,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { keepAccountRoute, requestDeletionRoute } from '../deletion-route';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

function write(method: 'POST' | 'DELETE', token: string, origin: string | null = SITE): Request {
  const headers = new Headers();
  headers.set('authorization', `Bearer ${token}`);
  if (origin !== null) headers.set('origin', origin);
  return new Request(`${SITE}/api/me/deletion`, { method, headers });
}

describe('POST and DELETE /api/me/deletion', () => {
  it('asks, then keeps the account, and answers with no-store', async () => {
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const asked = await read(await requestDeletionRoute()(write('POST', token), deps));
    expect(asked[0]).toBe(200);
    expect(asked[2]).toBe('no-store');
    expect(typeof (asked[1] as { deletionDate: unknown }).deletionDate).toBe('string');
    const rows = await database.app<{ deletion_requested: boolean }[]>`
      select deletion_requested from voxsol.users where privy_user_id = ${privyUserId}
    `;
    expect(rows).toEqual([{ deletion_requested: true }]);
    const kept = await read(await keepAccountRoute()(write('DELETE', token), deps));
    expect(kept).toMatchObject([200, { deletionDate: null }, 'no-store']);
    const after = await database.app<{ deletion_requested: boolean }[]>`
      select deletion_requested from voxsol.users where privy_user_id = ${privyUserId}
    `;
    expect(after).toEqual([{ deletion_requested: false }]);
    // A second Keep finds nothing to undo: a 409, never a 200 that reads as kept.
    const again = await read(await keepAccountRoute()(write('DELETE', token), deps));
    expect(again).toMatchObject([409, { error: 'nothing_to_keep' }, 'no-store']);
  });

  it('answers nothing_to_keep after erasure, instead of a 200 for the fresh row', async () => {
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    await read(await requestDeletionRoute()(write('POST', token), deps));
    await database.asOwner(
      (sql) => sql`
        select voxsol.erase_user(id) from voxsol.users where privy_user_id = ${privyUserId}
      `,
    );
    const kept = await read(await keepAccountRoute()(write('DELETE', token), deps));
    expect(kept).toMatchObject([409, { error: 'nothing_to_keep' }, 'no-store']);
  });

  it('refuses another site before it creates a user', async () => {
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const refused = await read(
      await requestDeletionRoute()(write('POST', token, 'https://attacker.example'), deps),
    );
    expect(refused).toMatchObject([403, { error: 'forbidden_origin' }, 'no-store']);
    const rows = await database.app<{ id: string }[]>`
      select id from voxsol.users where privy_user_id = ${privyUserId}
    `;
    expect(rows).toEqual([]);
  });
});
