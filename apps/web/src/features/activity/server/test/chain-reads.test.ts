import { describe, expect, it } from 'vitest';
import {
  SIGNATURES_PER_CALL_MAX,
  type SignatureInfo,
  type TransactionRead,
} from '@/features/chain/server/server-history';
import { allowanceAddresses } from '@/features/allowance/server/own-allowances';
import { addressOf } from '@/server/test/support/test-wallet';
import {
  ABSENT_TRIES,
  createChainCaches,
  readBuffers,
  readVerdicts,
  READ_CONCURRENCY,
  signaturesByAge,
  SIGNATURES_PER_SOURCE,
  TRANSACTION_READS_PER_PAGE,
  type ActivityChain,
} from '../chain-reads';
import { FIRST_PAGE, type ChainPosition, type ChainPositions } from '../cursor';
import type { SourceBuffer } from '../merge';
import { accountsOf, type OwnAccounts } from '../own-accounts';
import { fakeChain, info, lists, sigOf, transaction } from './fixtures';

const WALLET = addressOf(1);
const SENDER = addressOf(2);
const POSITIONS = FIRST_PAGE.chain as ChainPositions;
/** A user with no AI allowance. */
const OWN = await accountsOf(WALLET, []);
const REQUEST = { own: OWN, inLedger: new Set<string>(), swaps: new Set<string>() };
const FINISHED: SourceBuffer<SignatureInfo> = { items: [], exhausted: true };
/** Only signatures and transactions are asked for here. */
const NO_ACCOUNTS: ActivityChain['accounts'] = () => Promise.reject(new Error('not asked'));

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
    const accounts = OWN.lists;
    expect(accounts.wallet).toBe(WALLET);
    expect(new Set([accounts.wallet, accounts.USDC, accounts.USDT]).size).toBe(3);
    const chain = fakeChain({ [WALLET]: many('w', 40, 500) });
    const positions = lists<ChainPosition>(
      { wallet: 'start', USDC: { after: sigOf('u') }, allowance1: 'start' },
      'end',
    );
    // The last position is an allowance this user doesn't have: nothing is asked for it.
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
    for (const source of ['USDC', 'USDT', 'allowance1'] as const) {
      expect(buffers[source]).toEqual(FINISHED);
    }
  });

  it('reads the history of the three newest allowances, each by its own config account', async () => {
    const allowances = await Promise.all([4, 2, 1, 0].map((n) => allowanceAddresses(WALLET, n)));
    const own = await accountsOf(WALLET, allowances);
    const configs = allowances.map(({ config }) => config);
    const chain = fakeChain({ [String(configs[1])]: [info('paid', 9, 9)] });
    const buffers = await readBuffers(chain, createChainCaches(), own.lists, POSITIONS);
    expect(chain.calls.map((call) => call.target)).toEqual([
      WALLET,
      own.lists.USDC,
      own.lists.USDT,
      ...configs.slice(0, 3),
    ]);
    expect(buffers.allowance2.items.map((item) => item.signature)).toEqual([sigOf('paid')]);
  });

  it('reads a list again whole when one block fills the first read, and only then', async () => {
    const accounts = OWN.lists;
    const busy = Array.from({ length: 30 }, (_, i) => info(`b${String(i)}`, 700, 700));
    const chain = fakeChain({ [WALLET]: [...busy, info('older', 600, 600)] });
    const buffers = await readBuffers(chain, createChainCaches(), accounts, POSITIONS);
    expect(chain.calls.filter((call) => call.target === WALLET).map((call) => call.page)).toEqual([
      { before: null, limit: SIGNATURES_PER_SOURCE },
      { before: null, limit: SIGNATURES_PER_CALL_MAX },
    ]);
    expect(buffers.wallet.items).toHaveLength(31);
    expect(buffers.wallet.exhausted).toBe(true);
    // A full read that spans more than one block is enough as it is, if only by its newest or oldest.
    const oneNewer = [info('newer', 701, 701), ...busy];
    const oneOlder = [...busy.slice(0, SIGNATURES_PER_SOURCE - 1), info('older', 600, 600)];
    for (const list of [many('m', 30, 900), oneNewer, oneOlder]) {
      const mixed = fakeChain({ [WALLET]: list });
      await readBuffers(mixed, createChainCaches(), accounts, POSITIONS);
      expect(mixed.calls.filter((call) => call.target === WALLET)).toHaveLength(1);
    }
  });

  it('keeps a list for a few seconds, so a reload asks again only once it is stale', async () => {
    let now = 0;
    const caches = createChainCaches(() => now);
    const accounts = OWN.lists;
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
    const { verdicts, failed } = await readVerdicts(
      chain,
      createChainCaches(),
      signaturesByAge(lists({ wallet: { items: infos, exhausted: true } }, FINISHED)),
      { own: OWN, inLedger: new Set([sigOf('ledger')]), swaps: new Set<string>() },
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
    // The rest are the next page's to read, which is no failure.
    expect(failed).toBe(false);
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
      accounts: NO_ACCOUNTS,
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
    const done = readVerdicts(chain, createChainCaches(), many('c', 6, 100), REQUEST);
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
    await readVerdicts(chain, caches, [info('a', 2, 2)], REQUEST);
    await readVerdicts(chain, caches, [info('a', 2, 2)], REQUEST);
    expect(chain.calls.map((call) => call.target)).toEqual([sigOf('a')]);
  });

  it('asks again once the user has a new allowance: what looked like money leaving may be theirs', async () => {
    const caches = createChainCaches();
    const allowance = await allowanceAddresses(WALLET, 0);
    const intoAllowance: TransactionRead = {
      kind: 'found',
      transaction: transaction({
        accounts: [WALLET, allowance.wallet],
        preBalances: [10_000_000n, 0n],
        postBalances: [7_995_000n, 2_000_000n],
      }),
    };
    const chain = fakeChain({}, new Map([[sigOf('setup'), intoAllowance]]));
    const kindFor = async (own: OwnAccounts) => {
      const { verdicts } = await readVerdicts(chain, caches, [info('setup', 2, 2)], {
        own,
        inLedger: new Set(),
        swaps: new Set<string>(),
      });
      const verdict = verdicts.get(sigOf('setup'));
      return verdict?.kind === 'list' ? verdict.entryKind : null;
    };
    expect(await kindFor(OWN)).toBe('outside');
    expect(await kindFor(await accountsOf(WALLET, [allowance]))).toBe('between_wallets');
  });

  it('takes a transaction for the user’s swap only by a signature of theirs in it', async () => {
    const leaving = (signatures: readonly string[]): TransactionRead => ({
      kind: 'found',
      transaction: transaction({
        accounts: [WALLET, SENDER],
        signerCount: signatures.length,
        signatures,
        preBalances: [10_000_000n, 0n],
        postBalances: [7_995_000n, 2_000_000n],
      }),
    });
    const chain = fakeChain(
      {},
      new Map([
        [sigOf('own'), leaving([sigOf('own')])],
        [sigOf('sponsor'), leaving([sigOf('sponsor'), sigOf('mine')])],
        [sigOf('drain'), leaving([sigOf('drain'), sigOf('else')])],
        [sigOf('gift'), solReceive(1_000n)],
      ]),
    );
    const infos = ['own', 'sponsor', 'drain', 'gift'].map((label, i) => info(label, 9 - i, 9 - i));
    const swaps = new Set(['own', 'mine', 'gift'].map(sigOf));
    const { verdicts } = await readVerdicts(chain, createChainCaches(), infos, {
      ...REQUEST,
      swaps,
    });
    const listed = infos.map(({ signature }) => {
      const verdict = verdicts.get(signature);
      return verdict?.kind === 'list' ? [verdict.entryKind, verdict.counterparty] : null;
    });
    expect(listed).toEqual([
      ['swap', null],
      ['swap', null],
      ['outside', SENDER],
      ['receive', SENDER],
    ]);
  });

  it(`asks again for a transaction the node says it lacks, and counts it unreadable after ${String(ABSENT_TRIES)} tries`, async () => {
    const caches = createChainCaches();
    const chain = fakeChain({});
    const pages = [];
    for (let i = 0; i < ABSENT_TRIES; i += 1) {
      pages.push(await readVerdicts(chain, caches, [info('gone', 1, 1)], REQUEST));
    }
    // No verdict, so the merge stops before it and the next page asks again ...
    for (const { verdicts, failed } of pages.slice(0, -1)) {
      expect(verdicts.has(sigOf('gone'))).toBe(false);
      expect(failed).toBe(true);
    }
    // ... until it has been asked for ABSENT_TRIES times.
    expect(pages.at(-1)).toEqual({
      verdicts: new Map([[sigOf('gone'), { kind: 'skip', reason: 'unreadable' }]]),
      failed: false,
    });
    expect(chain.calls).toHaveLength(ABSENT_TRIES);

    // A reload doesn't stop at it again. It is still asked for, and listed once the node has it.
    const reload = await readVerdicts(chain, caches, [info('gone', 1, 1)], REQUEST);
    expect(reload).toEqual(pages.at(-1));
    const caughtUp = fakeChain({}, new Map([[sigOf('gone'), solReceive(1n)]]));
    const listed = await readVerdicts(caughtUp, caches, [info('gone', 1, 1)], REQUEST);
    expect(listed.verdicts.get(sigOf('gone'))?.kind).toBe('list');
  });

  it('forgets the one it was asked for longest ago, not the first it ever counted', async () => {
    const caches = createChainCaches();
    await readVerdicts(fakeChain({}), caches, [info('gone', 1, 1)], REQUEST);
    for (let i = 0; i < 4_999; i += 1) caches.absences.set(`later ${String(i)}`, 1);
    await readVerdicts(fakeChain({}), caches, [info('gone', 1, 1)], REQUEST);
    await readVerdicts(fakeChain({}), caches, [info('another', 1, 1)], REQUEST);
    expect(caches.absences.has('later 0')).toBe(false);
    expect([...caches.absences.values()].filter((tries) => tries === 2)).toHaveLength(1);
  });

  it('remembers how often for the last 5,000 such transactions, and forgets the oldest', async () => {
    const caches = createChainCaches();
    for (let i = 0; i < 5_000; i += 1) caches.absences.set(`earlier ${String(i)}`, 1);
    await readVerdicts(fakeChain({}), caches, [info('gone', 1, 1)], REQUEST);
    expect(caches.absences.size).toBe(5_000);
    expect(caches.absences.has('earlier 0')).toBe(false);
    expect(caches.absences.has('earlier 1')).toBe(true);
  });

  it('leaves no verdict for a read that failed, however often it does, so the merge stops there', async () => {
    const caches = createChainCaches();
    const chain: ActivityChain = {
      accounts: NO_ACCOUNTS,
      signatures: () => Promise.resolve([]),
      transaction: () => Promise.reject(new Error('unreachable')),
    };
    // Only the node saying it lacks one counts towards giving it up: an outage doesn't.
    for (let i = 0; i <= ABSENT_TRIES; i += 1) {
      expect(await readVerdicts(chain, caches, [info('x', 1, 1)], REQUEST)).toEqual({
        verdicts: new Map(),
        failed: true,
      });
    }
  });
});
