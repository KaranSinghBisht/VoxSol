import { DbError, type Db, type Queryable } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import {
  expireAllOverdueProposals,
  housekeepingJob,
  type HousekeepingDeps,
} from '../server/housekeeping-job';

const POOL = { fake: true } as unknown as Db;

function setup(overrides: Partial<HousekeepingDeps> = {}) {
  const expire = vi.fn<HousekeepingDeps['expire']>(() => Promise.resolve(2));
  const prune = vi.fn<HousekeepingDeps['prune']>(() => Promise.resolve(40));
  const deps: HousekeepingDeps = {
    access: () => ({ ok: true, db: POOL }),
    expire,
    prune,
    ...overrides,
  };
  return { job: housekeepingJob(deps), expire, prune };
}

describe('the housekeeping job', () => {
  it('expires overdue proposals and prunes old logs, reporting both counts', async () => {
    const { job, expire, prune } = setup();
    expect(await job.run({})).toEqual({
      kind: 'done',
      summary: { expiredProposals: 2, prunedLogs: 40 },
      log: { expiredProposals: 2, prunedLogs: 40, expireFailure: null, pruneFailure: null },
    });
    expect(expire).toHaveBeenCalledWith(POOL);
    expect(prune).toHaveBeenCalledWith(POOL);
  });

  it('says what is missing when the database is not set up, and touches nothing', async () => {
    const { job, expire, prune } = setup({
      access: () => ({ ok: false, reason: 'certificate_missing' }),
    });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'certificate_missing' });
    expect(expire).not.toHaveBeenCalled();
    expect(prune).not.toHaveBeenCalled();
  });

  it('still prunes when the expiry fails, and raises an alert naming the failed step', async () => {
    const { job, prune } = setup({
      expire: () => Promise.reject(new DbError('permission_denied', '42501')),
    });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['expire_failed', 'db_permission_denied'],
      status: 500,
      summary: { expiredProposals: null, prunedLogs: 40 },
    });
    expect(prune).toHaveBeenCalled();
  });

  it('answers 503 when every failure is a database outage', async () => {
    const out = () => Promise.reject(new DbError('unavailable'));
    const { job } = setup({ expire: out, prune: out });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      status: 503,
      reasons: ['expire_failed', 'db_unavailable', 'prune_failed', 'db_unavailable'],
    });
  });

  it('is safe to run twice: the second run finds nothing to do', async () => {
    const expire = vi
      .fn<HousekeepingDeps['expire']>()
      .mockResolvedValueOnce(3)
      .mockResolvedValue(0);
    const prune = vi.fn<HousekeepingDeps['prune']>().mockResolvedValueOnce(9).mockResolvedValue(0);
    const { job } = setup({ expire, prune });
    await job.run({});
    expect(await job.run({})).toMatchObject({
      kind: 'done',
      summary: { expiredProposals: 0, prunedLogs: 0 },
    });
  });
});

describe('expireAllOverdueProposals', () => {
  function answering(rows: unknown[]): Queryable {
    return vi.fn(() => Promise.resolve(rows)) as unknown as Queryable;
  }

  it("calls migration 0009's function and reads its count", async () => {
    const db = vi.fn((strings: TemplateStringsArray) => {
      expect(strings.join('?')).toContain('voxsol.expire_all_overdue_proposals()');
      return Promise.resolve([{ expired: '7' }]);
    });
    expect(await expireAllOverdueProposals(db as unknown as Queryable)).toBe(7);
    expect(db).toHaveBeenCalledTimes(1);
  });

  it('throws on an answer that is not a count', async () => {
    await expect(expireAllOverdueProposals(answering([{ expired: '-1' }]))).rejects.toThrow();
    await expect(expireAllOverdueProposals(answering([]))).rejects.toThrow();
  });
});
