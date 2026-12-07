import { describe, expect, it } from 'vitest';
import type { FinalizedPoint, SignatureSeen, Sourced } from '@/features/chain/browser-chain';
import type { ChainResult } from '@/features/chain/json-rpc';
import { chainVerdict, type AfterSignatureChain } from '../send-follow-view';

const NODE = 'https://solana-rpc.publicnode.com/';
const OTHER = 'https://other.example.invalid/';
const SIGNATURE = '5'.repeat(88);
const BOUND = 1_000_225n;
const WINDOW = 10_000n;

interface Reads {
  readonly seen: SignatureSeen | 'fails';
  readonly height: bigint | 'fails';
  /** The status answer's context slot minus the finalized point's. */
  readonly statusAhead?: bigint;
  readonly statusSource?: string;
  readonly window?: bigint | null;
}

const POINT_SLOT = 400_000_000n;

function pointOf(reads: Reads): ChainResult<Sourced<FinalizedPoint>> {
  if (reads.height === 'fails') return { ok: false, failure: 'unreachable' };
  const value = { value: { height: reads.height }, contextSlot: POINT_SLOT, source: NODE };
  return { ok: true, value };
}

function statusOf(reads: Reads): ChainResult<Sourced<SignatureSeen>> {
  if (reads.seen === 'fails') return { ok: false, failure: 'unreachable' };
  const contextSlot = POINT_SLOT + (reads.statusAhead ?? 0n);
  return {
    ok: true,
    value: { value: reads.seen, contextSlot, source: reads.statusSource ?? NODE },
  };
}

/** One round of reads: the finalized point at `height`, then the signature's status. */
function chainWith(reads: Reads): AfterSignatureChain {
  return {
    getFinalizedPoint: () => Promise.resolve(pointOf(reads)),
    getSignatureStatus: () => Promise.resolve(statusOf(reads)),
    historyWindow: (source) => {
      if (source !== NODE) return null;
      return reads.window === undefined ? WINDOW : reads.window;
    },
  };
}

const verdict = (reads: Reads, own = true) => chainVerdict(chainWith(reads), SIGNATURE, BOUND, own);
const NOT_FOUND: SignatureSeen = { state: 'not_found' };

describe('what this browser’s own RPC proves about a signed send', () => {
  it('takes a finalized status as the outcome, whatever the height, slot or window', async () => {
    const final: SignatureSeen = { state: 'finalized', failed: false };
    const landedFailed: SignatureSeen = { state: 'finalized', failed: true };
    expect(await verdict({ seen: final, height: 'fails' })).toBe('final');
    expect(await verdict({ seen: landedFailed, height: BOUND + 50_000n }, false)).toBe(
      'landed_failed',
    );
  });

  it('never treats a landed but unfinalized transaction as "never", however high the chain', async () => {
    const pending: SignatureSeen = { state: 'pending' };
    for (const height of [BOUND + 1n, BOUND + WINDOW, BOUND + WINDOW * 10n]) {
      expect(await verdict({ seen: pending, height })).toBe('undecided');
    }
  });

  it('decides nothing from the height alone when the status read fails', async () => {
    for (const height of [BOUND + 1n, BOUND + WINDOW, BOUND + WINDOW + 1n]) {
      expect(await verdict({ seen: 'fails', height })).toBe('undecided');
    }
  });

  it('decides nothing from "not found" when the finalized height read fails', async () => {
    expect(await verdict({ seen: NOT_FOUND, height: 'fails' })).toBe('undecided');
  });

  it('says "never" only past the bound, and within the endpoint’s history window', async () => {
    expect(await verdict({ seen: NOT_FOUND, height: BOUND })).toBe('undecided');
    expect(await verdict({ seen: NOT_FOUND, height: BOUND + 1n })).toBe('never');
    expect(await verdict({ seen: NOT_FOUND, height: BOUND + WINDOW })).toBe('never');
  });

  it('can’t confirm past the window, nor on an endpoint that states no window', async () => {
    expect(await verdict({ seen: NOT_FOUND, height: BOUND + WINDOW + 1n })).toBe('unconfirmable');
    expect(await verdict({ seen: NOT_FOUND, height: BOUND + 1n, window: null })).toBe(
      'unconfirmable',
    );
  });

  it('can’t confirm a signature this browser did not make, even inside the window', async () => {
    expect(await verdict({ seen: NOT_FOUND, height: BOUND + 1n }, false)).toBe('unconfirmable');
  });

  it('counts "not found" only from a status answered at or past the finalized point’s slot', async () => {
    const past = BOUND + 1n;
    expect(await verdict({ seen: NOT_FOUND, height: past, statusAhead: -1n })).toBe('undecided');
    expect(await verdict({ seen: NOT_FOUND, height: past, statusAhead: 0n })).toBe('never');
    expect(await verdict({ seen: NOT_FOUND, height: past, statusAhead: 7n })).toBe('never');
  });

  it('counts "not found" only from the node that gave the finalized point', async () => {
    const reads = { seen: NOT_FOUND, height: BOUND + 1n, statusSource: OTHER };
    expect(await verdict(reads)).toBe('undecided');
  });
});
