import { describe, expect, it, vi } from 'vitest';
import { allowanceJournal } from '../gate/journal';
import type { Bag } from '../spend/offer-bag';
import { depsFor } from '../spend/offer-actions';
import { memoryDatabase } from './memory';

const loadSpendSession = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));

vi.mock('../spend/live-read', () => ({
  loadSpendSession,
  spendChain: (chain: unknown) => chain,
}));

describe('deps taken from the offer', () => {
  it('keeps the user id from the moment they were taken', async () => {
    const chain = { label: 'browser' };
    const held = {
      userId: 'alice',
      chain,
      journal: allowanceJournal(() => memoryDatabase().factory),
    } as unknown as Bag;
    const deps = depsFor(held);
    if (deps === null) throw new Error('deps');
    held.userId = 'mallory';
    expect(deps.userId).toBe('alice');
    await deps.load();
    expect(loadSpendSession).toHaveBeenCalledWith(chain, 'alice');
  });
});
