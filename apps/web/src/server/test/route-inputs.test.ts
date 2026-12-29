import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { answerOk } from '../route-answers';
import { readRoute, writeRoute, type UserCall } from '../user-route';
import {
  get,
  newPrivyUserId,
  post,
  read,
  routeDeps,
  SITE,
  testPrivy,
  type TestPrivy,
} from './support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from './support/test-database';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const BASE = {
  name: 'test.inputs',
  routePath: '/api/test/[id]/route',
  errors: {},
  onboarding: 'not_required',
} as const;
const Id = z.strictObject({ id: z.string().regex(/^[a-z]{3}$/) });
const Page = z.strictObject({ limit: z.coerce.number().int().min(1).max(50) });

const deps = () => routeDeps(privy, database.app).deps;
const token = () => privy.tokenFor(newPrivyUserId());
const params = (value: unknown) => ({ params: Promise.resolve(value) });

describe('read input', () => {
  const page = readRoute({
    ...BASE,
    query: Page,
    params: Id,
    handle: ({ input, params: path }) => Promise.resolve(answerOk({ ...input, ...path })),
  });

  it('parses the query and the path with their schemas', async () => {
    const response = await page(
      get('/api/test/abc?limit=20', await token()),
      deps(),
      params({ id: 'abc' }),
    );
    expect(await read(response)).toEqual([200, { limit: 20, id: 'abc' }, 'no-store']);
  });

  it.each([
    ['a query outside the schema', '/api/test/abc?limit=99', { id: 'abc' }],
    ['a name given twice', '/api/test/abc?limit=2&limit=3', { id: 'abc' }],
    ['an unknown name', '/api/test/abc?limit=2&debug=1', { id: 'abc' }],
    ['a path outside the schema', '/api/test/ABC?limit=2', { id: 'ABC' }],
  ])('refuses %s: 400 invalid_request', async (_label, path, value) => {
    const response = await page(get(path, await token()), deps(), params(value));
    expect(await read(response)).toEqual([400, { error: 'invalid_request' }, 'no-store']);
  });
});

describe('a write with no body', () => {
  const handle = vi.fn(({ params: path }: UserCall<undefined, { id: string }, never>) =>
    Promise.resolve(answerOk<never>({ cancelled: path.id })),
  );
  const cancel = writeRoute({
    ...BASE,
    input: 'none',
    params: Id,
    screening: 'none',
    idempotency: 'none',
    handle,
  });

  it('needs no content type, and still needs the site origin', async () => {
    const t = await token();
    const ok = await cancel(
      post('/api/test/abc', undefined, { token: t, contentType: null }),
      deps(),
      params({ id: 'abc' }),
    );
    expect(await read(ok)).toEqual([200, { cancelled: 'abc' }, 'no-store']);
    const foreign = post('/api/test/abc', undefined, {
      token: t,
      origin: 'https://attacker.example',
    });
    expect((await cancel(foreign, deps(), params({ id: 'abc' }))).status).toBe(403);
  });

  it('refuses a body it does not take: 400 invalid_request', async () => {
    const request = post('/api/test/abc', { anything: 1 }, { token: await token() });
    expect(await read(await cancel(request, deps(), params({ id: 'abc' })))).toEqual([
      400,
      { error: 'invalid_request' },
      'no-store',
    ]);
  });
});

describe('a body stream that fails, and a browser that leaves', () => {
  const Word = z.strictObject({ word: z.string() });

  it('answers a body stream that breaks midway with 400, not the framework 500', async () => {
    const write = writeRoute({
      ...BASE,
      input: Word,
      screening: 'none',
      idempotency: 'none',
      handle: () => Promise.resolve(answerOk({})),
    });
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"wo'));
        controller.error(new Error('connection reset'));
      },
    });
    const request = new Request(`${SITE}/api/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await token()}`,
        origin: SITE,
        'content-type': 'application/json',
      },
      body: broken,
      duplex: 'half',
    } as RequestInit);
    expect(await read(await write(request, deps()))).toEqual([
      400,
      { error: 'invalid_request' },
      'no-store',
    ]);
  });

  /** A handler whose upstream call waits until the call's signal aborts. */
  function waiting(timeoutMs: number) {
    return writeRoute({
      ...BASE,
      input: Word,
      screening: 'none',
      idempotency: 'none',
      timeoutMs,
      handle: ({ signal }) =>
        new Promise((_resolve, reject) => {
          const leave = () => {
            reject(signal.reason as Error);
          };
          if (signal.aborted) leave();
          else signal.addEventListener('abort', leave);
        }),
    });
  }

  it('answers 503 unavailable when an upstream call outlives the route, and logs it', async () => {
    const setup = routeDeps(privy, database.app);
    const response = await waiting(20)(
      post('/api/test', { word: 'a' }, { token: await token() }),
      setup.deps,
    );
    expect(await read(response)).toEqual([503, { error: 'unavailable' }, 'no-store']);
    expect(setup.log).toHaveBeenCalledWith('api.timed_out', { route: 'test.inputs' });
  });

  it('answers 499 with no body when the browser leaves first', async () => {
    const browser = new AbortController();
    const request = post(
      '/api/test',
      { word: 'a' },
      { token: await token(), signal: browser.signal },
    );
    const answer = waiting(60_000)(request, deps());
    setTimeout(() => {
      browser.abort();
    }, 20);
    const response = await answer;
    expect([response.status, await response.text()]).toEqual([499, '']);
  });

  it('never starts the handler for a browser that left while the kit was still checking', async () => {
    const browser = new AbortController();
    // The browser leaves at the kit's first database call, which comes before the handler.
    const leavingAtFirstQuery = new Proxy(database.app, {
      apply: (target, self, args: unknown[]) => {
        browser.abort();
        return Reflect.apply(target as unknown as (...values: unknown[]) => unknown, self, args);
      },
      get: (target, key, receiver) => {
        if (key === 'begin') browser.abort();
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    let started = false;
    const route = writeRoute({
      ...BASE,
      input: Word,
      screening: 'none',
      idempotency: 'none',
      handle: () => {
        started = true;
        return Promise.resolve(answerOk({}));
      },
    });
    const response = await route(
      post('/api/test', { word: 'a' }, { token: await token(), signal: browser.signal }),
      routeDeps(privy, leavingAtFirstQuery).deps,
    );
    expect([response.status, await response.text()]).toEqual([499, '']);
    expect(started).toBe(false);
  });
});
