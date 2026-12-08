import { describe, expect, it } from 'vitest';
import {
  SIGNATURES_PER_CALL_MAX,
  type SignatureInfo,
  type TransactionRead,
} from '@/features/chain/server/server-history';
import { addressOf } from '@/server/test/support/test-wallet';
import {
  ABSENT_TRIES,
  createChainCaches,
  readBuffers,
  readVerdicts,
  READ_CONCURRENCY,
  signaturesByAge,
  SIGNATURES_PER_SOURCE,
  sourceAccounts,
  TRANSACTION_READS_PER_PAGE,
  type ActivityChain,
} from '../chain-reads';
import { FIRST_PAGE, type ChainPositions } from '../cursor';
import { fakeChain, info, sigOf, transaction } from './fixtures';

const WALLET = addressOf(1);
const SENDER = addressOf(2);
const POSITIONS = FIRST_PAGE.chain as ChainPositions;

function many(prefix: string, count: number, firstSlot: number): SignatureInfo[] {
  return Array.from({ length: count }, (_, i) =>
    info(`${prefix}${String(i)}`, firstSlot - i, 1_000_000 - i),
  );
}

/** A SOL transfer of `lamports` from SENDER to WALLET. */
function solReceive(lamports: bigint): TransactionRead {
  return {
    kind: 'found',
    transaction: transaction({
      accounts: [SENDER, WALLET],
      preBalances: [10_000_000n, 0n],
      postBalances: [10_000_000n - lamports - 5_000n, lamports],
    }),
  };
}

describe('reading the chain for a page', () => {
  it('reads the wallet and its USDC and USDT accounts, 25 signatures each, and nothing of a finished list', async () => {
    const accounts = await sourceAccounts(WALLET);
    expect(accounts.wallet).toBe(WALLET);
    expect(new Set(Object.values(accounts)).size).toBe(3);
    const chain = fakeChain({ [WALLET]: many('w', 40, 500) });
    const positions: ChainPositions = { wallet: 'start', USDC: { after: sigOf('u') }, USDT: 'end' };
    const buffers = await readBuffers(chain, createChainCaches(), accounts, positions);
    expect(chain.calls).toEqual([
      {
        method: 'signatures',
        target: WALLET,
        page: { before: null, limit: SIGNATURES_PER_SOURCE },
      },
      { method: 'signatures', target: accounts.USDC, page: { before: sigOf('u'), limit: 25 } },
    ]);
    expect(buffers.wallet).toMatchObject({ exhausted: false });
    expect(buffers.wallet.items).toHaveLength(25);
    expect(buffers.USDC).toEqual({ items: [], exhausted: true });
    expect(buffers.USDT).toEqual({ items: [], exhausted: true });
  });

  it('reads a list again whole when one block fills the first read, and only then', async () => {
    const accounts = await sourceAccounts(WALLET);
    const busy = Array.from({ length: 30 }, (_, i) => info(`b${String(i)}`, 700, 700));
    const chain = fakeChain({ [WALLET]: [...busy, info('older', 600, 600)] });
    const buffers = await readBuffers(chain, createChainCaches(), accounts, POSITIONS);
    expect(chain.calls.filter((call) => call.target === WALLET).map((call) => call.page)).toEqual([
      { before: null, limit: SIGNATURES_PER_SOURCE },
      { before: null, limit: SIGNATURES_PER_CALL_MAX },
    ]);
    expect(buffers.wallet.items).toHaveLength(31);
    expect(buffers.wallet.exhausted).toBe(true);
    // A full read that spans more than one block is enough as it is.
    const mixed = fakeChain({ [WALLET]: many('m', 30, 900) });
    await readBuffers(mixed, createChainCaches(), accounts, POSITIONS);
    expect(mixed.calls.filter((call) => call.target === WALLET)).toHaveLength(1);
  });

  it('keeps a list for a few seconds, so a reload asks again only once it is stale', async () => {
    let now = 0;
    const caches = createChainCaches(() => now);
    const accounts = await sourceAccounts(WALLET);
    const chain = fakeChain({});
    await readBuffers(chain, caches, accounts, POSITIONS);
    await readBuffers(chain, caches, accounts, POSITIONS);
    expect(chain.calls).toHaveLength(3);
    now = 15_000;
    await readBuffers(chain, caches, accounts, POSITIONS);
    expect(chain.calls).toHaveLength(6);
  });

  it('reads at most 10 transactions a page, newest first, and never one the ledger has or one that failed', async () => {
    const infos = [info('ledger', 900, 900), info('failed', 899, 899, true), ...many('t', 30, 800)];
    const reads = new Map(infos.map((each) => [each.signature, solReceive(2_000_000n)]));
    const chain = fakeChain({}, reads);
    const verdicts = await readVerdicts(
      chain,
      createChainCaches(),
      signaturesByAge({
        wallet: { items: infos, exhausted: true },
        USDC: { items: [], exhausted: true },
        USDT: { items: [], exhausted: true },
      }),
      { wallet: WALLET, others: [], inLedger: new Set([sigOf('ledger')]) },
    );
    const read = chain.calls.map((call) => call.target);
    expect(read).toEqual(many('t', TRANSACTION_READS_PER_PAGE, 800).map((each) => each.signature));
    expect(verdicts.get(sigOf('ledger'))).toEqual({ kind: 'skip', reason: 'ledger' });
    expect(verdicts.get(sigOf('failed'))).toEqual({ kind: 'skip', reason: 'failed' });
    expect(verdicts.get(sigOf('t0'))).toEqual({
      kind: 'list',
      entryKind: 'receive',
      legs: [{ direction: 'in', token: 'SOL', amount: 2_000_000n }],
      counterparty: SENDER,
      fee: null,
    });
    expect(verdicts.has(sigOf('t10'))).toBe(false);
  });

  it(`reads at most ${String(READ_CONCURRENCY)} transactions at a time`, async () => {
    let running = 0;
    let most = 0;
    let started = 0;
    const releases: (() => void)[] = [];
    const watchers: { readonly count: number; readonly wake: () => void }[] = [];
    /** Resolves once `count` reads have started: waits on the code, never on time. */
    const startedAtLeast = (count: number) =>
      new Promise<void>((wake) => {
        if (started >= count) wake();
        else watchers.push({ count, wake });
      });
    const chain: ActivityChain = {
      signatures: () => Promise.resolve([]),
      transaction: () => {
        running += 1;
        started += 1;
        most = Math.max(most, running);
        for (const watcher of watchers) if (started >= watcher.count) watcher.wake();
        return new Promise((resolve) => {
          releases.push(() => {
            running -= 1;
            resolve({ kind: 'unreadable' });
          });
        });
      },
    };
    const done = readVerdicts(chain, createChainCaches(), many('c', 6, 100), {
      wallet: WALLET,
      others: [],
      inLedger: new Set(),
    });
    for (let count = READ_CONCURRENCY; count <= 6; count += 1) {
      await startedAtLeast(count);
      expect(running).toBe(READ_CONCURRENCY);
      releases.shift()?.();
    }
    while (releases.length > 0) releases.shift()?.();
    await done;
    expect(started).toBe(6);
    expect(most).toBe(READ_CONCURRENCY);
  });

  it('keeps a verdict for the next page without reading again', async () => {
    const caches = createChainCaches();
    const chain = fakeChain({}, new Map([[sigOf('a'), solReceive(1n)]]));
    const request = { wallet: WALLET, others: [], inLedger: new Set<string>() };
    await readVerdicts(chain, caches, [info('a', 2, 2)], request);
    await readVerdicts(chain, caches, [info('a', 2, 2)], request);
    expect(chain.calls.map((call) => call.target)).toEqual([sigOf('a')]);
  });

  it(`asks again for a transaction the node says it lacks, and counts it unreadable after ${String(ABSENT_TRIES)} tries`, async () => {
    const caches = createChainCaches();
    const chain = fakeChain({});
    const request = { wallet: WALLET, others: [], inLedger: new Set<string>() };
    const pages = [];
    for (let i = 0; i < ABSENT_TRIES; i += 1) {
      pages.push(await readVerdicts(chain, caches, [info('gone', 1, 1)], request));
    }
    // No verdict, so the merge stops before it and the next page asks again ...
    for (const verdicts of pages.slice(0, -1)) expect(verdicts.has(sigOf('gone'))).toBe(false);
    // ... until it has been asked for ABSENT_TRIES times.
    expect(pages.at(-1)?.get(sigOf('gone'))).toEqual({ kind: 'skip', reason: 'unreadable' });
    expect(chain.calls).toHaveLength(ABSENT_TRIES);
  });

  it('leaves no verdict for a read that failed, so the merge stops there', async () => {
    const chain: ActivityChain = {
      signatures: () => Promise.resolve([]),
      transaction: () => Promise.reject(new Error('unreachable')),
    };
    const verdicts = await readVerdicts(chain, createChainCaches(), [info('x', 1, 1)], {
      wallet: WALLET,
      others: [],
      inLedger: new Set(),
    });
    expect(verdicts.size).toBe(0);
  });

  it('marks a receive from one of the user’s other wallets as a move between them', async () => {
    const chain = fakeChain({}, new Map([[sigOf('home'), solReceive(3_000_000n)]]));
    const verdicts = await readVerdicts(chain, createChainCaches(), [info('home', 1, 1)], {
      wallet: WALLET,
      others: [SENDER],
      inLedger: new Set(),
    });
    expect(verdicts.get(sigOf('home'))).toMatchObject({
      kind: 'list',
      entryKind: 'between_wallets',
    });
  });
});
