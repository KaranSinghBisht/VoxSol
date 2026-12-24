import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { usePrivyAccount } from '../use-privy-account';

const Account = () => null;
let loads: number;

/** What the browser gets for Privy's chunk from now on. */
function chunkIs(state: 'there' | 'broken') {
  vi.resetModules();
  vi.doMock('../privy-account', () => {
    loads += 1;
    if (state === 'broken') throw new Error('This chunk did not download.');
    return { PrivyAccount: Account };
  });
}

beforeEach(() => {
  loads = 0;
});
const page = (wanted: boolean) => runHook(usePrivyAccount, wanted);

describe('usePrivyAccount', () => {
  it('loads Privy only once it is wanted', async () => {
    chunkIs('there');
    const hook = await page(false);
    expect([hook.now().status, loads]).toEqual(['idle', 0]);
    await hook.render(true);
    await hook.until(({ status }) => status === 'ready');
    const now = hook.now();
    expect(now.status === 'ready' && now.Account).toBe(Account);
    expect(loads).toBe(1);
  });

  it('says so when it did not download, and loads again on a retry', async () => {
    chunkIs('broken');
    const hook = await page(true);
    await hook.until(({ status }) => status === 'failed');
    chunkIs('there');
    await hook.act(() => {
      hook.now().retry();
    });
    await hook.until(({ status }) => status === 'ready');
    expect(hook.all.map(({ status }) => status)).toContain('retrying');
  });
});
