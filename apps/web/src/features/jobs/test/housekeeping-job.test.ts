import {
  DbError,
  expireAllOverdueProposals,
  pruneAppLogs,
  pruneIdempotencyKeys,
  type Db,
} from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { housekeepingJob, type HousekeepingDeps } from '../server/housekeeping-job';

const POOL = { fake: true } as unknown as Db;

function setup(overrides: Partial<HousekeepingDeps> = {}) {
  const expire = vi.fn<HousekeepingDeps['expire']>(() => Promise.resolve(2));
  const prune = vi.fn<HousekeepingDeps['prune']>(() => Promise.resolve(40));
  const pruneKeys = vi.fn<HousekeepingDeps['pruneKeys']>(() => Promise.resolve(7));
  const deps: HousekeepingDeps = {
    access: () => ({ ok: true, db: POOL }),
    expire,
    prune,
    pruneKeys,
    ...overrides,
  };
  return { job: housekeepingJob(deps), expire, prune, pruneKeys };
}

describe('the housekeeping job', () => {
  it('expires overdue proposals, prunes old logs and old idempotency keys, reporting each count', async () => {
    const { job, expire, prune, pruneKeys } = setup();
    expect(await job.run({})).toEqual({
      kind: 'done',
      summary: { expiredProposals: 2, prunedLogs: 40, prunedIdempotencyKeys: 7 },
      log: {
        expiredProposals: 2,
        prunedLogs: 40,
        prunedIdempotencyKeys: 7,
        expireFailure: null,
        pruneFailure: null,
        pruneKeysFailure: null,
      },
    });
    for (const work of [expire, prune, pruneKeys]) expect(work).toHaveBeenCalledWith(POOL);
  });

  it('still runs the other steps when pruning keys fails, and names it in the alert', async () => {
    const { job, expire, prune } = setup({
      pruneKeys: () => Promise.reject(new DbError('permission_denied', '42501')),
    });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['prune_keys_failed', 'db_permission_denied'],
      status: 500,
      summary: { expiredProposals: 2, prunedLogs: 40, prunedIdempotencyKeys: null },
    });
    expect([expire, prune].map((work) => work.mock.calls.length)).toEqual([1, 1]);
  });

  it('says what is missing when the database is not set up, and touches nothing', async () => {
    const { job, expire, prune, pruneKeys } = setup({
      access: () => ({ ok: false, reason: 'certificate_missing' }),
    });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'certificate_missing' });
    for (const work of [expire, prune, pruneKeys]) expect(work).not.toHaveBeenCalled();
  });

  it('still prunes when the expiry fails, and raises an alert naming the failed step', async () => {
    const { job, prune } = setup({
      expire: () => Promise.reject(new DbError('permission_denied', '42501')),
    });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['expire_failed', 'db_permission_denied'],
      status: 500,
      summary: { expiredProposals: null, prunedLogs: 40, prunedIdempotencyKeys: 7 },
    });
    expect(prune).toHaveBeenCalled();
  });

  it('answers 503 when every failure is a database outage', async () => {
    const out = () => Promise.reject(new DbError('unavailable'));
    const { job } = setup({ expire: out, prune: out, pruneKeys: out });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      status: 503,
      reasons: [
        'expire_failed',
        'db_unavailable',
        'prune_failed',
        'db_unavailable',
        'prune_keys_failed',
        'db_unavailable',
      ],
    });
  });

  it('is safe to run twice: the second run finds nothing to do', async () => {
    const expire = vi
      .fn<HousekeepingDeps['expire']>()
      .mockResolvedValueOnce(3)
      .mockResolvedValue(0);
    const prune = vi.fn<HousekeepingDeps['prune']>().mockResolvedValueOnce(9).mockResolvedValue(0);
    const pruneKeys = vi
      .fn<HousekeepingDeps['pruneKeys']>()
      .mockResolvedValueOnce(4)
      .mockResolvedValue(0);
    const { job } = setup({ expire, prune, pruneKeys });
    await job.run({});
    expect(await job.run({})).toMatchObject({
      kind: 'done',
      summary: { expiredProposals: 0, prunedLogs: 0, prunedIdempotencyKeys: 0 },
    });
  });
});

describe('the housekeeping job with the real @voxsol/db functions', () => {
  it('answers 503 when the connection times out: the package turns it into an outage', async () => {
    const timeout = Object.assign(new Error('write CONNECT_TIMEOUT host:6543'), {
      code: 'CONNECT_TIMEOUT',
    });
    const db = vi.fn(() => Promise.reject(timeout)) as unknown as Db;
    const job = housekeepingJob({
      access: () => ({ ok: true, db }),
      expire: (pool) => expireAllOverdueProposals(pool),
      prune: (pool) => pruneAppLogs(pool),
      pruneKeys: (pool) => pruneIdempotencyKeys(pool),
    });
    const outcome = await job.run({});
    expect(outcome).toMatchObject({
      kind: 'alert',
      status: 503,
      reasons: [
        'expire_failed',
        'db_unavailable',
        'prune_failed',
        'db_unavailable',
        'prune_keys_failed',
        'db_unavailable',
      ],
    });
    expect(JSON.stringify(outcome)).not.toContain('6543');
  });
});
