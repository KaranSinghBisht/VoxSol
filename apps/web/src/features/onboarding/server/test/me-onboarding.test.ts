import { acceptTerms, type Db } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleMeRequest, type MeRequestDeps } from '@/features/auth/server/me-handler';
import type { ServerLog } from '@/observability/server-log';
import {
  ENV,
  get,
  newPrivyUserId,
  read,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf, onboardedUser } from '@/server/test/support/test-wallet';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

function deps(db: Db | null, overrides: Partial<MeRequestDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const budget = vi.fn(() => ({ ok: true as const }));
  const value: MeRequestDeps = {
    env: ENV,
    verifierFor: privy.verifierFor,
    log,
    budget,
    database: () => (db === null ? { ok: false, reason: 'url_missing' } : { ok: true, db }),
    ...overrides,
  };
  return { deps: value, log, budget };
}

async function me(privyUserId: string, setup: ReturnType<typeof deps>) {
  return handleMeRequest(get('/api/me', await privy.tokenFor(privyUserId)), setup.deps);
}

describe('GET /api/me and first use', () => {
  it('without a database, answers exactly as before: no onboarding field, no budget', async () => {
    const setup = deps(null);
    const privyUserId = newPrivyUserId();
    const response = await me(privyUserId, setup);
    expect(await read(response)).toEqual([200, { userId: privyUserId }, 'no-store']);
    expect(setup.budget).not.toHaveBeenCalled();
  });

  it('says required for a new user, and creates their row', async () => {
    const setup = deps(database.app);
    const privyUserId = newPrivyUserId();
    expect(await read(await me(privyUserId, setup))).toEqual([
      200,
      { userId: privyUserId, onboarding: 'required' },
      'no-store',
    ]);
    expect(setup.budget).toHaveBeenCalledExactlyOnceWith(privyUserId);
  });

  it('says done once first use is stored, and required again for an older Terms version', async () => {
    const setup = deps(database.app);
    const privyUserId = newPrivyUserId();
    const user = await onboardedUser(database.app, privyUserId, addressOf(51));
    expect(await read(await me(privyUserId, setup))).toEqual([
      200,
      { userId: privyUserId, onboarding: 'done' },
      'no-store',
    ]);
    await acceptTerms(database.app, user.id, '2026-11-01');
    const [, body] = await read(await me(privyUserId, setup));
    expect(body).toEqual({ userId: privyUserId, onboarding: 'required' });
  });

  it('answers 429 once the read budget is spent', async () => {
    const deny = vi.fn(() => ({ ok: false as const, retryAfterSeconds: 4 }));
    const response = await me(newPrivyUserId(), deps(database.app, { budget: deny }));
    expect(await read(response)).toEqual([429, { error: 'rate_limited' }, 'no-store']);
    expect(response.headers.get('retry-after')).toBe('4');
  });

  it('answers as before, and logs, when the database fails', async () => {
    const dead = database.connectApp();
    await dead.end();
    const setup = deps(dead);
    const privyUserId = newPrivyUserId();
    expect(await read(await me(privyUserId, setup))).toEqual([
      200,
      { userId: privyUserId },
      'no-store',
    ]);
    expect(setup.log).toHaveBeenCalledWith('me.db_failed', {
      dbError: 'unavailable',
      sqlState: null,
    });
  });

  it('still answers 401 without a token, before the database', async () => {
    const database_ = vi.fn();
    const response = await handleMeRequest(get('/api/me'), {
      ...deps(database.app).deps,
      database: database_,
    });
    expect(await read(response)).toEqual([401, { error: 'unauthorized' }, 'no-store']);
    expect(database_).not.toHaveBeenCalled();
  });
});
