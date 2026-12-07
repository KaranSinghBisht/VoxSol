import { getAddressBook, upsertUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SIGNED_AT_MAX_AGE_MS, SIGNED_AT_MAX_AHEAD_MS } from '@/server/signed-message';
import {
  auditOf,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { screeningListing, screeningWithoutList, signedAt } from '@/server/test/support/screening';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf, throwawayWallet } from '@/server/test/support/test-wallet';
import { changeRoute } from '../change-handler';
import { contactsUser, signedChange, type Edit } from './change-helpers';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const MOM = { name: 'Mom', address: addressOf(11) };
const RAVI = { name: 'Ravi Kumar', address: addressOf(12) };
const add = (contact: Omit<Edit, 'action'>): Edit => ({ action: 'add', ...contact });
const remove = (contact: Omit<Edit, 'action'>): Edit => ({ action: 'remove', ...contact });

const refused = (error: string, status: number) => [status, { error }, 'no-store'];

describe('POST /api/contacts/changes: stored changes', () => {
  it('adds, then removes, each as the next number, each in the audit chain without the name', async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy);
    const first = await signedChange(wallet, [], add(MOM), 1);
    expect(await read(await send(first))).toEqual([201, { change: 1 }, 'no-store']);
    const second = await signedChange(wallet, [MOM], remove(MOM), 2);
    expect(await read(await send(second))).toEqual([201, { change: 2 }, 'no-store']);
    const book = await getAddressBook(database.app, user.id);
    expect(book.contacts).toEqual([]);
    expect(book.latest).toMatchObject({
      changeNumber: 2,
      action: 'remove',
      bookHash: second.bookAfter,
    });
    const entry = (change: typeof first, screening: object) => ({
      kind: 'contact_change',
      data: {
        decision: 'stored',
        changeNumber: String(change.change),
        action: change.action,
        address: change.address,
        bookHash: change.bookAfter,
        signedAt: change.signedAt,
        signature: change.signature,
        ...screening,
      },
    });
    expect(await auditOf(database.app, user.id)).toEqual([
      entry(first, { screening: 'clear', screeningNote: '2026-12-05' }),
      entry(second, { screening: null, screeningNote: null }),
    ]);
  });

  it("saves a contact when screening can't say, and the audit entry records it", async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy, {
      screen: screeningWithoutList(),
    });
    expect((await send(await signedChange(wallet, [], add(MOM), 1))).status).toBe(201);
    expect((await auditOf(database.app, user.id))[0]?.data).toMatchObject({
      screening: 'cannot_say',
      screeningNote: 'list_unavailable',
    });
  });

  it('screens only an added address', async () => {
    const screen = screeningListing([]);
    const { send, wallet } = await contactsUser(database.app, privy, { screen });
    expect((await send(await signedChange(wallet, [], add(MOM), 1))).status).toBe(201);
    expect((await send(await signedChange(wallet, [MOM], remove(MOM), 2))).status).toBe(201);
    expect(screen.mock.calls).toEqual([[[MOM.address]]]);
  });
});

describe('POST /api/contacts/changes: refusals about the signature', () => {
  it('refuses a change signed for another wallet: wrong_wallet', async () => {
    const { send } = await contactsUser(database.app, privy);
    const other = await throwawayWallet();
    const body = await signedChange(other, [], add(MOM), 1);
    expect(await read(await send(body))).toEqual(refused('wrong_wallet', 403));
  });

  it("refuses the user's wallet signed by another key, or altered fields: signature_invalid", async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy);
    const forger = await throwawayWallet();
    const forged = await signedChange(wallet, [], add(MOM), 1, {}, forger);
    const altered = { ...(await signedChange(wallet, [], add(MOM), 1)), address: RAVI.address };
    for (const body of [forged, altered]) {
      expect(await read(await send(body))).toEqual(refused('signature_invalid', 422));
    }
    expect((await getAddressBook(database.app, user.id)).latest).toBeNull();
  });

  it.each([
    ['older than 5 minutes', -SIGNED_AT_MAX_AGE_MS - 1],
    ['more than 2 minutes ahead', SIGNED_AT_MAX_AHEAD_MS + 1],
  ])('refuses a change signed %s: stale_signature', async (_label, offset) => {
    const { send, wallet } = await contactsUser(database.app, privy);
    const body = await signedChange(wallet, [], add(MOM), 1, { signedAt: signedAt(offset) });
    expect(await read(await send(body))).toEqual(refused('stale_signature', 422));
  });
});

describe('POST /api/contacts/changes: refusals about the book', () => {
  it('refuses a number that is not the next one, and a replayed old change: change_conflict', async () => {
    const { send, wallet } = await contactsUser(database.app, privy);
    const skipping = await signedChange(wallet, [], add(MOM), 3);
    expect(await read(await send(skipping))).toEqual(refused('change_conflict', 409));
    const first = await signedChange(wallet, [], add(MOM), 1);
    expect((await send(first)).status).toBe(201);
    expect(await read(await send(first))).toEqual(refused('change_conflict', 409));
    expect((await send(await signedChange(wallet, [MOM], add(RAVI), 2))).status).toBe(201);
    expect(await read(await send(first))).toEqual(refused('change_conflict', 409));
  });

  it('refuses a signed hash that is not the book after the change: book_mismatch', async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy);
    const wrongBook = await signedChange(wallet, [RAVI], add(MOM), 1);
    expect(await read(await send(wrongBook))).toEqual(refused('book_mismatch', 409));
    expect((await getAddressBook(database.app, user.id)).latest).toBeNull();
  });

  it('refuses a name in use by contactNameKey: name_taken', async () => {
    const { send, wallet } = await contactsUser(database.app, privy);
    expect((await send(await signedChange(wallet, [], add(MOM), 1))).status).toBe(201);
    const twin = { name: 'mom', address: addressOf(13) };
    const body = await signedChange(wallet, [MOM], add(twin), 2, { bookAfter: 'a'.repeat(64) });
    expect(await read(await send(body))).toEqual(refused('name_taken', 409));
  });

  it.each([
    ['a hidden character', 'Ravi​Kumar'],
    ['more than 64 characters', 'R'.repeat(65)],
    ['a long number', 'Ravi 98765 43210'],
  ])('refuses a name with %s: invalid_name', async (_label, name) => {
    const { send, wallet } = await contactsUser(database.app, privy);
    const body = await signedChange(wallet, [], add({ name, address: addressOf(14) }), 1, {
      bookAfter: 'b'.repeat(64),
    });
    expect(await read(await send(body))).toEqual(refused('invalid_name', 422));
  });

  it('refuses removing a contact the book does not hold: contact_not_found', async () => {
    const { send, wallet } = await contactsUser(database.app, privy);
    expect((await send(await signedChange(wallet, [], add(MOM), 1))).status).toBe(201);
    const elsewhere = { name: 'Mom', address: addressOf(15) };
    const body = await signedChange(wallet, [MOM], remove(elsewhere), 2);
    expect(await read(await send(body))).toEqual(refused('contact_not_found', 409));
  });

  it("refuses the user's own wallet as a contact: address_is_wallet", async () => {
    const { send, wallet } = await contactsUser(database.app, privy);
    const self = { name: 'Me', address: wallet.address };
    const body = await signedChange(wallet, [], add(self), 1);
    expect(await read(await send(body))).toEqual(refused('address_is_wallet', 409));
  });

  it('refuses an address the sanctions list names: address_blocked, audited, not stored', async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy, {
      screen: screeningListing([MOM.address]),
    });
    const body = await signedChange(wallet, [], add(MOM), 1);
    expect(await read(await send(body))).toEqual(refused('address_blocked', 422));
    expect((await getAddressBook(database.app, user.id)).latest).toBeNull();
    expect((await auditOf(database.app, user.id))[0]?.data).toMatchObject({
      decision: 'refused',
      screening: 'listed',
    });
  });
});

describe('POST /api/contacts/changes: the kit around it', () => {
  it('refuses a user who has not completed first use: onboarding_required', async () => {
    const wallet = await throwawayWallet();
    const privyUserId = newPrivyUserId();
    await upsertUser(database.app, privyUserId);
    const route = changeRoute({});
    const { deps } = routeDeps(privy, database.app);
    const token = await privy.tokenFor(privyUserId);
    const body = await signedChange(wallet, [], add(MOM), 1);
    const response = await route(post('/api/contacts/changes', body, { token }), deps);
    expect(await read(response)).toEqual(refused('onboarding_required', 403));
  });

  it('answers unauthorized, invalid_request, rate_limited and unavailable', async () => {
    const { route, deps, token, wallet } = await contactsUser(database.app, privy);
    const body = await signedChange(wallet, [], add(MOM), 1);
    const send = (request: Request, extra = {}) => route(request, { ...deps, ...extra });
    const path = '/api/contacts/changes';
    expect(await read(await send(post(path, body)))).toEqual(refused('unauthorized', 401));
    const bad = post(path, { ...body, action: 'rename' }, { token });
    expect(await read(await send(bad))).toEqual(refused('invalid_request', 400));
    const deny = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 9 }));
    const limited = await send(post(path, body, { token }), {
      budgets: { read: deny, write: deny },
    });
    expect(await read(limited)).toEqual(refused('rate_limited', 429));
    const dead = database.connectApp();
    await dead.end();
    const down = await send(post(path, body, { token }), {
      database: () => ({ ok: true, db: dead }),
    });
    expect(await read(down)).toEqual(refused('unavailable', 503));
  });

  it('refuses a valid signed change from another site: forbidden_origin, nothing stored', async () => {
    const { route, deps, token, wallet, user } = await contactsUser(database.app, privy);
    const body = await signedChange(wallet, [], add(MOM), 1);
    const request = post('/api/contacts/changes', body, {
      token,
      origin: 'https://attacker.example',
    });
    expect(await read(await route(request, deps))).toEqual(refused('forbidden_origin', 403));
    expect((await getAddressBook(database.app, user.id)).latest).toBeNull();
  });
});
