import { describe, expect, it } from 'vitest';
import type { SignatureInfo } from '@/features/chain/server/server-history';
import {
  chainPositions,
  CHAIN_SOURCES,
  eachSource,
  FIRST_PAGE,
  type ChainPosition,
  type ChainSource,
  type LedgerPosition,
  type ListingCursor,
} from '../cursor';
import { mergeActivity, type LedgerItem, type SourceBuffer, type Verdict } from '../merge';
import { info, ledgerItem, lists, receiveVerdict, sigOf } from './fixtures';

/** Everything a wallet has, newest first: the ledger and each chain list in full. */
interface World {
  readonly ledger: readonly LedgerItem[];
  readonly chain: Readonly<Record<ChainSource, readonly SignatureInfo[]>>;
  readonly verdicts: ReadonlyMap<string, Verdict>;
}

function ledgerSlice(items: readonly LedgerItem[], at: LedgerPosition, size: number) {
  if (at === 'end') return { items: [], exhausted: true };
  const from = at === 'start' ? 0 : items.findIndex((item) => item.position.id === at.id) + 1;
  const slice = items.slice(from, from + size);
  return { items: slice, exhausted: slice.length < size };
}

function chainSlice(
  items: readonly SignatureInfo[],
  at: ChainPosition,
  size: number,
): SourceBuffer<SignatureInfo> {
  if (at === 'end') return { items: [], exhausted: true };
  const from = at === 'start' ? 0 : items.findIndex((item) => item.signature === at.after) + 1;
  const slice = items.slice(from, from + size);
  return { items: slice, exhausted: slice.length < size };
}

/** One page as load-activity.ts reads it, from the world instead of a database and an RPC. */
function page(world: World, cursor: ListingCursor, sizes: { limit: number; list: number }) {
  const positions = chainPositions(cursor);
  const chain =
    positions === null
      ? null
      : eachSource((source) => chainSlice(world.chain[source], positions[source], sizes.list));
  return mergeActivity({
    cursor,
    ledger: ledgerSlice(world.ledger, cursor.ledger, sizes.limit),
    chain,
    verdicts: world.verdicts,
    limit: sizes.limit,
  });
}

/** Every page to the end: the signatures listed, in order. */
function pageThrough(world: World, sizes: { limit: number; list: number }) {
  const listed: string[] = [];
  let cursor: ListingCursor | null = FIRST_PAGE;
  let pages = 0;
  while (cursor !== null) {
    const result = page(world, cursor, sizes);
    listed.push(...result.entries.map((entry) => entry.signature));
    cursor = result.cursor;
    pages += 1;
    if (pages > 200) throw new Error('the listing never ended');
  }
  return { listed, pages };
}

const EMPTY_CHAIN = eachSource((): readonly SignatureInfo[] => []);

describe('mergeActivity: merge and ordering', () => {
  it('lists the ledger and the chain together, newest first', () => {
    const world: World = {
      ledger: [ledgerItem('l100', 100), ledgerItem('l50', 50), ledgerItem('l10', 10)],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [info('c120', 120, 120), info('c60', 60, 60), info('c5', 5, 5)],
      },
      verdicts: new Map([
        [sigOf('c120'), receiveVerdict(1n)],
        [sigOf('c60'), receiveVerdict(2n)],
        [sigOf('c5'), receiveVerdict(3n)],
      ]),
    };
    const result = page(world, FIRST_PAGE, { limit: 20, list: 25 });
    expect(result.entries.map((entry) => entry.signature)).toEqual(
      ['c120', 'l100', 'c60', 'l50', 'l10', 'c5'].map(sigOf),
    );
    expect(result.cursor).toBeNull();
    const times = result.entries.map((entry) => Date.parse(entry.at ?? ''));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('lists a receive with its legs, sender and the block time, and nothing for a skipped one', () => {
    const sender = 'So11111111111111111111111111111111111111112';
    const world: World = {
      ledger: [],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [info('r', 9, 1_765_000_000), info('own', 8, 1_764_999_999)],
      },
      verdicts: new Map<string, Verdict>([
        [sigOf('r'), receiveVerdict(1_500_000n, 'USDC', sender)],
        [sigOf('own'), { kind: 'skip', reason: 'ledger' }],
      ]),
    };
    const [entry, ...rest] = page(world, FIRST_PAGE, { limit: 20, list: 25 }).entries;
    expect(rest).toEqual([]);
    expect(entry).toEqual({
      source: 'chain',
      signature: sigOf('r'),
      kind: 'receive',
      status: 'finalized',
      failure: null,
      at: '2025-12-06T05:46:40.000Z',
      legs: [{ direction: 'in', token: 'USDC', amount: '1500000', valueThen: null }],
      currency: null,
      feeLamports: null,
      counterparty: sender,
    });
  });

  it('lists what left the wallet outside VoxSol with its fee, and a block with no time as no time', () => {
    const thief = 'So11111111111111111111111111111111111111112';
    const untimed = { ...info('drain', 7, 0), blockTime: null };
    const world: World = {
      ledger: [ledgerItem('old', 1)],
      chain: { ...EMPTY_CHAIN, wallet: [untimed] },
      verdicts: new Map<string, Verdict>([
        [
          sigOf('drain'),
          {
            kind: 'list',
            entryKind: 'outside',
            legs: [{ direction: 'out', token: 'USDC', amount: 9_000_000n }],
            counterparty: thief,
            fee: 5_000n,
          },
        ],
      ]),
    };
    const entries = page(world, FIRST_PAGE, { limit: 20, list: 25 }).entries;
    expect(entries.map((entry) => entry.signature)).toEqual([sigOf('old'), sigOf('drain')]);
    expect(entries[1]).toMatchObject({
      kind: 'outside',
      at: null,
      legs: [{ direction: 'out', token: 'USDC', amount: '9000000', valueThen: null }],
      feeLamports: '5000',
      counterparty: thief,
    });
  });

  it('shows the ledger alone, to its end, when the chain is not read', () => {
    const world: World = {
      ledger: [ledgerItem('a', 30), ledgerItem('b', 20), ledgerItem('c', 10)],
      chain: EMPTY_CHAIN,
      verdicts: new Map(),
    };
    const first = mergeActivity({
      cursor: FIRST_PAGE,
      ledger: ledgerSlice(world.ledger, 'start', 2),
      chain: null,
      verdicts: new Map(),
      limit: 2,
    });
    expect(first.entries.map((entry) => entry.signature)).toEqual([sigOf('a'), sigOf('b')]);
    expect(first.cursor?.chain).toBe('unavailable');
    const rest = pageThrough(world, { limit: 2, list: 25 });
    expect(rest.listed).toEqual(['a', 'b', 'c'].map(sigOf));
  });
});

/** A user with a mixed history: 23 ledger entries, transactions in all six lists, and own transactions. */
function busyWorld(): World {
  const ledger = Array.from({ length: 23 }, (_, i) => ledgerItem(`l${String(i)}`, 1000 - i * 40));
  const chain = eachSource((): SignatureInfo[] => []);
  const verdicts = new Map<string, Verdict>();
  for (let i = 0; i < 60; i += 1) {
    const slot = 2000 - i * 30;
    const label = `t${String(i)}`;
    const source = CHAIN_SOURCES[i % CHAIN_SOURCES.length] ?? 'wallet';
    chain[source].push(info(label, slot, 1000 - i * 15));
    // Every fifth one is also in the wallet's own list, as when a sender opens the
    // token account, or the wallet sets up or stops an allowance.
    if (source !== 'wallet' && i % 5 === 0) chain.wallet.push(info(label, slot, 1000 - i * 15));
    verdicts.set(
      sigOf(label),
      i % 4 === 0 ? { kind: 'skip', reason: 'ledger' } : receiveVerdict(1n),
    );
  }
  for (const source of CHAIN_SOURCES) chain[source].sort((a, b) => Number(b.slot - a.slot));
  return { ledger, chain, verdicts };
}

function expectedOrder(world: World): string[] {
  const receives = new Map<string, number>();
  for (const source of CHAIN_SOURCES) {
    for (const item of world.chain[source]) {
      if (world.verdicts.get(item.signature)?.kind === 'list') {
        receives.set(item.signature, Number(item.blockTime) * 1000);
      }
    }
  }
  const all = [
    ...[...receives].map(([signature, at]) => ({ signature, at, chain: 1 })),
    ...world.ledger.map((item) => ({ signature: item.entry.signature, at: item.atMs, chain: 0 })),
  ];
  return all.sort((a, b) => b.at - a.at || b.chain - a.chain).map((each) => each.signature);
}

describe('mergeActivity: the cursor', () => {
  it.each([
    { limit: 20, list: 25 },
    { limit: 3, list: 4 },
    { limit: 1, list: 2 },
    { limit: 7, list: 3 },
  ])('pages through everything once, in order (page %o)', (sizes) => {
    const world = busyWorld();
    const { listed } = pageThrough(world, sizes);
    expect(listed).toEqual(expectedOrder(world));
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('lists a transaction found in two lists once, even when a page ends at it', () => {
    const shared = info('shared', 50, 50);
    const world: World = {
      ledger: [],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [info('w', 60, 60), shared, info('w2', 40, 40)],
        USDC: [shared, info('u', 30, 30)],
      },
      verdicts: new Map([
        [sigOf('w'), receiveVerdict(1n)],
        [sigOf('shared'), receiveVerdict(2n)],
        [sigOf('w2'), receiveVerdict(3n)],
        [sigOf('u'), receiveVerdict(4n)],
      ]),
    };
    for (const sizes of [
      { limit: 1, list: 2 },
      { limit: 1, list: 3 },
      { limit: 2, list: 2 },
    ]) {
      expect(pageThrough(world, sizes).listed).toEqual(['w', 'shared', 'w2', 'u'].map(sigOf));
    }
  });

  it('lists nothing from the other lists while one has more it has not read', () => {
    // Only a faulty reader hands over an empty list that isn't finished: the merge still waits.
    const result = mergeActivity({
      cursor: FIRST_PAGE,
      ledger: { items: [], exhausted: true },
      chain: lists<SourceBuffer<SignatureInfo>>(
        {
          wallet: { items: [], exhausted: false },
          USDC: { items: [info('u50', 50, 50)], exhausted: true },
        },
        { items: [], exhausted: true },
      ),
      verdicts: new Map([[sigOf('u50'), receiveVerdict(1n)]]),
      limit: 20,
    });
    expect(result.entries).toEqual([]);
    expect(result.cursor?.chain).toEqual(
      lists<ChainPosition>({ wallet: 'start', USDC: 'start' }, 'end'),
    );
  });

  it('waits for a list it has read to the end of, rather than list older entries first', () => {
    const world: World = {
      ledger: [],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [
          info('w100', 100, 100),
          info('w99', 99, 99),
          info('w98', 98, 98),
          info('w10', 10, 10),
        ],
        USDC: [info('u50', 50, 50)],
      },
      verdicts: new Map(
        ['w100', 'w99', 'w98', 'w10', 'u50'].map((label) => [sigOf(label), receiveVerdict(1n)]),
      ),
    };
    // Slot 99 can't be shown complete until an entry after it is read, and
    // USDC's older entry must not jump ahead of the wallet's unread ones.
    const first = page(world, FIRST_PAGE, { limit: 20, list: 2 });
    expect(first.entries.map((entry) => entry.signature)).toEqual([sigOf('w100')]);
    expect(pageThrough(world, { limit: 20, list: 2 }).listed).toEqual(
      ['w100', 'w99', 'w98', 'u50', 'w10'].map(sigOf),
    );
  });

  it('never splits a slot between pages: a page may run past its limit to finish one', () => {
    const world: World = {
      ledger: [],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [info('a', 70, 70), info('b', 70, 70), info('c', 70, 70), info('d', 60, 60)],
      },
      verdicts: new Map(['a', 'b', 'c', 'd'].map((label) => [sigOf(label), receiveVerdict(1n)])),
    };
    const first = page(world, FIRST_PAGE, { limit: 1, list: 25 });
    expect(first.entries.map((entry) => entry.signature)).toEqual(['a', 'b', 'c'].map(sigOf));
    expect(pageThrough(world, { limit: 1, list: 25 }).listed).toEqual(
      ['a', 'b', 'c', 'd'].map(sigOf),
    );
  });

  it('cuts the chain from the listing when one slot fills a whole read, and goes on with the ledger', () => {
    const crowded = Array.from({ length: 4 }, (_, i) => info(`s${String(i)}`, 90, 90));
    const world: World = {
      ledger: [ledgerItem('new', 100), ledgerItem('old', 10)],
      chain: { ...EMPTY_CHAIN, wallet: crowded },
      verdicts: new Map(crowded.map((item) => [item.signature, receiveVerdict(1n)])),
    };
    const first = page(world, FIRST_PAGE, { limit: 20, list: 4 });
    expect(first.cut).toBe(true);
    expect(first.entries.map((entry) => entry.signature)).toEqual(['new', 'old'].map(sigOf));
    expect(first.cursor).toBeNull();
  });

  it('stops at a transaction it has no verdict for, and picks it up on the next page', () => {
    const verdicts = new Map<string, Verdict>([[sigOf('a'), receiveVerdict(1n)]]);
    const world: World = {
      ledger: [ledgerItem('l', 5)],
      chain: { ...EMPTY_CHAIN, wallet: [info('a', 30, 30), info('b', 20, 20)] },
      verdicts,
    };
    const first = page(world, FIRST_PAGE, { limit: 20, list: 25 });
    expect(first.stoppedUnread).toBe(true);
    expect(first.entries.map((entry) => entry.signature)).toEqual([sigOf('a')]);
    expect(first.cursor?.chain).toEqual(
      lists<ChainPosition>({ wallet: { after: sigOf('a') } }, 'end'),
    );
    expect(first.cursor?.ledger).toBe('start');
    verdicts.set(sigOf('b'), receiveVerdict(2n));
    const second = page(world, first.cursor ?? FIRST_PAGE, { limit: 20, list: 25 });
    expect(second.entries.map((entry) => entry.signature)).toEqual([sigOf('b'), sigOf('l')]);
    expect(second.cursor).toBeNull();
  });

  it('holds back a whole slot for one transaction in it without a verdict', () => {
    const world: World = {
      ledger: [],
      chain: { ...EMPTY_CHAIN, wallet: [info('a', 30, 30), info('b', 30, 30)] },
      verdicts: new Map<string, Verdict>([[sigOf('a'), receiveVerdict(1n)]]),
    };
    // Taking the slot now would move past `b` for good: it would never be listed.
    const first = page(world, FIRST_PAGE, { limit: 20, list: 25 });
    expect(first.entries).toEqual([]);
    expect(first.stoppedUnread).toBe(true);
    expect(first.cursor && chainPositions(first.cursor)?.wallet).toBe('start');
  });

  it('keeps the allowances it was given from page to page, whatever becomes of the chain', () => {
    const start: ListingCursor = { ...FIRST_PAGE, allowances: [4, 1] };
    const world: World = {
      ledger: [ledgerItem('a', 30), ledgerItem('b', 20)],
      chain: { ...EMPTY_CHAIN, allowance1: [info('ai', 25, 25)] },
      verdicts: new Map([[sigOf('ai'), receiveVerdict(1n)]]),
    };
    const first = page(world, start, { limit: 1, list: 25 });
    expect(first.cursor?.allowances).toEqual([4, 1]);
    const second = page(world, first.cursor ?? FIRST_PAGE, { limit: 1, list: 25 });
    expect(second.entries.map((entry) => entry.signature)).toEqual([sigOf('ai')]);
    expect(second.cursor?.allowances).toEqual([4, 1]);
    const unread = mergeActivity({
      cursor: start,
      ledger: ledgerSlice(world.ledger, 'start', 1),
      chain: null,
      verdicts: new Map(),
      limit: 1,
    });
    expect(unread.cursor).toMatchObject({ chain: 'unavailable', allowances: [4, 1] });
  });

  it('keeps saying why the chain is no longer read, to the end of the listing', () => {
    for (const chain of ['cut', 'unavailable'] as const) {
      const later = mergeActivity({
        cursor: { ...FIRST_PAGE, chain },
        ledger: { items: [ledgerItem('a', 30), ledgerItem('b', 20)], exhausted: true },
        chain: null,
        verdicts: new Map(),
        limit: 1,
      });
      expect(later.entries.map((entry) => entry.signature)).toEqual([sigOf('a')]);
      expect(later.cursor?.chain).toBe(chain);
    }
  });

  it('waits for the ledger’s next page rather than list something older before it', () => {
    const merged = mergeActivity({
      cursor: FIRST_PAGE,
      ledger: { items: [ledgerItem('a', 30)], exhausted: false },
      chain: {
        ...eachSource(() => ({ items: [], exhausted: true })),
        wallet: { items: [info('old', 10, 10)], exhausted: true },
      },
      verdicts: new Map([[sigOf('old'), receiveVerdict(1n)]]),
      limit: 20,
    });
    expect(merged.entries.map((entry) => entry.signature)).toEqual([sigOf('a')]);
    expect(merged.cursor).not.toBeNull();
  });

  it('puts the chain’s entry first when the ledger’s has the very same time', () => {
    const world: World = {
      ledger: [ledgerItem('ledger', 30)],
      chain: { ...EMPTY_CHAIN, wallet: [info('chain', 30, 30)] },
      verdicts: new Map([[sigOf('chain'), receiveVerdict(1n)]]),
    };
    const { entries } = page(world, FIRST_PAGE, { limit: 20, list: 25 });
    expect(entries.map((entry) => entry.signature)).toEqual([sigOf('chain'), sigOf('ledger')]);
  });

  it('counts transactions of other tokens and unreadable ones, and lists neither', () => {
    const world: World = {
      ledger: [],
      chain: {
        ...EMPTY_CHAIN,
        wallet: [info('x', 3, 3), info('y', 2, 2), info('z', 1, 1)],
        allowance1: [info('named', 4, 4)],
      },
      verdicts: new Map<string, Verdict>([
        [sigOf('x'), { kind: 'skip', reason: 'other_token' }],
        [sigOf('y'), { kind: 'skip', reason: 'unreadable' }],
        [sigOf('z'), { kind: 'skip', reason: 'failed' }],
        [sigOf('named'), { kind: 'skip', reason: 'nothing' }],
      ]),
    };
    const result = page(world, FIRST_PAGE, { limit: 20, list: 25 });
    expect(result.entries).toEqual([]);
    expect(result.otherTokensSkipped).toBe(1);
    expect(result.unreadableSkipped).toBe(1);
  });
});
