import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleMeRequest } from '@/features/auth/server/me-handler';
import type { ServerLog } from '@/observability/server-log';
import type { ReportError } from '@/server/route-failure';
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

vi.mock('../onboarding-state', () => ({
  onboardingStateOf: () => {
    throw new TypeError('a bug with did:privy:secret in its message');
  },
}));

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

describe('GET /api/me when something other than the database fails', () => {
  it('answers the session check as before, logs the class name, and reports it', async () => {
    const log = vi.fn<ServerLog>();
    const report = vi.fn<ReportError>(() => Promise.resolve());
    const privyUserId = newPrivyUserId();
    const response = await handleMeRequest(get('/api/me', await privy.tokenFor(privyUserId)), {
      env: ENV,
      verifierFor: privy.verifierFor,
      log,
      report,
      budget: () => ({ ok: true }),
      database: () => ({ ok: true, db: database.app }),
    });
    expect(await read(response)).toEqual([200, { userId: privyUserId }, 'no-store']);
    expect(log).toHaveBeenCalledExactlyOnceWith('me.failed', { failure: 'TypeError' });
    expect(report).toHaveBeenCalledWith(expect.any(TypeError), {
      routeType: 'route',
      routePath: '/api/me/route',
    });
  });
});
