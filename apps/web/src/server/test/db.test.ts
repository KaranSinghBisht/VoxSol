import { DbError, type Db } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { createDbAccess, getDb, type CreateDb } from '../db';

/** A well-formed connection string with a made-up password, for the shape checks only. */
const URL_WITH_PASSWORD =
  'postgresql://voxsol_app.abcdefghij:s3cret-pa55word@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';

/** A pool stand-in: these tests never query. */
const FAKE_POOL = { fake: true } as unknown as Db;

describe('getDb, with the real @voxsol/db', () => {
  it('says the URL is missing when DATABASE_URL is unset or empty', () => {
    expect(getDb({})).toEqual({ ok: false, reason: 'url_missing' });
    expect(getDb({ DATABASE_URL: '' })).toEqual({ ok: false, reason: 'url_missing' });
  });

  it('says the URL is malformed, without echoing it', () => {
    for (const url of [
      'not a url',
      'https://example.com/db',
      `${URL_WITH_PASSWORD}?sslmode=disable`,
    ]) {
      const access = getDb({ DATABASE_URL: url });
      expect(access).toEqual({ ok: false, reason: 'url_malformed' });
      expect(JSON.stringify(access)).not.toContain('s3cret');
    }
  });

  it('makes a pool that verifies the server against the committed certificate, without connecting', async () => {
    const access = getDb({ DATABASE_URL: URL_WITH_PASSWORD });
    expect(access.ok).toBe(true);
    if (!access.ok) return;
    expect(access.db.options.ssl).toMatchObject({ rejectUnauthorized: true });
    await access.db.end();
  });
});

describe('createDbAccess', () => {
  it('creates the pool once per server instance, on the first usable URL', () => {
    const create = vi.fn<CreateDb>(() => FAKE_POOL);
    const access = createDbAccess(create);
    expect(access({})).toEqual({ ok: false, reason: 'url_missing' });
    expect(create).not.toHaveBeenCalled();
    expect(access({ DATABASE_URL: URL_WITH_PASSWORD })).toEqual({ ok: true, db: FAKE_POOL });
    expect(access({ DATABASE_URL: URL_WITH_PASSWORD })).toEqual({ ok: true, db: FAKE_POOL });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(URL_WITH_PASSWORD);
  });

  it('tries again after a refusal, since nothing was created', () => {
    const create = vi
      .fn<CreateDb>()
      .mockImplementationOnce(() => {
        throw new DbError('tls_ca_missing');
      })
      .mockImplementation(() => FAKE_POOL);
    const access = createDbAccess(create);
    expect(access({ DATABASE_URL: URL_WITH_PASSWORD })).toEqual({
      ok: false,
      reason: 'certificate_missing',
    });
    expect(access({ DATABASE_URL: URL_WITH_PASSWORD })).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('rethrows anything but the two setup refusals: that is a bug, not missing setup', () => {
    const access = createDbAccess(() => {
      throw new DbError('database_error');
    });
    expect(() => access({ DATABASE_URL: URL_WITH_PASSWORD })).toThrow(DbError);
  });
});
