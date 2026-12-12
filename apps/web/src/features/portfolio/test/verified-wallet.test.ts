import { DbError, type Db } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import type { DbAccess } from '@/server/db';
import { verifiedWallet } from '../server/verified-wallet';

const USER_ID = 'did:privy:cmx5user00000000000000000';
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

function row(wallet: string | null) {
  const now = new Date('2026-12-03T10:00:00.000Z');
  return {
    id: 'a11ce000-0000-4000-8000-000000000001',
    privy_user_id: USER_ID,
    wallet_address: wallet,
    wallet_verified_at: wallet === null ? null : now,
    language: 'en',
    currency: 'INR',
    adult_confirmed_at: now,
    terms_version: '2026-12-02',
    terms_accepted_at: now,
    privacy_version: '2026-12-02',
    privacy_accepted_at: now,
    created_at: now,
    last_seen_at: now,
    deletion_requested_at: null,
  };
}

/** A stand-in for the users query: it returns one row and records the bound values. */
function query(answered: unknown) {
  const bound: unknown[] = [];
  const db = ((...values: unknown[]) => {
    bound.push(...values.slice(1));
    if (answered instanceof Error) return Promise.reject(answered);
    return Promise.resolve([answered]);
  }) as unknown as Db;
  const database = (): DbAccess => ({ ok: true, db });
  return { bound, database };
}

describe('verifiedWallet', () => {
  it('returns the wallet on the user record for the signed-in Privy id', async () => {
    const { bound, database } = query(row(WALLET));
    const found = await verifiedWallet(USER_ID, {}, vi.fn<ServerLog>(), database);
    expect(found).toEqual({ ok: true, address: WALLET });
    expect(bound).toContain(USER_ID);
  });

  it('refuses a user who has no verified wallet', async () => {
    const { database } = query(row(null));
    const found = await verifiedWallet(USER_ID, {}, vi.fn<ServerLog>(), database);
    expect(found).toEqual({ ok: false, reason: 'none' });
  });

  it('reports the database as not configured, without reading a user', async () => {
    const log = vi.fn<ServerLog>();
    const database = vi.fn((): DbAccess => ({ ok: false, reason: 'url_missing' }));
    const found = await verifiedWallet(USER_ID, {}, log, database);
    expect(found).toEqual({ ok: false, reason: 'not_configured' });
    expect(log).toHaveBeenCalledWith('portfolio.user_unavailable', { reason: 'url_missing' });
    expect(JSON.stringify(log.mock.calls)).not.toContain(USER_ID);
  });

  it('logs a database error by its code and answers unavailable', async () => {
    const log = vi.fn<ServerLog>();
    const { database } = query(new DbError('database_error'));
    const found = await verifiedWallet(USER_ID, {}, log, database);
    expect(found).toEqual({ ok: false, reason: 'unavailable' });
    expect(log).toHaveBeenCalledWith('portfolio.user_unavailable', {
      dbError: 'database_error',
      sqlState: null,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('database_error message');
  });
});
