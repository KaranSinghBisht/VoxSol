import { DbError, getUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { answerOk, refuse } from '../route-answers';
import { MAX_BODY_BYTES } from '../route-body';
import { readRoute, writeRoute, type RouteDeps, type UserCall } from '../user-route';
import {
  get,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from './support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from './support/test-database';
import { addressOf, onboardedUser } from './support/test-wallet';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const Echo = z.strictObject({ word: z.string().max(4096) });
type Echo = z.infer<typeof Echo>;
const ECHO_ERRORS = { nope: 409, reload: 409, over: 422, upstream: 502 } as const;
type EchoError = keyof typeof ECHO_ERRORS;

/** A stand-in handler: echoes the word, or refuses or throws on cue. */
function echo({ user, input }: UserCall<Echo, undefined, EchoError>) {
  if (input.word === 'nope') return Promise.resolve(refuse<EchoError>('nope'));
  if (input.word === 'over') {
    return Promise.resolve(refuse<EchoError>('over', { valueInr: '18500.00', error: 'nope' }));
  }
  if (input.word === 'upstream') return Promise.resolve(refuse<EchoError>('upstream'));
  if (input.word === 'reload') throw new DbError('contact_change_out_of_order');
  if (input.word === 'outage') throw new DbError('unavailable');
  if (input.word === 'bug') throw new Error('secret detail did:privy:abc');
  return Promise.resolve(answerOk<EchoError>({ echoed: input.word, user: user.privyUserId }));
}

function routes(onboarding: 'required' | 'not_required' = 'not_required') {
  const handle = vi.fn(echo);
  const base = {
    name: 'test.echo',
    routePath: '/api/test/route',
    errors: ECHO_ERRORS,
    onboarding,
    dbErrors: { contact_change_out_of_order: 'reload' },
  } as const;
  const write = writeRoute({
    ...base,
    input: Echo,
    screening: 'none',
    idempotency: 'none',
    handle,
  });
  const readOnly = readRoute({ ...base, handle: () => Promise.resolve(answerOk({ read: true })) });
  return { write, readOnly, handle };
}

/** Everything wrong at once that the kit checks, so the first check must answer. */
const OVERSIZED = { word: 'x'.repeat(MAX_BODY_BYTES) };
const FOREIGN = { origin: 'https://attacker.example', contentType: 'text/plain' };

/** Deps whose database and budgets are spies, to see that later steps never ran. */
function watched(overrides: Partial<RouteDeps> = {}) {
  const setup = routeDeps(privy, database.app, overrides);
  const database_ = vi.fn(setup.deps.database);
  const budgets = setup.deps.budgets ?? { read: vi.fn(), write: vi.fn() };
  const spent = { read: vi.fn(budgets.read), write: vi.fn(budgets.write) };
  return {
    ...setup,
    deps: { ...setup.deps, database: database_, budgets: spent },
    database_,
    spent,
  };
}

const deny = () => vi.fn(() => ({ ok: false as const, retryAfterSeconds: 7 }));
const allow = () => vi.fn(() => ({ ok: true as const }));

describe('writeRoute: the refusals, in the order they are checked', () => {
  it('1. no token: 401 and nothing else, whatever else is wrong', async () => {
    const { write, handle } = routes();
    const { deps, database_, spent, logInfo } = watched();
    const response = await write(post('/api/test', OVERSIZED, FOREIGN), deps);
    expect(await read(response)).toEqual([401, { error: 'unauthorized' }, 'no-store']);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect([spent.write, database_, handle, logInfo].map((spy) => spy.mock.calls.length)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('2. a spent write budget: 429 before the origin, the body or any log line', async () => {
    const { write } = routes();
    const { deps, database_, logInfo } = watched({ budgets: { read: allow(), write: deny() } });
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', OVERSIZED, { token, ...FOREIGN }), deps);
    expect(await read(response)).toEqual([429, { error: 'rate_limited' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBe('7');
    expect(database_).not.toHaveBeenCalled();
    expect(logInfo).not.toHaveBeenCalled();
  });

  it('3. a foreign or missing origin: 403 forbidden_origin, after the budget is charged', async () => {
    const { write } = routes();
    const { deps, spent } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    for (const origin of ['https://attacker.example', 'http://localhost:3001', 'null', null]) {
      const request = post('/api/test', OVERSIZED, { token, origin, contentType: 'text/plain' });
      expect(await read(await write(request, deps))).toEqual([
        403,
        { error: 'forbidden_origin' },
        'no-store',
      ]);
    }
    expect(spent.write).toHaveBeenCalledTimes(4);
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', null])(
    '4. content type %s: 400 invalid_request',
    async (contentType) => {
      const { write, handle } = routes();
      const token = await privy.tokenFor(newPrivyUserId());
      const response = await write(
        post('/api/test', { word: 'hi' }, { token, contentType }),
        watched().deps,
      );
      expect(await read(response)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
      expect(handle).not.toHaveBeenCalled();
    },
  );

  it('5. a body over 4 KiB: 400 invalid_request, though it is valid JSON for the schema', async () => {
    const { write, handle } = routes();
    const { deps, database_ } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const over = await write(post('/api/test', OVERSIZED, { token }), deps);
    expect(await read(over)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    expect(database_).not.toHaveBeenCalled();
    const under = { word: 'x'.repeat(MAX_BODY_BYTES - 20) };
    expect((await write(post('/api/test', under, { token }), deps)).status).toBe(200);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not JSON', '{"word":'],
    ['the wrong shape', { word: 3 }],
    ['an extra field', { word: 'hi', more: true }],
  ])('5. a body that is %s: 400 invalid_request', async (_label, body) => {
    const { write, handle } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    expect(await read(await write(post('/api/test', body, { token }), watched().deps))).toEqual([
      400,
      { error: 'invalid_request' },
      'no-store',
    ]);
    expect(handle).not.toHaveBeenCalled();
  });

  it('5. a body that is not UTF-8: 400 invalid_request', async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const request = new Request('http://localhost:3000/api/test', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      body: new Uint8Array([0x7b, 0xff, 0x7d]),
    });
    expect((await write(request, watched().deps)).status).toBe(400);
  });

  it('6. no database: 503 not_configured for a valid request, with no Retry-After', async () => {
    const { write, readOnly } = routes();
    const { deps } = routeDeps(privy, null);
    const token = await privy.tokenFor(newPrivyUserId());
    const written = await write(post('/api/test', { word: 'hi' }, { token }), deps);
    expect(await read(written)).toEqual([503, { error: 'not_configured' }, 'no-store']);
    expect(written.headers.get('retry-after')).toBeNull();
    expect(await read(await readOnly(get('/api/test', token), deps))).toEqual([
      503,
      { error: 'not_configured' },
      'no-store',
    ]);
  });

  it('7. a route that needs first use: 403 onboarding_required until it is done', async () => {
    const { write, handle } = routes('required');
    const { deps } = watched();
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const before = await write(post('/api/test', { word: 'hi' }, { token }), deps);
    expect(await read(before)).toEqual([403, { error: 'onboarding_required' }, 'no-store']);
    expect(handle).not.toHaveBeenCalled();
    await onboardedUser(database.app, privyUserId, addressOf(41));
    expect((await write(post('/api/test', { word: 'hi' }, { token }), deps)).status).toBe(200);
  });
});

describe('writeRoute: answers and failures', () => {
  it('runs the handler with the stored user and the parsed input, never cached', async () => {
    const { write } = routes();
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const response = await write(post('/api/test', { word: 'hi' }, { token }), watched().deps);
    expect(await read(response)).toEqual([200, { echoed: 'hi', user: privyUserId }, 'no-store']);
    const stored = await getUser(database.app, (await upsertedId(privyUserId)) ?? '');
    expect(stored?.privyUserId).toBe(privyUserId);
  });

  it('accepts application/json with a charset', async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const contentType = 'Application/JSON; charset=utf-8';
    const request = post('/api/test', { word: 'hi' }, { token, contentType });
    expect((await write(request, watched().deps)).status).toBe(200);
  });

  it("answers a handler's refusal, or a DbError its contract names, with the contract's code", async () => {
    const { write } = routes();
    const { deps, logInfo } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const nope = await write(post('/api/test', { word: 'nope' }, { token }), deps);
    expect(await read(nope)).toEqual([409, { error: 'nope' }, 'no-store']);
    expect(logInfo).toHaveBeenCalledWith('api.refused', { route: 'test.echo', error: 'nope' });
    const reload = await write(post('/api/test', { word: 'reload' }, { token }), deps);
    expect(await read(reload)).toEqual([409, { error: 'reload' }, 'no-store']);
  });

  it('sends the figures a refusal carries beside its code, never in place of it', async () => {
    const { write } = routes();
    const { deps, logInfo } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const over = await write(post('/api/test', { word: 'over' }, { token }), deps);
    expect(await read(over)).toEqual([422, { valueInr: '18500.00', error: 'over' }, 'no-store']);
    expect(over.headers.get('retry-after')).toBeNull();
    expect(logInfo).toHaveBeenCalledWith('api.refused', { route: 'test.echo', error: 'over' });
  });

  it('asks a client to come back after a 502, as after an outage', async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const upstream = await write(
      post('/api/test', { word: 'upstream' }, { token }),
      watched().deps,
    );
    expect(await read(upstream)).toEqual([502, { error: 'upstream' }, 'no-store']);
    expect(upstream.headers.get('retry-after')).toBe('30');
  });

  it('answers a database outage with 503 unavailable and Retry-After', async () => {
    const { write } = routes();
    const { deps, log, report } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', { word: 'outage' }, { token }), deps);
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(log).toHaveBeenCalledWith('api.db_failed', {
      route: 'test.echo',
      dbError: 'unavailable',
      sqlState: null,
    });
    expect(report).not.toHaveBeenCalled();
  });

  it('answers a bug with 500 internal_error, reports it, and never shows its message', async () => {
    const { write } = routes();
    const { deps, log, report } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', { word: 'bug' }, { token }), deps);
    expect([response.status, await response.text()]).toEqual([500, '{"error":"internal_error"}']);
    expect(log).toHaveBeenCalledWith('api.failed', { route: 'test.echo', failure: 'Error' });
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      routeType: 'route',
      routePath: '/api/test/route',
    });
  });

  it('answers 503 unavailable when the database is unreachable while finding the user', async () => {
    const { write, handle } = routes();
    const dead = database.connectApp();
    await dead.end();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(
      post('/api/test', { word: 'hi' }, { token }),
      routeDeps(privy, dead).deps,
    );
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
    expect(handle).not.toHaveBeenCalled();
  });
});

describe('readRoute', () => {
  it('answers 401 without a token, before the budget', async () => {
    const { readOnly } = routes();
    const { deps, spent } = watched();
    expect(await read(await readOnly(get('/api/test'), deps))).toEqual([
      401,
      { error: 'unauthorized' },
      'no-store',
    ]);
    expect(spent.read).not.toHaveBeenCalled();
  });

  it('needs no Origin or content type, and spends the read budget, not the write one', async () => {
    const { readOnly, write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const writesSpent = watched({ budgets: { read: allow(), write: deny() } }).deps;
    expect(await read(await readOnly(get('/api/test', token), writesSpent))).toEqual([
      200,
      { read: true },
      'no-store',
    ]);
    expect((await write(post('/api/test', { word: 'hi' }, { token }), writesSpent)).status).toBe(
      429,
    );
    const readsSpent = watched({ budgets: { read: deny(), write: allow() } }).deps;
    expect((await readOnly(get('/api/test', token), readsSpent)).status).toBe(429);
  });
});

async function upsertedId(privyUserId: string): Promise<string | undefined> {
  const rows = await database.app<{ id: string }[]>`
    select id from voxsol.users where privy_user_id = ${privyUserId}
  `;
  return rows[0]?.id;
}
