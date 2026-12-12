import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { ChainResult } from '@/features/chain/json-rpc';
import { liveExitDeps } from '../exit/exit-live';
import type { AllowancePermit } from '../gate/permit';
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

  it('counts a device store that cannot be opened as a key that may remain', async () => {
    const look = await deps({ ok: false, failure: 'refused' }).deviceAddress();
    expect(look).toEqual({ status: 'unreadable' });
  });

  it('asks for the stop slot and treats an older answer as unknown', async () => {
    const asked: Array<bigint | undefined> = [];
    let older = true;
    const chain = {
      getAccountInfo: (_address: unknown, _slice: unknown, minSlot?: bigint) => {
        asked.push(minSlot);
        const contextSlot = older ? 3n : 10n;
        older = false;
        const value = { value: null, contextSlot, source: 'rpc' };
        return Promise.resolve({ ok: true as const, value });
      },
    } as unknown as BrowserChain;
    const read = liveExitDeps({
      userId: 'user',
      wallet: addressOf(1),
      chain,
      sign: () => Promise.reject(new Error('unused')),
      language: () => 'en',
    }).lamportsOf;
    expect(await read(addressOf(2), 10n)).toBeNull();
    expect(asked).toEqual([10n]);
    expect(await read(addressOf(2), 10n)).toBe(0n);
  });

  it('follows a final stop and keeps the slot its status was read at, and asks nothing more for a pay', async () => {
    let statusReads = 0;
    const chain = {
      getFinalizedPoint: () =>
        Promise.resolve({ ok: false as const, failure: 'unreachable' as const }),
      getSignatureStatus: () => {
        statusReads += 1;
        const value = {
          value: { state: 'finalized' as const, failed: false },
          contextSlot: 77n,
          source: 'rpc',
        };
        return Promise.resolve({ ok: true as const, value });
      },
      historyWindow: () => null,
    } as unknown as BrowserChain;
    const live = liveExitDeps({
      userId: 'user',
      wallet: addressOf(1),
      chain,
      sign: () => Promise.reject(new Error('unused')),
      language: () => 'en',
    });
    const sentOf = (operation: 'stop' | 'pay') => ({
      signature: 'sig',
      operation,
      config: addressOf(3),
      signedWire: new Uint8Array(),
      lifeBound: 1n,
    });
    const stop = await live.follow(sentOf('stop'));
    expect(stop).toMatchObject({ verdict: 'final', slot: 77n });
    expect(statusReads).toBe(2);
    const pay = await live.follow(sentOf('pay'));
    expect(pay).toMatchObject({ verdict: 'final', slot: null });
    expect(statusReads).toBe(3);
  });

  it('refuses to sign a pay permit on the sweep path', async () => {
    const permit = { summary: { operation: 'pay' } } as AllowancePermit;
    const signed = await deps({ ok: false, failure: 'refused' }).signSweep(permit);
    expect(signed).toEqual({ ok: false, failure: 'not_checked' });
  });
});
