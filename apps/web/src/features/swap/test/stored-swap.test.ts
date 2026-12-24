import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { SwapStatus } from '../contract';
import type { StoredSwap } from '../server/deps';
import { swapRebuildJson } from '../server/records';
import {
  failureOf,
  notOpen,
  readStoredSwap,
  statusOf,
  wasClaimed,
  type SwapProposalLike,
} from '../server/stored-swap';

const NOW = Date.parse('2026-12-07T10:00:00.000Z');
const PRICES = { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 };
const SIGNATURE = '5'.repeat(88);

/** A row as @voxsol/db returns it. */
const row = (more: Partial<SwapProposalLike> = {}): SwapProposalLike => ({
  id: '00000000-0000-4000-9000-000000000001',
  status: 'pending',
  bounds: {
    kind: 'swap',
    inputMint: TOKENS.USDC.mint,
    inputAmount: '10000000',
    outputMint: TOKENS.USDT.mint,
    minOutputAmount: '9980000',
    maxFeeLamports: '1000000',
  },
  rebuild: swapRebuildJson(PRICES),
  transactionSignature: null,
  failureCode: null,
  claimedTransaction: null,
  createdAt: new Date(NOW - 60_000),
  expiresAt: new Date(NOW + 540_000),
  ...more,
});

function stored(more: Partial<SwapProposalLike> = {}): StoredSwap {
  const swap = readStoredSwap(row(more));
  if (swap === null) throw new Error('unreadable');
  return swap;
}

describe('readStoredSwap', () => {
  it('reads a swap as the database returns it', () => {
    const claimed = { messageHash: 'ab'.repeat(32), lastValidBlockHeight: '1000225' };
    expect(
      stored({
        status: 'submitted',
        transactionSignature: SIGNATURE,
        claimedTransaction: claimed,
      }),
    ).toEqual({
      id: '00000000-0000-4000-9000-000000000001',
      status: 'submitted',
      from: 'USDC',
      to: 'USDT',
      amount: 10_000_000n,
      minOutput: 9_980_000n,
      maxFeeLamports: 1_000_000n,
      rebuild: { prices: PRICES },
      signature: SIGNATURE,
      failureCode: null,
      claimed: { messageHash: claimed.messageHash, lastValidBlockHeight: 1_000_225n },
      createdAt: new Date(NOW - 60_000),
      expiresAt: new Date(NOW + 540_000),
    });
  });

  it('has no claim without one, or with a height that isn’t one', () => {
    expect(stored({ claimedTransaction: null }).claimed).toBeNull();
    const odd = { messageHash: 'ab'.repeat(32), lastValidBlockHeight: '-1' };
    expect(stored({ claimedTransaction: odd }).claimed).toBeNull();
  });

  it('is no swap when it is a send, or holds what this version never wrote', () => {
    const { bounds } = row();
    const { inputMint, inputAmount, maxFeeLamports } = bounds;
    const odd: Partial<SwapProposalLike>[] = [
      { bounds: { kind: 'send', inputMint, inputAmount, maxFeeLamports } },
      { bounds: { ...bounds, inputAmount: '0' } },
      { bounds: { ...bounds, inputMint: TOKENS.USDC.mint.replace('E', 'F') } },
      { bounds: { ...bounds, outputMint: '1'.repeat(32) } },
      { status: 'unheard_of' },
      { rebuild: null },
    ];
    for (const each of odd) expect(readStoredSwap(row(each)), JSON.stringify(each)).toBeNull();
  });
});

describe('where a stored swap stands', () => {
  const at = (status: SwapStatus, more: Partial<SwapProposalLike> = {}) =>
    stored({ status, ...more });

  it('is expired once its ten minutes are up, whether or not the database marked it yet', () => {
    const { expiresAt } = stored();
    const swap = at('pending');
    expect(statusOf(swap, expiresAt.getTime() - 1).status).toBe('pending');
    expect(statusOf(swap, expiresAt.getTime()).status).toBe('expired');
    expect(notOpen(swap, expiresAt.getTime() - 1)).toBeNull();
    expect(notOpen(swap, expiresAt.getTime())).toBe('expired');
    expect(notOpen(at('expired'), NOW)).toBe('expired');
    // Only a pending one runs out: a submitted one is the chain's to settle.
    expect(statusOf(at('submitted'), expiresAt.getTime() + 1).status).toBe('submitted');
  });

  it('is open only while pending', () => {
    const closed = ['approved', 'submitted', 'finalized', 'failed', 'cancelled'] as const;
    expect(closed.map((status) => notOpen(at(status), NOW))).toEqual(
      closed.map(() => 'not_pending'),
    );
  });

  it('says why it failed, in one of the known words, and only when it failed', () => {
    const failed = (failureCode: string | null) =>
      statusOf(at('failed', { failureCode, transactionSignature: SIGNATURE }), NOW, 'the-id');
    expect(failed('transaction_failed')).toEqual({
      status: 'failed',
      signature: SIGNATURE,
      transactionId: 'the-id',
      failure: 'transaction_failed',
    });
    expect(failed('expired_unlanded').failure).toBe('expired_unlanded');
    expect(failed('something new').failure).toBe('other');
    expect(failureOf(null)).toBe('other');
    expect(statusOf(at('finalized'), NOW)).toMatchObject({ transactionId: null, failure: null });
  });

  it('was handed over once submitted, final, or failed with a signature', () => {
    expect(['submitted', 'finalized'].map((each) => wasClaimed(at(each as SwapStatus)))).toEqual([
      true,
      true,
    ]);
    expect(wasClaimed(at('failed', { transactionSignature: SIGNATURE }))).toBe(true);
    expect(wasClaimed(at('failed'))).toBe(false);
    expect(wasClaimed(at('cancelled', { transactionSignature: SIGNATURE }))).toBe(false);
    expect(
      ['pending', 'approved', 'expired'].map((each) => wasClaimed(at(each as SwapStatus))),
    ).toEqual([false, false, false]);
  });
});
