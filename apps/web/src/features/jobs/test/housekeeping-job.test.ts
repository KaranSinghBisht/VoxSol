import {
  DbError,
  expireAllAgentRequests,
  expireAllOverdueProposals,
  listSubmittedProposals,
  listSubmittedSends,
  pruneAgentRequests,
  pruneAppLogs,
  pruneIdempotencyKeys,
  pruneOAuth,
  type Db,
} from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { housekeepingJob, type HousekeepingDeps } from '../server/housekeeping-job';

const POOL = { fake: true } as unknown as Db;

function setup(overrides: Partial<HousekeepingDeps> = {}) {
  const expire = vi.fn<HousekeepingDeps['expire']>(() => Promise.resolve(2));
  const prune = vi.fn<HousekeepingDeps['prune']>(() => Promise.resolve(40));
  const pruneKeys = vi.fn<HousekeepingDeps['pruneKeys']>(() => Promise.resolve(7));
  const pruneOAuthRows = vi.fn<HousekeepingDeps['pruneOAuth']>(() => Promise.resolve(5));
  const settle = vi.fn<HousekeepingDeps['settle']>(() => Promise.resolve(1));
  const settleSwaps = vi.fn<HousekeepingDeps['settleSwaps']>(() => Promise.resolve(1));
  const expireAgentRequests = vi.fn<HousekeepingDeps['expireAgentRequests']>(() =>
    Promise.resolve(4),
  );
  const pruneAgentRequests = vi.fn<HousekeepingDeps['pruneAgentRequests']>(() =>
    Promise.resolve(6),
  );
  const deps: HousekeepingDeps = {
    access: () => ({ ok: true, db: POOL }),
    expire,
    prune,
    pruneKeys,
    pruneOAuth: pruneOAuthRows,
    settle,
    settleSwaps,
    expireAgentRequests,
    pruneAgentRequests,
    ...overrides,
  };
  return {
    job: housekeepingJob(deps),
    expire,
    prune,
    pruneKeys,
    pruneOAuthRows,
    settle,
    settleSwaps,
    expireAgentRequests,
    pruneAgentRequests,
  };
}

describe('the housekeeping job', () => {
  it('expires overdue proposals, prunes old logs, keys and OAuth rows, settles sends, reporting each count', async () => {
    const { job, expire, prune, pruneKeys, pruneOAuthRows, settle, settleSwaps } = setup();
    const env = { HELIUS_API_KEY: 'x' };
    expect(await job.run(env)).toEqual({
      kind: 'done',
      summary: {
        expiredProposals: 2,
        prunedLogs: 40,
        prunedIdempotencyKeys: 7,
        prunedOAuthRows: 5,
        settledSends: 1,
        settledSwaps: 1,
        expiredAgentRequests: 4,
        prunedAgentRequests: 6,
      },
      log: {
        expiredProposals: 2,
        prunedLogs: 40,
        prunedIdempotencyKeys: 7,
        prunedOAuthRows: 5,
        settledSends: 1,
        settledSwaps: 1,
        expiredAgentRequests: 4,
        prunedAgentRequests: 6,
        expireFailure: null,
        pruneFailure: null,
        pruneKeysFailure: null,
        pruneOAuthFailure: null,
        settleFailure: null,
        settleSwapsFailure: null,
        expireAgentRequestsFailure: null,
        pruneAgentRequestsFailure: null,
      },
    });
    for (const work of [expire, prune, pruneKeys, pruneOAuthRows]) {
      expect(work).toHaveBeenCalledWith(POOL);
    }
    expect(settle).toHaveBeenCalledWith(POOL, env);
    expect(settleSwaps).toHaveBeenCalledWith(POOL, env);
  });

  it('still runs the other steps when settling fails, and names it in the alert', async () => {
    const { job, expire } = setup({ settle: () => Promise.reject(new DbError('unavailable')) });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['settle_failed', 'db_unavailable'],
      status: 503,
      summary: { expiredProposals: 2, settledSends: null },
    });
    expect(expire).toHaveBeenCalled();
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
    const {
      job,
      expire,
      prune,
      pruneKeys,
      pruneOAuthRows,
      settle,
      expireAgentRequests,
      pruneAgentRequests,
    } = setup({
      access: () => ({ ok: false, reason: 'certificate_missing' }),
    });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'certificate_missing' });
    for (const work of [
      expire,
      prune,
      pruneKeys,
      pruneOAuthRows,
      settle,
      expireAgentRequests,
      pruneAgentRequests,
    ]) {
      expect(work).not.toHaveBeenCalled();
    }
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
    const { job } = setup({
      expire: out,
      prune: out,
      pruneKeys: out,
      pruneOAuth: out,
      settle: out,
      settleSwaps: out,
      expireAgentRequests: out,
      pruneAgentRequests: out,
    });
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
        'prune_oauth_failed',
        'db_unavailable',
        'settle_failed',
        'db_unavailable',
        'settle_swaps_failed',
        'db_unavailable',
        'expire_agent_requests_failed',
        'db_unavailable',
        'prune_agent_requests_failed',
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
    const pruneOAuthRows = vi
      .fn<HousekeepingDeps['pruneOAuth']>()
      .mockResolvedValueOnce(6)
      .mockResolvedValue(0);
    const settle = vi
      .fn<HousekeepingDeps['settle']>()
      .mockResolvedValueOnce(2)
      .mockResolvedValue(0);
    const settleSwaps = vi
      .fn<HousekeepingDeps['settleSwaps']>()
      .mockResolvedValueOnce(1)
      .mockResolvedValue(0);
    const expireAgentRequests = vi
      .fn<HousekeepingDeps['expireAgentRequests']>()
      .mockResolvedValueOnce(2)
      .mockResolvedValue(0);
    const pruneAgentRequestRows = vi
      .fn<HousekeepingDeps['pruneAgentRequests']>()
      .mockResolvedValueOnce(3)
      .mockResolvedValue(0);
    const { job } = setup({
      expire,
      prune,
      pruneKeys,
      pruneOAuth: pruneOAuthRows,
      settle,
      settleSwaps,
      expireAgentRequests,
      pruneAgentRequests: pruneAgentRequestRows,
    });
    await job.run({});
    expect(await job.run({})).toMatchObject({
      kind: 'done',
      summary: {
        expiredProposals: 0,
        prunedLogs: 0,
        prunedIdempotencyKeys: 0,
        prunedOAuthRows: 0,
        settledSends: 0,
        settledSwaps: 0,
        expiredAgentRequests: 0,
        prunedAgentRequests: 0,
      },
    });
  });
});

describe('the housekeeping job with the real @voxsol/db functions', () => {
  it('answers 503 when the connection times out: the package turns it into an outage', async () => {
    const timeout = Object.assign(new Error('write CONNECT_TIMEOUT host:6543'), {
      code: 'CONNECT_TIMEOUT',
    });
    // A pool that can't connect: every query and every transaction it starts fails alike.
    const db = Object.assign(
      vi.fn(() => Promise.reject(timeout)),
      { begin: () => Promise.reject(timeout) },
    ) as unknown as Db;
    const job = housekeepingJob({
      access: () => ({ ok: true, db }),
      expire: (pool) => expireAllOverdueProposals(pool),
      prune: (pool) => pruneAppLogs(pool),
      pruneKeys: (pool) => pruneIdempotencyKeys(pool),
      pruneOAuth: (pool) => pruneOAuth(pool),
      settle: (pool) => listSubmittedSends(pool, 25).then((sends) => sends.length),
      settleSwaps: (pool) => listSubmittedProposals(pool, 'swap', 25).then((swaps) => swaps.length),
      expireAgentRequests: (pool) => expireAllAgentRequests(pool),
      pruneAgentRequests: (pool) => pruneAgentRequests(pool),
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
        'prune_oauth_failed',
        'db_unavailable',
        'settle_failed',
        'db_unavailable',
        'settle_swaps_failed',
        'db_unavailable',
        'expire_agent_requests_failed',
        'db_unavailable',
        'prune_agent_requests_failed',
        'db_unavailable',
      ],
    });
    expect(JSON.stringify(outcome)).not.toContain('6543');
  });
});
