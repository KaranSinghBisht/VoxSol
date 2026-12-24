import { describe, expect, it } from 'vitest';
import { WALLET_SIGNATURES_LIMIT } from '@/features/chain/swap-reads';
import type { FollowTarget } from '../swap-state';
import {
  PAGES_PER_TICK,
  READS_PER_TICK,
  swapVerdict,
  type Search,
  type SwapChainReads,
} from '../swap-verdict';
import { signaturesOf } from './swap-paths';
import { swapWire } from './swap-fixtures';
import { landedOf, makeSwapWorld, signedBy, strangerId } from './swap-world';

/** The last block the swap could land in, and the slot it was checked at. */
const BOUND = 1_000n;
const CHECKED_AT = 500n;

interface Entry {
  readonly signature: string;
  readonly slot: bigint;
}

/** A swap whose fee Jupiter's sponsor paid, landed, and this browser's chain scripted around it. */
async function world() {
  const swap = await makeSwapWorld({ payer: 'jupiter' });
  const wire = await signedBy(swap, await swapWire(swap.shape));
  const landed = await landedOf(swap, wire);
  const failed = await landedOf(swap, wire, { failed: true });
  const stranger = await landedOf(swap, await swapWire(swap.shape));
  const [, signature = ''] = signaturesOf(wire);
  const node = {
    height: BOUND + 1n,
    slot: 900n,
    pages: [[]] as Entry[][],
    /** What each ID reads as; anything else is a stranger's transfer. */
    held: new Map<string, typeof landed | null>(),
    window: null as bigint | null,
    fails: null as 'point' | 'list' | 'read' | null,
    asked: { pages: [] as (string | null)[], reads: [] as string[], minimum: [] as bigint[] },
  };
  const failure = { ok: false, failure: 'unreachable' } as const;
  const chain = {
    getFinalizedPoint: () =>
      Promise.resolve(
        node.fails === 'point'
          ? failure
          : {
              ok: true,
              value: { value: { height: node.height }, contextSlot: node.slot, source: 'a' },
            },
      ),
    walletSignatures: (_wallet: string, minimum: bigint, before: string | null = null) => {
      const page = node.pages[node.asked.pages.length] ?? [];
      node.asked.pages.push(before);
      node.asked.minimum.push(minimum);
      return Promise.resolve(
        node.fails === 'list' ? failure : { ok: true, value: { value: page, source: 'a' } },
      );
    },
    finalizedTransaction: (id: string) => {
      node.asked.reads.push(id);
      const value = node.held.has(id) ? node.held.get(id) : stranger;
      return Promise.resolve(
        node.fails === 'read' ? failure : { ok: true, value: { value, source: 'a' } },
      );
    },
    addressHistoryWindow: (source: string) => (source === 'a' ? node.window : null),
  } as unknown as SwapChainReads;
  const search: Search = {
    wallet: swap.wallet.address,
    signature,
    hint: null,
    examined: new Set(),
    passed: { slot: null },
  };
  const target = {
    lifeBound: BOUND,
    fromSlot: CHECKED_AT,
    walletPays: false,
    ownSignature: true,
  } as FollowTarget;
  const verdict = (over: Partial<Search> = {}, to: Partial<FollowTarget> = {}) => {
    node.asked = { pages: [], reads: [], minimum: [] };
    return swapVerdict(chain, { ...search, ...over }, { ...target, ...to });
  };
  return { node, search, verdict, landed, failed };
}

const entries = (count: number, from: number, slot = 800n): Entry[] =>
  Array.from({ length: count }, (_, n) => ({ signature: strangerId(from + n), slot }));
const UNDECIDED = { verdict: 'undecided', transactionId: null };
const UNCONFIRMABLE = { verdict: 'unconfirmable', transactionId: null };
const SWAP = strangerId(250);

describe('finding a swap someone else paid for among the wallet’s own transactions', () => {
  it('finds it, landed or failed, by the wallet’s signature inside it', async () => {
    const { node, verdict, landed, failed } = await world();
    node.pages = [[...entries(2, 0), { signature: SWAP, slot: 700n }]];
    node.held.set(SWAP, landed);
    expect(await verdict()).toEqual({ verdict: 'final', transactionId: SWAP });
    node.held.set(SWAP, failed);
    expect(await verdict()).toEqual({ verdict: 'landed_failed', transactionId: SWAP });
  });

  it('reads the ID the server named first, once, and never a missing one', async () => {
    const { node, verdict, search, landed } = await world();
    node.pages = [[...entries(1, 0), { signature: SWAP, slot: 700n }]];
    node.held.set(SWAP, landed);
    expect(await verdict({ hint: SWAP })).toEqual({ verdict: 'final', transactionId: SWAP });
    expect(node.asked.reads).toEqual([SWAP]);
    node.pages = [entries(1, 0)];
    await verdict();
    expect(node.asked.reads).toEqual([strangerId(0)]);
    expect([...search.examined]).toEqual([strangerId(0)]);
    await verdict();
    expect(node.asked.reads, 'never read twice').toEqual([]);
  });

  it('decides nothing before the bound, or from a read that failed', async () => {
    const { node, verdict } = await world();
    node.height = BOUND;
    expect(await verdict()).toEqual(UNDECIDED);
    node.height = BOUND + 1n;
    for (const fails of ['point', 'list'] as const) {
      node.fails = fails;
      expect(await verdict(), fails).toEqual(UNDECIDED);
    }
    node.fails = 'read';
    node.pages = [entries(1, 0)];
    expect(await verdict()).toEqual(UNDECIDED);
    node.fails = null;
    expect(await verdict()).toEqual(UNCONFIRMABLE);
  });

  it('can’t confirm when only the server’s ID is unreadable: that was a lead, not a listing', async () => {
    const { node, verdict } = await world();
    node.held.set(SWAP, null);
    expect(await verdict({ hint: SWAP })).toEqual(UNCONFIRMABLE);
    node.pages = [[{ signature: SWAP, slot: 700n }]];
    expect(await verdict()).toEqual(UNDECIDED);
  });

  it('looks only between the slot it was checked at and the one the bound was first seen passed', async () => {
    const { node, verdict, search } = await world();
    node.slot = 900n;
    node.pages = [
      [
        { signature: strangerId(1), slot: 900n },
        { signature: strangerId(2), slot: 899n },
        { signature: strangerId(3), slot: CHECKED_AT },
        { signature: strangerId(4), slot: CHECKED_AT - 1n },
        { signature: strangerId(5), slot: CHECKED_AT - 2n },
      ],
    ];
    expect(await verdict()).toEqual(UNCONFIRMABLE);
    expect(node.asked.reads).toEqual([strangerId(2), strangerId(3)]);
    expect(node.asked.minimum).toEqual([900n]);
    // Later readings keep the first slot: newer transactions can't be the swap.
    node.slot = 950n;
    node.pages = [[{ signature: strangerId(6), slot: 920n }]];
    await verdict();
    expect([node.asked.reads, search.passed.slot]).toEqual([[], 900n]);
  });

  it('lists page after page, each from the last one’s end, and stops at four a reading', async () => {
    const { node, verdict } = await world();
    const full = (page: number) => entries(WALLET_SIGNATURES_LIMIT, page * 50);
    node.pages = [full(0), entries(3, 50)];
    await verdict();
    expect(node.asked.pages).toEqual([null, strangerId(49)]);
    node.pages = [full(0), full(1), full(2), full(3), full(4)];
    for (let tick = 0; tick < 200 / READS_PER_TICK + 1; tick += 1) {
      expect(await verdict()).toEqual(UNDECIDED);
      expect(node.asked.pages).toHaveLength(PAGES_PER_TICK);
      expect(node.asked.reads.length).toBeLessThanOrEqual(READS_PER_TICK);
    }
    expect(node.asked.reads, 'all 200 were read, and it still can’t say').toEqual([]);
  });

  it('says "never" only inside a measured history, for this browser’s own signature', async () => {
    const { node, verdict } = await world();
    node.window = 10n;
    node.height = BOUND + 10n;
    expect(await verdict()).toEqual({ verdict: 'never', transactionId: null });
    expect(await verdict({}, { ownSignature: false })).toEqual(UNCONFIRMABLE);
    node.height = BOUND + 11n;
    expect(await verdict()).toEqual(UNCONFIRMABLE);
  });
});
