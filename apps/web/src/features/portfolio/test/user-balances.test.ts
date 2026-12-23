import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import type { WalletBalances } from '../holdings';
import { UpstreamError } from '../server/upstream';
import { readUserBalances, type BalanceReads } from '../server/user-balances';
import { TOKENS } from '../tokens';

const WALLET = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
/** A placeholder in the right shape, not a real key. */
const KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const IN_WALLET: WalletBalances = { lamports: 5n, tokenAccounts: [] };
const IN_ALLOWANCE: WalletBalances = {
  lamports: 0n,
  tokenAccounts: [{ mint: TOKENS.USDC.mint, amount: 7n }],
};

function reads(allowance: BalanceReads['allowance']) {
  return {
    wallet: vi.fn<BalanceReads['wallet']>().mockResolvedValue(IN_WALLET),
    allowance: vi.fn<BalanceReads['allowance']>(allowance),
  };
}

describe('what a user has', () => {
  it('is their wallet’s balances and their allowance’s, both read for the one wallet', async () => {
    const both = reads(() => Promise.resolve(IN_ALLOWANCE));
    const log = vi.fn<ServerLog>();
    expect(await readUserBalances(WALLET, KEY, both, log)).toEqual({
      wallet: IN_WALLET,
      allowance: IN_ALLOWANCE,
    });
    expect(both.wallet).toHaveBeenCalledWith(WALLET, KEY);
    expect(both.allowance).toHaveBeenCalledWith(WALLET, KEY);
    expect(log).not.toHaveBeenCalled();
  });

  it('is only the wallet’s when nothing is in an allowance', async () => {
    const both = reads(() => Promise.resolve(null));
    expect((await readUserBalances(WALLET, KEY, both, vi.fn())).allowance).toBeNull();
  });

  it('still shows the wallet when the allowance can’t be read, and says and logs so', async () => {
    const log = vi.fn<ServerLog>();
    const failing = reads(() => Promise.reject(new TypeError(`offline ?api-key=${KEY} ${WALLET}`)));
    expect(await readUserBalances(WALLET, KEY, failing, log)).toEqual({
      wallet: IN_WALLET,
      allowance: 'unavailable',
    });
    // The class name only: the message could quote the key or the wallet.
    expect(log.mock.calls).toEqual([['portfolio.allowance_unavailable', { error: 'TypeError' }]]);
  });

  it('is unknown when the wallet itself can’t be read, whatever the allowance says', async () => {
    const both = reads(() => Promise.resolve(IN_ALLOWANCE));
    const fault = new UpstreamError('helius', 'timeout', 'gave up');
    both.wallet.mockRejectedValue(fault);
    await expect(readUserBalances(WALLET, KEY, both, vi.fn())).rejects.toBe(fault);
  });
});
