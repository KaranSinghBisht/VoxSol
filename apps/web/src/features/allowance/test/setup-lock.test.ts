import { describe, expect, it } from 'vitest';
import type { Journal } from '../gate/journal';
import { gateSetupStep, type SetupDeps } from '../gate/setup';
import { memoryLocks } from './memory';

function emptyJournal(): Journal {
  return {
    get: () => Promise.resolve({ status: 'empty' }),
    put: () => Promise.resolve(),
    remove: () => Promise.resolve(false),
  };
}

function deps(locks: SetupDeps['locks']): SetupDeps {
  return {
    chain: {} as SetupDeps['chain'],
    observe: {} as SetupDeps['observe'],
    now: () => 0,
    journal: emptyJournal(),
    locks,
    userId: 'user',
    pin: () => Promise.resolve({ ok: true, slot: 0n }),
    deviceAddress: () => Promise.resolve(null),
  };
}

describe('the setup lock', () => {
  it('refuses when the lock is missing or already held', async () => {
    const missing = await gateSetupStep(() => Promise.resolve(null), 0, deps(null));
    expect(missing).toEqual({ ok: false, code: 'locks_unavailable' });
    const locks = memoryLocks();
    let release: () => void = () => undefined;
    const held = locks.request('voxsol-allowance:user', { mode: 'exclusive' }, () => {
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await Promise.resolve();
    const busy = await gateSetupStep(() => Promise.resolve(null), 0, deps(locks));
    expect(busy).toEqual({ ok: false, code: 'busy' });
    release();
    await held;
  });
});
