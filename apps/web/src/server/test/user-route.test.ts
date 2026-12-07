import { DbError, getUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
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
const ECHO_ERRORS = { nope: 409, reload: 409 } as const;
type EchoError = keyof typeof ECHO_ERRORS;

/** A stand-in handler: echoes the word, or refuses or throws on cue. */
function echo({ user, input }: UserCall<Echo>) {
  if (input.word === 'nope') return Promise.resolve(refuse<EchoError>('nope'));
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
  const write = writeRoute({ ...base, input: Echo, handle });
  const readOnly = readRoute({ ...base, handle: () => Promise.resolve(answerOk({ read: true })) });
  return { write, readOnly, handle, base };
}

/** Everything wrong at once that the kit checks, so the first check must answer. */
const OVERSIZED = { word: 'x'.repeat(MAX_BODY_BYTES) };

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

describe('writeRoute: the refusals, in the order they are checked', () => {
  it('1. no token: 401 and nothing else, whatever else is wrong', async () => {
    const { write, handle } = routes();
    const { deps, database_, spent } = watched();
    const request = post('/api/test', OVERSIZED, {
      origin: 'https://attacker.example',
      contentType: 'text/plain',
    });
    const response = await write(request, deps);
    expect(await read(response)).toEqual([401, { error: 'unauthorized' }, 'no-store']);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect(spent.write).not.toHaveBeenCalled();
    expect(database_).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
  });

  it('2. a foreign origin: 403 forbidden_origin, before the content type, budget or body', async () => {
    const { write } = routes();
    const { deps, spent } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    for (const origin of ['https://attacker.example', 'http://localhost:3001', 'null']) {
      const request = post('/api/test', OVERSIZED, { token, origin, contentType: 'text/plain' });
      expect(await read(await write(request, deps))).toEqual([
        403,
        { error: 'forbidden_origin' },
        'no-store',
      ]);
    }
    expect(spent.write).not.toHaveBeenCalled();
  });

  it('2. no Origin header at all: 403 forbidden_origin', async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(
      post('/api/test', { word: 'hi' }, { token, origin: null }),
      watched().deps,
    );
    expect(await read(response)).toEqual([403, { error: 'forbidden_origin' }, 'no-store']);
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', null])(
    '3. content type %s: 400 invalid_request, before the budget',
    async (contentType) => {
      const { write } = routes();
      const { deps, spent } = watched();
      const token = await privy.tokenFor(newPrivyUserId());
      const response = await write(post('/api/test', OVERSIZED, { token, contentType }), deps);
      expect(await read(response)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
      expect(spent.write).not.toHaveBeenCalled();
    },
  );

  it('4. a spent write budget: 429 with Retry-After, before the body is read', async () => {
    const { write } = routes();
    const deny = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 7 }));
    const allow = vi.fn(() => ({ ok: true as const }));
    const { deps, database_ } = watched({ budgets: { read: allow, write: deny } });
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', OVERSIZED, { token }), deps);
    expect(await read(response)).toEqual([429, { error: 'rate_limited' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBe('7');
    expect(allow).not.toHaveBeenCalled();
    expect(database_).not.toHaveBeenCalled();
  });

  it('5. a body over 4 KiB: 400 invalid_request, though it is valid JSON for the schema', async () => {
    const { write, handle } = routes();
    const { deps, database_ } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const over = await write(post('/api/test', OVERSIZED, { token }), deps);
    expect(await read(over)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    expect(database_).not.toHaveBeenCalled();
    const under = { word: 'x'.repeat(MAX_BODY_BYTES - 20) };
    const accepted = await write(post('/api/test', under, { token }), deps);
    expect(accepted.status).toBe(200);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not JSON', '{"word":'],
    ['not UTF-8', new Uint8Array([0x7b, 0xff, 0x7d])],
    ['the wrong shape', { word: 3 }],
    ['an extra field', { word: 'hi', more: true }],
  ])('5. a body that is %s: 400 invalid_request', async (_label, body) => {
    const { write, handle } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const request =
      body instanceof Uint8Array
        ? new Request('http://localhost:3000/api/test', {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              origin: 'http://localhost:3000',
              'content-type': 'application/json',
            },
            body,
          })
        : post('/api/test', body, { token });
    expect(await read(await write(request, watched().deps))).toEqual([
      400,
      { error: 'invalid_request' },
      'no-store',
    ]);
    expect(handle).not.toHaveBeenCalled();
  });

  it('6. no database: 503 not_configured for a valid request', async () => {
    const { write, readOnly } = routes();
    const { deps } = routeDeps(privy, null);
    const token = await privy.tokenFor(newPrivyUserId());
    expect(await read(await write(post('/api/test', { word: 'hi' }, { token }), deps))).toEqual([
      503,
      { error: 'not_configured' },
      'no-store',
    ]);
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
    const after = await write(post('/api/test', { word: 'hi' }, { token }), deps);
    expect(after.status).toBe(200);
  });
});

describe('writeRoute: answers', () => {
  it('runs the handler with the stored user and the parsed input, never cached', async () => {
    const { write } = routes();
    const { deps } = watched();
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const response = await write(post('/api/test', { word: 'hi' }, { token }), deps);
    expect(await read(response)).toEqual([200, { echoed: 'hi', user: privyUserId }, 'no-store']);
  });

  it('accepts application/json with a charset', async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const contentType = 'Application/JSON; charset=utf-8';
    const response = await write(
      post('/api/test', { word: 'hi' }, { token, contentType }),
      watched().deps,
    );
    expect(response.status).toBe(200);
  });

  it("answers a handler's refusal with its contract code and logs it", async () => {
    const { write } = routes();
    const { deps, logInfo } = watched();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', { word: 'nope' }, { token }), deps);
    expect(await read(response)).toEqual([409, { error: 'nope' }, 'no-store']);
    expect(logInfo).toHaveBeenCalledWith('api.refused', { route: 'test.echo', error: 'nope' });
  });

  it("answers a DbError the contract names with the contract's code", async () => {
    const { write } = routes();
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', { word: 'reload' }, { token }), watched().deps);
    expect(await read(response)).toEqual([409, { error: 'reload' }, 'no-store']);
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
    const text = await response.text();
    expect([response.status, text]).toEqual([500, '{"error":"internal_error"}']);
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
    const { deps } = routeDeps(privy, dead);
    const token = await privy.tokenFor(newPrivyUserId());
    const response = await write(post('/api/test', { word: 'hi' }, { token }), deps);
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
    expect(handle).not.toHaveBeenCalled();
  });

  it('creates the user row from the token alone, and hands the handler that row', async () => {
    const privyUserId = newPrivyUserId();
    const token = await privy.tokenFor(privyUserId);
    const seen: string[] = [];
    const route = writeRoute({
      ...routes().base,
      input: Echo,
      handle: ({ user }) => {
        seen.push(user.id);
        return Promise.resolve(answerOk<EchoError>({}));
      },
    });
    await route(post('/api/test', { word: 'hi' }, { token }), watched().deps);
    expect(seen).toHaveLength(1);
    expect((await getUser(database.app, seen[0] ?? ''))?.privyUserId).toBe(privyUserId);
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
    const deny = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 3 }));
    const allow = vi.fn(() => ({ ok: true as const }));
    const token = await privy.tokenFor(newPrivyUserId());
    const writesSpent = watched({ budgets: { read: allow, write: deny } }).deps;
    expect(await read(await readOnly(get('/api/test', token), writesSpent))).toEqual([
      200,
      { read: true },
      'no-store',
    ]);
    const write_ = await write(post('/api/test', { word: 'hi' }, { token }), writesSpent);
    expect(write_.status).toBe(429);
    const readsSpent = watched({ budgets: { read: deny, write: allow } }).deps;
    expect((await readOnly(get('/api/test', token), readsSpent)).status).toBe(429);
  });
});
