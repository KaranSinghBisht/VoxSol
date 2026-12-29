import { randomUUID } from 'node:crypto';
import { confirmAdult, getUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import type { ScreeningVerdict } from '@/features/screening/screen';
import { base58Of } from '@/features/signing/wire-fields';
import { answerOk, refuse } from '../route-answers';
import { screeningOutcome } from '../route-screening';
import { writeRoute, type RouteDeps, type UserCall } from '../user-route';
import {
  auditOf,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from './support/route-requests';
import { screeningListing, screeningWithoutList } from './support/screening';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from './support/test-database';
import { addressOf } from './support/test-wallet';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const Word = z.strictObject({ word: z.string().max(64) });
type Word = z.infer<typeof Word>;
const ERRORS = { nope: 409, address_blocked: 422, screening_unavailable: 503 } as const;
type Code = keyof typeof ERRORS;
type Call = UserCall<Word, undefined, Code>;

function route(
  handle: (
    call: Call,
  ) => ReturnType<Parameters<typeof writeRoute<Word, undefined, Code>>[0]['handle']>,
  options: {
    screening?: 'clear_only' | 'refuse_listed' | 'none';
    idempotency?: 'required' | 'none';
  } = {},
) {
  return writeRoute({
    name: 'test.write',
    routePath: '/api/test/route',
    errors: ERRORS,
    onboarding: 'not_required',
    input: Word,
    screening: options.screening ?? 'none',
    idempotency: options.idempotency ?? 'none',
    handle,
  });
}

async function send(
  write: ReturnType<typeof route>,
  body: unknown,
  extra: { deps?: Partial<RouteDeps>; key?: string; privyUserId?: string } = {},
) {
  const token = await privy.tokenFor(extra.privyUserId ?? newPrivyUserId());
  const headers: Record<string, string> =
    extra.key === undefined ? {} : { 'idempotency-key': extra.key };
  const { deps } = routeDeps(privy, database.app, extra.deps);
  return write(post('/api/test', body, { token, headers }), deps);
}

const WALLET = addressOf(71);
const verdict = (outcome: 'clear' | 'listed'): ScreeningVerdict => ({
  outcome,
  list: { publishedOn: '2026-12-05', fetchedAt: 0 },
});
const CANNOT_SAY: ScreeningVerdict = { outcome: 'cannot_say', reason: 'list_too_old' };

describe('screening, by the rule a route declares', () => {
  it('lets only clear through under clear_only, with distinct codes for listed and cannot say', () => {
    expect(screeningOutcome('clear_only', verdict('clear'))).toMatchObject({ ok: true });
    expect(screeningOutcome('clear_only', verdict('listed'))).toMatchObject({
      ok: false,
      error: 'address_blocked',
    });
    expect(screeningOutcome('clear_only', CANNOT_SAY)).toMatchObject({
      ok: false,
      error: 'screening_unavailable',
    });
  });

  it('refuses only listed under refuse_listed, and calls screening a bug under none', () => {
    expect(screeningOutcome('refuse_listed', CANNOT_SAY)).toMatchObject({ ok: true });
    expect(screeningOutcome('refuse_listed', verdict('listed'))).toMatchObject({
      error: 'address_blocked',
    });
    expect(() => screeningOutcome('none', verdict('clear'))).toThrow();
  });

  it("answers a money route's cannot-say with 503 screening_unavailable and Retry-After", async () => {
    const strict = route(
      async (call) => {
        const screened = await call.screen([WALLET]);
        return screened.ok ? answerOk({}) : refuse(screened.error);
      },
      { screening: 'clear_only' },
    );
    const unsure = await send(strict, { word: 'a' }, { deps: { screen: screeningWithoutList() } });
    expect(await read(unsure)).toEqual([503, { error: 'screening_unavailable' }, 'no-store']);
    expect(unsure.headers.get('retry-after')).toBe('30');
    const listed = await send(
      strict,
      { word: 'a' },
      { deps: { screen: screeningListing([WALLET]) } },
    );
    expect(await read(listed)).toEqual([422, { error: 'address_blocked' }, 'no-store']);
  });
});

describe('UserCall.transaction', () => {
  it('rolls the work back when it answers with a refusal', async () => {
    const privyUserId = newPrivyUserId();
    let userId = '';
    const write = route((call) => {
      userId = call.user.id;
      return call.transaction(async (tx) => {
        await confirmAdult(tx, call.user.id);
        return refuse('nope');
      });
    });
    expect((await send(write, { word: 'a' }, { privyUserId })).status).toBe(409);
    expect((await getUser(database.app, userId))?.adultConfirmedAt).toBeNull();
  });

  it('answers a connection lost before BEGIN with 503, not 500', async () => {
    const own = database.connectApp();
    const write = route(async (call) => {
      await own.end();
      return call.transaction(() => Promise.resolve(answerOk({})));
    });
    const response = await send(
      write,
      { word: 'a' },
      { deps: { database: () => ({ ok: true, db: own }) } },
    );
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
  });

  it('answers a COMMIT that fails with 503, not 500', async () => {
    const write = route((call) =>
      call.transaction(async (tx) => {
        await tx`create temp table commit_check (id int unique deferrable initially deferred) on commit drop`;
        await tx`insert into commit_check values (1), (1)`;
        return answerOk({});
      }),
    );
    const response = await send(write, { word: 'a' });
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
  });
});

describe('idempotency keys', () => {
  /** One audit entry per run that commits: the write's visible side effect. */
  const ENTRY = {
    kind: 'signature',
    proposalId: null,
    data: { signature: base58Of(new Uint8Array(64).fill(1)) },
  } as const;

  /** A write under idempotency keys that counts its runs and commits one audit entry each. */
  function counted() {
    const runs = vi.fn();
    const users: string[] = [];
    const write = route(
      (call) => {
        runs();
        users.push(call.user.id);
        return call.transaction(async (tx) => {
          await call.audit(tx, ENTRY);
          if (call.input.word === 'nope') return refuse('nope');
          return answerOk({ stored: call.input.word }, 201);
        });
      },
      { idempotency: 'required' },
    );
    return { write, runs, users };
  }

  it('refuses a write without a key, or with a key that is no UUID', async () => {
    const { write, runs } = counted();
    expect((await send(write, { word: 'a' })).status).toBe(400);
    expect((await send(write, { word: 'a' }, { key: 'not-a-uuid' })).status).toBe(400);
    expect(runs).not.toHaveBeenCalled();
  });

  it('sends the stored answer again for a retry, without running the write twice', async () => {
    const { write, runs } = counted();
    const [key, privyUserId] = [randomUUID(), newPrivyUserId()];
    const first = await send(write, { word: 'a' }, { key, privyUserId });
    expect(await read(first)).toEqual([201, { stored: 'a' }, 'no-store']);
    const retry = await send(write, { word: 'a' }, { key, privyUserId });
    expect(await read(retry)).toEqual([201, { stored: 'a' }, 'no-store']);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    expect(runs).toHaveBeenCalledTimes(1);
  });

  it('refuses the same key with another body: idempotency_key_reused', async () => {
    const { write } = counted();
    const [key, privyUserId] = [randomUUID(), newPrivyUserId()];
    await send(write, { word: 'a' }, { key, privyUserId });
    expect(await read(await send(write, { word: 'b' }, { key, privyUserId }))).toEqual([
      422,
      { error: 'idempotency_key_reused' },
      'no-store',
    ]);
  });

  it('stores no refusal, and rolls its write back: a retry runs again', async () => {
    const { write, runs, users } = counted();
    const [key, privyUserId] = [randomUUID(), newPrivyUserId()];
    expect((await send(write, { word: 'nope' }, { key, privyUserId })).status).toBe(409);
    expect((await send(write, { word: 'nope' }, { key, privyUserId })).status).toBe(409);
    expect(runs).toHaveBeenCalledTimes(2);
    expect(await auditOf(database.app, users[0] ?? '')).toEqual([]);
  });

  it('gives two requests racing with one key one write and the same answer', async () => {
    const { write, users } = counted();
    const [key, privyUserId] = [randomUUID(), newPrivyUserId()];
    const answers = await Promise.all([
      send(write, { word: 'a' }, { key, privyUserId }),
      send(write, { word: 'a' }, { key, privyUserId }),
    ]);
    expect(await Promise.all(answers.map(read))).toEqual([
      [201, { stored: 'a' }, 'no-store'],
      [201, { stored: 'a' }, 'no-store'],
    ]);
    expect(await auditOf(database.app, users[0] ?? '')).toHaveLength(1);
  });

  it('records a refusal in a transaction of its own that is never stored under the key', async () => {
    const runs = vi.fn();
    const users: string[] = [];
    const write = route(
      async (call) => {
        runs();
        users.push(call.user.id);
        await call.recordRefusal(async (tx) => {
          await call.audit(tx, ENTRY);
        });
        return refuse('nope');
      },
      { idempotency: 'required' },
    );
    const [key, privyUserId] = [randomUUID(), newPrivyUserId()];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const answer = await send(write, { word: 'a' }, { key, privyUserId });
      expect([answer.status, answer.headers.get('idempotent-replayed')]).toEqual([409, null]);
    }
    expect(runs).toHaveBeenCalledTimes(2);
    expect(await auditOf(database.app, users[0] ?? '')).toHaveLength(2);
    const keys = await database.app<{ n: number }[]>`
      select count(*)::int as n from voxsol.idempotency_keys where key = ${key}
    `;
    expect(keys[0]?.n).toBe(0);
  });

  it.each([
    [
      'answers other than the success it stored',
      async (call: Call) => {
        await call.transaction(() => Promise.resolve(answerOk({ stored: 'x' })));
        return refuse<Code>('nope');
      },
    ],
    ['answers ok without storing anything', () => Promise.resolve(answerOk<Code>({ ok: 1 }))],
    [
      'stores a second answer',
      async (call: Call) => {
        await call.transaction(() => Promise.resolve(answerOk({ first: 1 })));
        return call.transaction(() => Promise.resolve(answerOk({ second: 2 })));
      },
    ],
  ])('answers 500 and reports a route that %s', async (_label, handle) => {
    const report = vi.fn(() => Promise.resolve());
    const write = route(handle, { idempotency: 'required' });
    const answer = await send(write, { word: 'a' }, { key: randomUUID(), deps: { report } });
    expect(await read(answer)).toEqual([500, { error: 'internal_error' }, 'no-store']);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'IdempotencyMisuse' }),
      expect.anything(),
    );
  });
});
