import { readFileSync } from 'node:fs';
import type * as VoxsolDb from '@voxsol/db';
import type { Db } from '@voxsol/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import { CLAIMS_BUDGET_MS, settleAllClaims, settleUserClaims } from '../server/settle-claims';

const listUnpaid = vi.hoisted(() => vi.fn());
const listEvery = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn());
const prove = vi.hoisted(() => vi.fn());
const createServerChain = vi.hoisted(() => vi.fn());
const readPortfolioKeys = vi.hoisted(() => vi.fn());

vi.mock('@voxsol/db', async (load) => ({
  ...(await load<typeof VoxsolDb>()),
  listUnpaidAllowanceClaims: listUnpaid,
  listEveryUnpaidAllowanceClaim: listEvery,
  releaseAllowanceClaim: release,
}));
vi.mock('../server/landed-read', () => ({ provePaidAsk: prove }));
vi.mock('@/features/chain/server/server-chain', () => ({ createServerChain }));
vi.mock('@/features/portfolio/server/env', () => ({ readPortfolioKeys }));

const DB = {} as Db;
const ROW = { userId: 'user', signature: 'sig' };
const KEYS = {
  ok: true as const,
  keys: { helius: 'k', jupiter: null },
  jupiter: 'missing' as const,
};

function status(state: 'not_found' | 'pending' | 'finalized', failed = false) {
  createServerChain.mockReturnValue({
    signatureStatus: () =>
      Promise.resolve(
        state === 'finalized'
          ? { state: 'finalized', slot: 1n, failed }
          : state === 'pending'
            ? { state: 'pending' }
            : { state: 'not_found', contextSlot: 1n },
      ),
  });
}

describe('settling unpaid claims', () => {
  beforeEach(() => {
    listUnpaid.mockReset();
    listEvery.mockReset();
    release.mockReset();
    prove.mockReset();
    createServerChain.mockReset();
    readPortfolioKeys.mockReset();
  });

  it('reads nothing when the server has no chain key', async () => {
    readPortfolioKeys.mockReturnValue({ ok: false, helius: 'missing', jupiter: 'missing' });
    expect(await settleUserClaims(DB, 'user', {})).toBe(0);
    expect(await settleAllClaims(DB, {})).toBe(0);
    expect(listUnpaid).not.toHaveBeenCalled();
    expect(listEvery).not.toHaveBeenCalled();
  });

  it('proves claims when Claude lists them, when the inbox is read, and in the daily job', () => {
    const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
    expect(read('../../mcp/server/tools/agent-live.ts')).toContain(
      'await settleUserClaims(db, userId, env)',
    );
    expect(read('../../agent-requests/server/routes.ts')).toContain(
      'await settleUserClaims(call.db, call.user.id, env, call.signal)',
    );
    expect(read('../../jobs/server/housekeeping-job.ts')).toContain(
      'deps.settleClaims(access.db, env)',
    );
  });

  it('releases a missing signature and a failed one, and marks a proven one', async () => {
    readPortfolioKeys.mockReturnValue(KEYS);
    listUnpaid.mockResolvedValue([ROW]);
    status('not_found');
    release.mockResolvedValue('released');
    expect(await settleUserClaims(DB, 'user', { HELIUS_API_KEY: 'k' })).toBe(1);
    expect(release).toHaveBeenCalledWith(DB, 'user', 'sig', 'absent');

    release.mockClear();
    status('finalized', true);
    expect(await settleUserClaims(DB, 'user', { HELIUS_API_KEY: 'k' })).toBe(1);
    expect(release).toHaveBeenCalledWith(DB, 'user', 'sig', 'failed');

    release.mockClear();
    status('finalized', false);
    prove.mockResolvedValue('marked');
    expect(await settleUserClaims(DB, 'user', { HELIUS_API_KEY: 'k' })).toBe(1);
    expect(release).not.toHaveBeenCalled();
    expect(prove).toHaveBeenCalledWith(DB, 'user', 'sig', expect.anything());
  });

  it('leaves a young absence, a pending signature, and an unproven success', async () => {
    readPortfolioKeys.mockReturnValue(KEYS);
    listEvery.mockResolvedValue([ROW]);
    status('not_found');
    release.mockResolvedValue('waiting');
    expect(await settleAllClaims(DB, { HELIUS_API_KEY: 'k' })).toBe(0);

    status('pending');
    expect(await settleAllClaims(DB, { HELIUS_API_KEY: 'k' })).toBe(0);

    status('finalized', false);
    prove.mockResolvedValue('unproven');
    expect(await settleAllClaims(DB, { HELIUS_API_KEY: 'k' })).toBe(0);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does not start another claim once the daily budget has passed', async () => {
    readPortfolioKeys.mockReturnValue(KEYS);
    listEvery.mockResolvedValue([ROW, { userId: 'other', signature: 'sig2' }]);
    let now = 0;
    let reads = 0;
    createServerChain.mockReturnValue({
      signatureStatus: () => {
        reads += 1;
        now = CLAIMS_BUDGET_MS + 1;
        return Promise.resolve({ state: 'pending' });
      },
    });
    const count = await settleAllClaims(DB, { HELIUS_API_KEY: 'k' }, () => now);
    expect(reads).toBe(1);
    expect(count).toBe(0);
  });

  it('starts a claim 39 seconds into the job, and none after 40', async () => {
    readPortfolioKeys.mockReturnValue(KEYS);
    listEvery.mockResolvedValue([
      ROW,
      { userId: 'second', signature: 'sig2' },
      { userId: 'third', signature: 'sig3' },
    ]);
    const clock = [39_000, 41_000];
    let now = 0;
    let reads = 0;
    createServerChain.mockReturnValue({
      signatureStatus: () => {
        now = clock[reads] ?? now;
        reads += 1;
        return Promise.resolve({ state: 'pending' });
      },
    });
    await settleAllClaims(DB, { HELIUS_API_KEY: 'k' }, () => now);
    expect(reads).toBe(2);
  });

  it('settles the claims behind one the database won’t settle, for the user and in the daily job', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    readPortfolioKeys.mockReturnValue(KEYS);
    status('not_found');
    const behind = { userId: 'user', signature: 'behind' };
    listUnpaid.mockResolvedValue([ROW, behind]);
    listEvery.mockResolvedValue([ROW, behind]);
    const broken = new Error('no such claim');
    release.mockImplementation((_db, _user, signature) =>
      signature === ROW.signature ? Promise.reject(broken) : Promise.resolve('released'),
    );
    expect(await settleUserClaims(DB, 'user', { HELIUS_API_KEY: 'k' })).toBe(1);
    expect(release).toHaveBeenLastCalledWith(DB, 'user', 'behind', 'absent');
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0]?.join(' ')).toContain('allowance.settle_skipped');

    release.mockClear();
    await expect(settleAllClaims(DB, { HELIUS_API_KEY: 'k' })).rejects.toBe(broken);
    expect(release).toHaveBeenLastCalledWith(DB, 'user', 'behind', 'absent');
    said.mockRestore();
  });

  it('skips a signature the node cannot answer', async () => {
    readPortfolioKeys.mockReturnValue(KEYS);
    listUnpaid.mockResolvedValue([ROW]);
    createServerChain.mockReturnValue({
      signatureStatus: () => Promise.reject(new ServerRpcError('refused', 'getSignatureStatuses')),
    });
    expect(await settleUserClaims(DB, 'user', { HELIUS_API_KEY: 'k' })).toBe(0);
    expect(release).not.toHaveBeenCalled();
  });
});
