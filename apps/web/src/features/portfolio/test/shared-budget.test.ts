import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { createRequestBudget, type MemoryBudget } from '../server/request-budget';
import {
  budgetKey,
  createSharedBudget,
  STORE_TIMEOUT_MS,
  type BudgetStore,
} from '../server/shared-budget';

const USER_ID = 'did:privy:cmx5user00000000000000000';
const HASHED = createHash('sha256').update(USER_ID).digest('hex');
const NOW = 1_800_000_000_000;

function setup(store: BudgetStore, fallback?: MemoryBudget) {
  const log = vi.fn<ServerLog>();
  const memory = vi.fn<MemoryBudget>(
    fallback ?? createRequestBudget({ burst: 10, perMinute: 30, now: () => NOW }),
  );
  const budget = createSharedBudget({ store, fallback: memory, log, now: () => NOW });
  return { budget, log, memory };
}

/** A store stand-in that answers every request the same way. */
function storeAnswering(allowed: boolean, resetAt = NOW) {
  return vi.fn<BudgetStore>(() => Promise.resolve({ allowed, resetAt }));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createSharedBudget: the store answers', () => {
  it('allows a request the store allows, using only the store', async () => {
    const store = storeAnswering(true);
    const { budget, log, memory } = setup(store);
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    expect(memory).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('keeps each budget under a SHA-256 of the user ID, never the ID itself', async () => {
    const store = storeAnswering(true);
    const { budget } = setup(store);
    await budget(USER_ID);
    expect(store).toHaveBeenCalledWith(HASHED);
    expect(budgetKey(USER_ID)).toBe(HASHED);
    expect(JSON.stringify(store.mock.calls)).not.toContain('cmx5user');
  });

  it.each([
    ['2 seconds away', NOW + 2000, 2],
    ['1.5 seconds away', NOW + 1500, 2],
    ['a millisecond away', NOW + 1, 1],
    ['already past, by a clock that disagrees', NOW - 5000, 1],
    ['an hour away, by a clock that disagrees', NOW + 3_600_000, 60],
  ])(
    'refuses a request over the limit with the wait until the next token, %s',
    async (_label, resetAt, seconds) => {
      const { budget, memory } = setup(storeAnswering(false, resetAt));
      await expect(budget(USER_ID)).resolves.toEqual({ ok: false, retryAfterSeconds: seconds });
      expect(memory).not.toHaveBeenCalled();
    },
  );
});

describe('createSharedBudget: the store fails', () => {
  it('uses the in-memory budget when the store fails, logging the category alone', async () => {
    const leaky = new Error(`ERR busy, command was: ["evalsha","x",1,"${HASHED}"] secret-token`);
    const { budget, log, memory } = setup(vi.fn<BudgetStore>().mockRejectedValue(leaky));
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    expect(memory).toHaveBeenCalledWith(USER_ID);
    expect(log.mock.calls).toEqual([['portfolio.budget_store_unavailable', { failure: 'error' }]]);
    const logged = JSON.stringify(log.mock.calls);
    for (const part of ['secret-token', HASHED, USER_ID, 'evalsha']) {
      expect(logged).not.toContain(part);
    }
  });

  it('uses the in-memory budget when the store throws at once', async () => {
    const store = vi.fn<BudgetStore>(() => {
      throw new TypeError('bad');
    });
    const { budget, memory } = setup(store);
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    expect(memory).toHaveBeenCalledTimes(1);
  });

  it('uses the in-memory budget when the store answers without a usable time', async () => {
    const { budget, log, memory } = setup(storeAnswering(false, Number.NaN));
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    expect(memory).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('portfolio.budget_store_unavailable', { failure: 'invalid' });
  });

  it('keeps the limit through an outage: the in-memory budget still refuses', async () => {
    const failing = vi.fn<BudgetStore>().mockRejectedValue(new Error('down'));
    const { budget } = setup(
      failing,
      createRequestBudget({ burst: 2, perMinute: 30, now: () => NOW }),
    );
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    await expect(budget(USER_ID)).resolves.toEqual({ ok: false, retryAfterSeconds: 2 });
  });
});

describe('createSharedBudget: the store is slow', () => {
  it(`waits ${String(STORE_TIMEOUT_MS)} ms for the store, then uses the in-memory budget`, async () => {
    vi.useFakeTimers();
    const silent = vi.fn<BudgetStore>(() => new Promise(() => undefined));
    const { budget, log, memory } = setup(silent);
    let decided = false;
    const decision = budget(USER_ID).finally(() => {
      decided = true;
    });

    await vi.advanceTimersByTimeAsync(STORE_TIMEOUT_MS - 1);
    expect(decided).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(decision).resolves.toEqual({ ok: true });
    expect(memory).toHaveBeenCalledWith(USER_ID);
    expect(log).toHaveBeenCalledWith('portfolio.budget_store_unavailable', { failure: 'timeout' });
  });

  it('ignores an answer that arrives after the timeout', async () => {
    vi.useFakeTimers();
    let answer: (value: { allowed: boolean; resetAt: number }) => void = () => undefined;
    const late = vi.fn<BudgetStore>(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { budget, memory } = setup(late, () => ({ ok: false, retryAfterSeconds: 7 }));
    const decision = budget(USER_ID);
    await vi.advanceTimersByTimeAsync(STORE_TIMEOUT_MS);
    answer({ allowed: true, resetAt: NOW });
    await expect(decision).resolves.toEqual({ ok: false, retryAfterSeconds: 7 });
    expect(memory).toHaveBeenCalledTimes(1);
  });
});
