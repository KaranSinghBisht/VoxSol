import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { ChainResult } from '@/features/chain/json-rpc';
import { liveExitDeps } from '../exit/exit-live';
import { addressOf } from './helpers';

/**
 * The live chain adapter. A missing account is a successful read of nothing,
 * which is zero lamports. A failed read is still unknown.
 */

type AccountRead = ChainResult<{
  readonly value: RawAccount | null;
  readonly contextSlot: bigint;
  readonly source: string;
}>;

function deps(result: AccountRead) {
  const chain = {
    getAccountInfo: () => Promise.resolve(result),
  } as unknown as BrowserChain;
  return liveExitDeps({
    userId: 'user',
    wallet: addressOf(1),
    chain,
    sign: () => Promise.reject(new Error('unused')),
    language: () => 'en',
  });
}

describe('lamports of an exit', () => {
  it('counts a missing account as zero when the read succeeds', async () => {
    const missing = await deps({
      ok: true,
      value: { value: null, contextSlot: 1n, source: 'rpc' },
    }).lamportsOf(addressOf(2));
    expect(missing).toBe(0n);

    const failed = await deps({ ok: false, failure: 'refused' }).lamportsOf(addressOf(2));
    expect(failed).toBeNull();

    const present = await deps({
      ok: true,
      value: {
        value: {
          lamports: 4n,
          programOwner: addressOf(3),
          executable: false,
          data: new Uint8Array(),
        },
        contextSlot: 1n,
        source: 'rpc',
      },
    }).lamportsOf(addressOf(2));
    expect(present).toBe(4n);
  });
});
