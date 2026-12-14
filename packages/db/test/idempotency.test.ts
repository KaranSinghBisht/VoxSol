import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import {
  checkIdempotencyKey,
  pruneIdempotencyKeys,
  saveIdempotentAnswer,
  type IdempotencyLookup,
  type IdempotentAnswer,
} from '../src/idempotency/idempotency.ts';
import { transaction } from '../src/transaction.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newUser } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function lookup(overrides: Partial<IdempotencyLookup> = {}): IdempotencyLookup {
  return { key: randomUUID(), route: 'sends.submit', requestHash: 'a'.repeat(64), ...overrides };
}

const ANSWER = { status: 201, body: { proposal: 'p1', change: 3 } };

describe('idempotency keys', () => {
  it('keeps prices with fractions exactly, for a plan answer replayed to a retry', async () => {
    const user = await newUser(database.app);
    const key = lookup({ route: 'swaps.plan' });
    const answer = {
      status: 201,
      body: { valuation: { inrPerUsd: 90.1534, usdPrices: { SOL: 132.27, USDC: 0.99987 } } },
    };
    await saveIdempotentAnswer(database.app, user.id, key, answer);
    expect(await checkIdempotencyKey(database.app, user.id, key)).toEqual({
      kind: 'answered',
      answer,
    });
  });

  it('still refuses a number JSON cannot hold', async () => {
    const user = await newUser(database.app);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        saveIdempotentAnswer(database.app, user.id, lookup(), {
          status: 201,
          body: { price: bad },
        }),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    }
  });

  it('finds nothing, then the stored answer under the same key, route and body', async () => {
    const user = await newUser(database.app);
    const key = lookup();
    expect(await checkIdempotencyKey(database.app, user.id, key)).toEqual({ kind: 'none' });
    await saveIdempotentAnswer(database.app, user.id, key, ANSWER);
    expect(await checkIdempotencyKey(database.app, user.id, key)).toEqual({
      kind: 'answered',
      answer: ANSWER,
    });
  });

  it('calls the same key with another body or route a mismatch', async () => {
    const user = await newUser(database.app);
    const key = lookup();
    await saveIdempotentAnswer(database.app, user.id, key, ANSWER);
    const otherBody = { ...key, requestHash: 'b'.repeat(64) };
    const otherRoute = { ...key, route: 'contacts.change' };
    for (const other of [otherBody, otherRoute]) {
      expect(await checkIdempotencyKey(database.app, user.id, other)).toEqual({ kind: 'mismatch' });
    }
  });

  it("keeps each user's keys apart", async () => {
    const [alice, bob] = [await newUser(database.app), await newUser(database.app)];
    const key = lookup();
    await saveIdempotentAnswer(database.app, alice.id, key, ANSWER);
    expect(await checkIdempotencyKey(database.app, bob.id, key)).toEqual({ kind: 'none' });
    await saveIdempotentAnswer(database.app, bob.id, key, { status: 200, body: {} });
  });

  it('refuses a second answer under one key, and rolls back the write it came with', async () => {
    const user = await newUser(database.app);
    const key = lookup();
    await saveIdempotentAnswer(database.app, user.id, key, ANSWER);
    const second = transaction(database.app, async (tx) => {
      await saveIdempotentAnswer(tx, user.id, { ...key, route: 'other.route' }, ANSWER);
    });
    expect(
      await second.then(
        () => 'stored',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('idempotency_key_taken');
    expect(await checkIdempotencyKey(database.app, user.id, key)).toMatchObject({
      kind: 'answered',
    });
  });

  it('forgets keys older than a day, by the database clock', async () => {
    const user = await newUser(database.app);
    const [old, recent] = [lookup(), lookup()];
    await saveIdempotentAnswer(database.app, user.id, old, ANSWER);
    await saveIdempotentAnswer(database.app, user.id, recent, ANSWER);
    await database.asOwner(
      (sql) => sql`
        update voxsol.idempotency_keys set created_at = created_at - interval '25 hours'
        where user_id = ${user.id} and key = ${old.key}
      `,
    );
    expect(await pruneIdempotencyKeys(database.app)).toBeGreaterThanOrEqual(1);
    expect(await checkIdempotencyKey(database.app, user.id, old)).toEqual({ kind: 'none' });
    expect(await checkIdempotencyKey(database.app, user.id, recent)).toMatchObject({
      kind: 'answered',
    });
  });

  it('refuses a body that is not a JSON object, or a status outside 2xx', async () => {
    const user = await newUser(database.app);
    // A fraction is fine (plan answers carry prices); a number JSON can't hold is not.
    const bad: IdempotentAnswer[] = [
      { status: 500, body: {} },
      { status: 200, body: { amount: Number.NaN } },
    ];
    for (const answer of bad) {
      const run = saveIdempotentAnswer(database.app, user.id, lookup(), answer);
      expect(
        await run.then(
          () => 'stored',
          (error: unknown) => toDbError(error).code,
        ),
      ).toBe('invalid_input');
    }
  });
});
