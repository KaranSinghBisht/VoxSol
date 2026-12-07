import type { Address } from '@solana/kit';
import { upsertUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  get,
  newPrivyUserId,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf } from '@/server/test/support/test-wallet';
import type { BookMemory, SeenChange } from '../../book-memory';
import { BookResponse } from '../../contract';
import { verifyBook } from '../../verify-book';
import { bookRoute } from '../book-handler';
import { contactsUser, signedChange } from './change-helpers';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** The browser's memory of the newest change it has seen, as a map. */
function memory(): BookMemory {
  const seen = new Map<Address, SeenChange>();
  return {
    read: (wallet) => seen.get(wallet) ?? null,
    write: (wallet, change) => seen.set(wallet, change),
  };
}

const MOM = { name: 'Mom', address: addressOf(31) };
const RAVI = { name: 'रवि', address: addressOf(32) };

describe('GET /api/contacts', () => {
  it('answers 401 without a token', async () => {
    const { deps } = routeDeps(privy, database.app);
    expect(await read(await bookRoute(get('/api/contacts'), deps))).toEqual([
      401,
      { error: 'unauthorized' },
      'no-store',
    ]);
  });

  it('refuses a user who has not completed first use: onboarding_required', async () => {
    const privyUserId = newPrivyUserId();
    await upsertUser(database.app, privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const response = await bookRoute(get('/api/contacts', await privy.tokenFor(privyUserId)), deps);
    expect(await read(response)).toEqual([403, { error: 'onboarding_required' }, 'no-store']);
  });

  it('serves a book never changed as empty, with no latest change', async () => {
    const { deps, token } = await contactsUser(database.app, privy);
    expect(await read(await bookRoute(get('/api/contacts', token), deps))).toEqual([
      200,
      { contacts: [], latestChange: null },
      'no-store',
    ]);
  });

  it("serves the stored book in the contract's shape, and the browser's own check accepts it", async () => {
    const { deps, token, wallet, send } = await contactsUser(database.app, privy);
    const first = await signedChange(wallet, [], { action: 'add', ...MOM }, 1);
    const second = await signedChange(wallet, [MOM], { action: 'add', ...RAVI }, 2);
    expect((await send(first)).status).toBe(201);
    expect((await send(second)).status).toBe(201);
    const [status, body] = await read(await bookRoute(get('/api/contacts', token), deps));
    expect(status).toBe(200);
    const served = BookResponse.parse(body);
    expect(served.latestChange).toEqual({
      action: 'add',
      name: RAVI.name,
      address: RAVI.address,
      change: 2,
      bookAfter: second.bookAfter,
      signedAt: second.signedAt,
      signature: second.signature,
    });
    expect(Object.keys(body as object).sort()).toEqual(['contacts', 'latestChange']);
    const state = await verifyBook(served, wallet.address, memory());
    expect(state).toMatchObject({ status: 'usable', change: 2 });
    expect(state.status === 'usable' ? state.entries.map((each) => each.name).sort() : []).toEqual([
      'Mom',
      'रवि',
    ]);
  });
});
