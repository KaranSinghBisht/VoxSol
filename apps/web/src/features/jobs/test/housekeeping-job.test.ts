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
import type { LogValue } from '@/observability/server-log';
import { storableFields } from '@/server/app-log-sink';
import {
  ERASE_BATCH,
  ERASE_CALLS,
  eraseInBatches,
  housekeepingJob,
  type HousekeepingDeps,
} from '../server/housekeeping-job';

const POOL = { fake: true } as unknown as Db;

function setup(overrides: Partial<HousekeepingDeps> = {}) {
  const expire = vi.fn<HousekeepingDeps['expire']>(() => Promise.resolve(2));
  const prune = vi.fn<HousekeepingDeps['prune']>(() => Promise.resolve(40));
  const pruneKeys = vi.fn<HousekeepingDeps['pruneKeys']>(() => Promise.resolve(7));
  const pruneOAuthRows = vi.fn<HousekeepingDeps['pruneOAuth']>(() => Promise.resolve(5));
  const settle = vi.fn<HousekeepingDeps['settle']>(() => Promise.resolve(1));
  const settleSwaps = vi.fn<HousekeepingDeps['settleSwaps']>(() => Promise.resolve(1));
  const settleClaims = vi.fn<HousekeepingDeps['settleClaims']>(() => Promise.resolve(2));
  const expireAgentRequests = vi.fn<HousekeepingDeps['expireAgentRequests']>(() =>
    Promise.resolve(4),
  );
  const pruneAgentRequests = vi.fn<HousekeepingDeps['pruneAgentRequests']>(() =>
    Promise.resolve(6),
  );
  const eraseDue = vi.fn<HousekeepingDeps['eraseDue']>(() =>
    Promise.resolve({ erased: 3, failed: 0, overdue: 0 }),
  );
  const deps: HousekeepingDeps = {
    access: () => ({ ok: true, db: POOL }),
    expire,
    prune,
    pruneKeys,
    pruneOAuth: pruneOAuthRows,
    settle,
    settleSwaps,
    settleClaims,
    expireAgentRequests,
    pruneAgentRequests,
    eraseDue,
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
    settleClaims,
    expireAgentRequests,
    pruneAgentRequests,
    eraseDue,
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
        settledClaims: 2,
        expiredAgentRequests: 4,
        prunedAgentRequests: 6,
        erasedAccounts: 3,
        stuckAccounts: 0,
      },
      log: {
        expiredProposals: 2,
        prunedLogs: 40,
        prunedIdempotencyKeys: 7,
        prunedOAuthRows: 5,
        settledSends: 1,
        settledSwaps: 1,
        settledClaims: 2,
        expiredAgentRequests: 4,
        prunedAgentRequests: 6,
        erasedAccounts: 3,
        stuckAccounts: 0,
        expireFailure: null,
        pruneFailure: null,
        pruneKeysFailure: null,
        pruneOAuthFailure: null,
        settleFailure: null,
        settleSwapsFailure: null,
        settleClaimsFailure: null,
        expireAgentRequestsFailure: null,
        pruneAgentRequestsFailure: null,
        eraseFailure: null,
        stuckFailure: null,
      },
    });
    for (const work of [expire, prune, pruneKeys, pruneOAuthRows]) {
      expect(work).toHaveBeenCalledWith(POOL);
    }
    expect(settle).toHaveBeenCalledWith(POOL, env);
    expect(settleSwaps).toHaveBeenCalledWith(POOL, env);
  });

  it('is kept whole in the log when every step fails: each reason, and that it is an alert', async () => {
    const fail = () => Promise.reject(new DbError('permission_denied', '42501'));
    const { job } = setup({
      expire: fail,
      prune: fail,
      pruneKeys: fail,
      pruneOAuth: fail,
      settle: fail,
      settleSwaps: fail,
      settleClaims: fail,
      expireAgentRequests: fail,
      pruneAgentRequests: fail,
      eraseDue: fail,
    });
    const outcome = await job.run({});
    if (outcome.kind !== 'alert') throw new Error('Every step failed: this is an alert.');
    const line: Record<string, LogValue> = { alert: true, ...outcome.log };
    expect(Object.values(line).filter((value) => value === 'db_permission_denied')).toHaveLength(
      10,
    );
    expect(storableFields(line)).toEqual(line);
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
      eraseDue,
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
      eraseDue,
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
      eraseDue: out,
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
        'erase_failed',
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
    const eraseDue = vi
      .fn<HousekeepingDeps['eraseDue']>()
      .mockResolvedValueOnce({ erased: 5, failed: 0, overdue: 0 })
      .mockResolvedValue({ erased: 0, failed: 0, overdue: 0 });
    const { job } = setup({
      expire,
      prune,
      pruneKeys,
      pruneOAuth: pruneOAuthRows,
      settle,
      settleSwaps,
      expireAgentRequests,
      pruneAgentRequests: pruneAgentRequestRows,
      eraseDue,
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
        erasedAccounts: 0,
        stuckAccounts: 0,
      },
    });
  });
  it('still runs the other steps when erasure fails, and names it in the alert', async () => {
    const { job, expire } = setup({
      eraseDue: () => Promise.reject(new DbError('unavailable')),
    });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['erase_failed', 'db_unavailable'],
      status: 503,
      summary: { expiredProposals: 2, erasedAccounts: null },
    });
    expect(expire).toHaveBeenCalled();
  });

  it.each([
    ['an erasure failed', { erased: 2, failed: 1, overdue: 0 }, 'failed 1, overdue 0'],
    ['an ask is more than 8 days old', { erased: 0, failed: 0, overdue: 2 }, 'failed 0, overdue 2'],
  ])('raises the alarm, in counts only, when %s', async (_name, batch, failure) => {
    const { job } = setup({ eraseDue: () => Promise.resolve(batch) });
    expect(await job.run({})).toMatchObject({
      kind: 'alert',
      reasons: ['erasure_stuck', failure],
      status: 500,
      summary: { erasedAccounts: batch.erased, stuckAccounts: null },
    });
  });

  it('erases accounts even when the settles never answer', async () => {
    let release: () => void = () => undefined;
    const erased = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hang = (): Promise<number> => new Promise(() => undefined);
    let calls = 0;
    const { job } = setup({
      settle: hang,
      settleSwaps: hang,
      settleClaims: hang,
      eraseDue: () => {
        calls += 1;
        release();
        return Promise.resolve({ erased: 1, failed: 0, overdue: 0 });
      },
    });
    void job.run({});
    await erased;
    expect(calls).toBe(1);
  });
});

describe('erasing in batches', () => {
  const batch = (erased: number, failed = 0, overdue = 0) => ({ erased, failed, overdue });
  const eraser = () => vi.fn<(db: Db, most: number) => Promise<ReturnType<typeof batch>>>();

  it('asks for 10 at a time until a call erases nobody, and adds them up', async () => {
    const erase = eraser()
      .mockResolvedValueOnce(batch(10))
      .mockResolvedValueOnce(batch(9, 1))
      .mockResolvedValueOnce(batch(3, 1, 1))
      .mockResolvedValueOnce(batch(0, 1, 1));
    // The same failed account is met by every call: counted once, not per attempt.
    expect(await eraseInBatches(POOL, erase)).toEqual(batch(22, 1, 1));
    expect(erase.mock.calls.map(([, most]) => most)).toEqual([
      ERASE_BATCH,
      ERASE_BATCH,
      ERASE_BATCH,
      ERASE_BATCH,
    ]);
  });

  it('carries on after a call that ran out of time with accounts still due', async () => {
    // 0019 stops starting erasures after a second, so a short call is not the end.
    const erase = eraser()
      .mockResolvedValueOnce(batch(7))
      .mockResolvedValueOnce(batch(7))
      .mockResolvedValueOnce(batch(4))
      .mockResolvedValueOnce(batch(0));
    expect(await eraseInBatches(POOL, erase)).toEqual(batch(18));
    expect(erase).toHaveBeenCalledTimes(4);
  });

  it('stops when a call erases nobody: the failing accounts in front would only fail again', async () => {
    const erase = eraser().mockResolvedValue(batch(0, ERASE_BATCH));
    expect(await eraseInBatches(POOL, erase)).toEqual(batch(0, ERASE_BATCH));
    expect(erase).toHaveBeenCalledTimes(1);
  });

  it('stops after ERASE_CALLS calls even when every call is full', async () => {
    const erase = eraser().mockResolvedValue(batch(ERASE_BATCH));
    expect(await eraseInBatches(POOL, erase)).toEqual(batch(ERASE_BATCH * ERASE_CALLS));
    expect(erase).toHaveBeenCalledTimes(ERASE_CALLS);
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
      settleClaims: () => Promise.resolve(0),
      eraseDue: (pool) => eraseInBatches(pool),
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
        'erase_failed',
        'db_unavailable',
      ],
    });
    expect(JSON.stringify(outcome)).not.toContain('6543');
  });
});
