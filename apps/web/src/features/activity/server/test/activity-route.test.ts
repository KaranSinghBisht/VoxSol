import {
  applyContactChange,
  createProposal,
  markLedgerFailed,
  recordLedgerEntry,
  verifiedContactChange,
  type Db,
  type NewLedgerEntry,
} from '@voxsol/db';
import type { Address } from '@solana/kit';
import { allowanceId, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { TOKENS } from '@voxsol/intents/tokens';
import type { RawAccount } from '@voxsol/solana/observe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  allowanceAddresses,
  SERVER_SCAN_IDS,
  type OwnAllowance,
} from '@/features/allowance/server/own-allowances';
import { rawAccount, swigConfig } from '@/features/allowance/test/helpers';
import {
  get,
  newPrivyUserId,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf, onboardedUser, throwawayWallet } from '@/server/test/support/test-wallet';
import {
  SIGNATURES_PER_CALL_MAX,
  type SignatureInfo,
  type TransactionRead,
} from '@/features/chain/server/server-history';
import { ActivityResponse } from '../../contract';
import {
  activityRoute,
  ACTIVITY_LIMITS,
  DAILY_PAGES,
  type ActivityRouteDeps,
} from '../activity-route';
import { decodeCursor, encodeCursor, type ChainPosition } from '../cursor';
import type { CallLimiter } from '../rpc-limiter';
import { createChainCaches, type ActivityChain } from '../chain-reads';
import { dbActivityStore, liveActivityChain } from '../live-deps';
import { PAGE_LIMIT } from '../load-activity';
import { accountsOf } from '../own-accounts';
import { fakeChain, info, lists, sigOf, transaction } from './fixtures';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const MOM = addressOf(41);
const STRANGER = addressOf(42);
const USDC = TOKENS.USDC.mint;
const SOL = TOKENS.SOL.mint;
/** Block times far after and before any test run, so the order never depends on today's date. */
const FUTURE = 4_102_444_800;
const PAST = 978_307_200;

/** Sets when each entry was recorded, in one owner transaction. */
async function setLedgerTimes(times: Readonly<Record<string, string>>): Promise<void> {
  await database.asOwner(async (sql) => {
    await sql`alter table voxsol.ledger_entries disable trigger ledger_check_transition`;
    for (const [signature, iso] of Object.entries(times)) {
      await sql`update voxsol.ledger_entries set created_at = ${iso} where signature = ${signature}`;
    }
    await sql`alter table voxsol.ledger_entries enable trigger ledger_check_transition`;
  });
}

/** An onboarded user with `to` (Mom, unless said) in the book and a send to them in the ledger. */
async function userWithSend(
  db: Db,
  to: (wallet: Address) => Promise<Address> | Address = () => MOM,
) {
  const wallet = await throwawayWallet();
  const privyUserId = newPrivyUserId();
  const user = await onboardedUser(db, privyUserId, wallet.address);
  const book = await applyContactChange(
    db,
    user.id,
    verifiedContactChange({
      changeNumber: 1,
      action: 'add',
      name: 'Mom',
      address: await to(wallet.address),
      bookHash: 'ab'.repeat(32),
      signer: wallet.address,
      signature: sigOf(`book:${user.id}`),
      signedAt: new Date(),
    }),
  );
  const mom = book.contacts[0];
  if (mom === undefined) throw new Error('fixture: no contact');
  const proposal = await createProposal(db, user.id, {
    source: 'app',
    intent: {
      type: 'send',
      contact: 'Mom',
      token: 'USDC',
      amount: { value: '1.5', unit: 'token' },
    },
    language: 'en',
    previewText: 'You send 1.5 USDC to Mom.',
    previewSpeech: null,
    bounds: {
      kind: 'send',
      inputMint: USDC,
      inputAmount: '1500000',
      contactId: mom.id,
      maxFeeLamports: '10000',
    },
    unsignedTransaction: 'AQID',
    rebuild: null,
  });
  return {
    wallet: wallet.address,
    user,
    proposalId: proposal.id,
    token: await privy.tokenFor(privyUserId),
  };
}

function sendEntry(
  label: string,
  proposalId: string | null,
  fields: Partial<NewLedgerEntry> = {},
): NewLedgerEntry {
  return {
    signature: sigOf(label),
    kind: 'send',
    proposalId,
    status: 'finalized',
    finalizedSlot: '312000000',
    feeLamports: '5000',
    valuation: { currency: 'INR', usdRate: '92.5' },
    movements: [
      { direction: 'out', mint: USDC, amount: '1500000', usdPrice: '1', fiatValue: '138.75' },
    ],
    ...fields,
  };
}

/** A USDC transfer of `amount` from `sender` to `wallet`'s token account. */
function usdcReceive(wallet: string, sender: string, amount: bigint): TransactionRead {
  return {
    kind: 'found',
    transaction: transaction({
      accounts: [sender, addressOf(43), addressOf(44)],
      preTokenBalances: [{ accountIndex: 1, mint: USDC, owner: sender, amount: 10_000_000n }],
      postTokenBalances: [
        { accountIndex: 1, mint: USDC, owner: sender, amount: 10_000_000n - amount },
        { accountIndex: 2, mint: USDC, owner: wallet, amount },
      ],
    }),
  };
}

/** Allowance `n` of this wallet as it is on chain: an account with the wallet as its root. */
async function onChain(
  main: Address,
  n: number,
  root = main,
): Promise<[OwnAllowance, Map<Address, RawAccount>]> {
  const allowance = await allowanceAddresses(main, n);
  const roles = [{ id: 0, authority: root, actions: [{ kind: 'all' as const }] }];
  const data = swigConfig(roles, { id: await allowanceId(main, n) });
  const account = rawAccount({ programOwner: SWIG_PROGRAM_ADDRESS, data });
  return [allowance, new Map([[allowance.config, account]])];
}

/** The AI pays `amount` USDC from the allowance to `to`: the main wallet isn't in it. */
function aiPays(allowance: OwnAllowance, to: string, amount: bigint): TransactionRead {
  const from = allowance.wallet;
  return {
    kind: 'found',
    transaction: transaction({
      accounts: [addressOf(45), allowance.config, addressOf(46), addressOf(47)],
      preTokenBalances: [{ accountIndex: 2, mint: USDC, owner: from, amount: 9_000_000n }],
      postTokenBalances: [
        { accountIndex: 2, mint: USDC, owner: from, amount: 9_000_000n - amount },
        { accountIndex: 3, mint: USDC, owner: to, amount },
      ],
    }),
  };
}

/** The main wallet moves `lamports` into the allowance. */
function movedIn(allowance: OwnAllowance, main: string, lamports: bigint): TransactionRead {
  return {
    kind: 'found',
    transaction: transaction({
      accounts: [main, allowance.config, allowance.wallet],
      preBalances: [90_000_000n, 1n, 1n],
      postBalances: [89_995_000n - lamports, 1n, 1n + lamports],
    }),
  };
}

/** A limiter that lets every call through at once, counting them: no timers in tests. */
function countingLimiter() {
  const counted = { calls: 0 };
  const limiter: CallLimiter = {
    run: (work) => {
      counted.calls += 1;
      return work();
    },
  };
  return { limiter, counted };
}

function routeWith(chain: ActivityChain, extra: Partial<ActivityRouteDeps> = {}) {
  const { limiter, counted } = countingLimiter();
  const route = activityRoute({
    chainFor: () => chain,
    caches: createChainCaches(),
    limiter,
    ...extra,
  });
  return { route, counted };
}

async function page(route: ReturnType<typeof activityRoute>, token: string, cursor?: string) {
  const path = cursor === undefined ? '/api/activity' : `/api/activity?cursor=${cursor}`;
  const [status, body, cache] = await read(
    await route(get(path, token), routeDeps(privy, database.app).deps),
  );
  return { status, body, cache, page: status === 200 ? ActivityResponse.parse(body) : null };
}

describe('GET /api/activity', () => {
  it('answers 401 without a token, and asks nothing of the chain', async () => {
    const chain = fakeChain({});
    const { route } = routeWith(chain);
    const { deps } = routeDeps(privy, database.app);
    expect(await read(await route(get('/api/activity'), deps))).toEqual([
      401,
      { error: 'unauthorized' },
      'no-store',
    ]);
    expect(chain.calls).toEqual([]);
  });

  it('lists the ledger and the chain together, newest first, each send to its contact', async () => {
    const { wallet, user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('to-mom', proposalId));
    // Failed as the send routes fail them: submitted first, then landed in slot 9, or never.
    const submitted = { status: 'submitted', finalizedSlot: null } as const;
    await recordLedgerEntry(database.app, user.id, sendEntry('landed-failed', null, submitted));
    await recordLedgerEntry(database.app, user.id, sendEntry('never-landed', null, submitted));
    await markLedgerFailed(database.app, user.id, sigOf('landed-failed'), '9');
    await markLedgerFailed(database.app, user.id, sigOf('never-landed'), null);
    await setLedgerTimes({
      [sigOf('to-mom')]: '2026-12-08T10:00:03.000Z',
      [sigOf('landed-failed')]: '2026-12-08T10:00:02.000Z',
      [sigOf('never-landed')]: '2026-12-08T10:00:01.000Z',
    });
    const chain = fakeChain(
      { [wallet]: [info('new-in', 900, FUTURE), info('old-in', 1, PAST)] },
      new Map([
        [sigOf('new-in'), usdcReceive(wallet, STRANGER, 2_000_000n)],
        [sigOf('old-in'), usdcReceive(wallet, MOM, 3n)],
      ]),
    );
    const { page: listed, cache } = await page(routeWith(chain).route, token);
    expect(cache).toBe('no-store');
    expect(listed?.chain).toBe('ok');
    expect(listed?.cursor).toBeNull();
    expect(
      listed?.entries.map((entry) => [entry.signature, entry.kind, entry.status, entry.failure]),
    ).toEqual([
      [sigOf('new-in'), 'receive', 'finalized', null],
      [sigOf('to-mom'), 'send', 'finalized', null],
      [sigOf('landed-failed'), 'send', 'failed', 'landed'],
      [sigOf('never-landed'), 'send', 'failed', 'never_landed'],
      [sigOf('old-in'), 'receive', 'finalized', null],
    ]);
    const [received, toMom] = listed?.entries ?? [];
    expect(toMom).toMatchObject({
      counterparty: MOM,
      currency: 'INR',
      feeLamports: '5000',
      legs: [{ direction: 'out', token: 'USDC', amount: '1500000', valueThen: '138.75' }],
    });
    expect(received).toMatchObject({ counterparty: STRANGER, currency: null, feeLamports: null });
    expect(received?.legs).toEqual([
      { direction: 'in', token: 'USDC', amount: '2000000', valueThen: null },
    ]);
  });

  it('never lists the other leg of a ledger entry twice, and never reads it from the chain', async () => {
    const { wallet, user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('mine', proposalId));
    const own = await accountsOf(wallet, []);
    const chain = fakeChain({
      [wallet]: [info('mine', 5, FUTURE)],
      [String(own.lists.USDC)]: [info('mine', 5, FUTURE)],
    });
    const { page: listed } = await page(routeWith(chain).route, token);
    expect(listed?.entries.map((entry) => entry.signature)).toEqual([sigOf('mine')]);
    expect(listed?.entries[0]?.source).toBe('ledger');
    expect(chain.calls.filter((call) => call.method === 'transaction')).toEqual([]);
  });

  it("reads only the signed-in user's own wallet: no parameter can name another", async () => {
    const alice = await userWithSend(database.app);
    const bob = await userWithSend(database.app);
    await recordLedgerEntry(database.app, bob.user.id, sendEntry('bobs', bob.proposalId));
    const chain = fakeChain({});
    const { route } = routeWith(chain);
    const { deps } = routeDeps(privy, database.app);
    for (const query of [
      `?address=${bob.wallet}`,
      `?wallet=${bob.wallet}`,
      `?cursor=x&cursor=y`,
      '?cursor=%%%',
    ]) {
      const [status, body] = await read(
        await route(get(`/api/activity${query}`, alice.token), deps),
      );
      expect([status, body]).toEqual([400, { error: 'invalid_request' }]);
    }
    const { page: listed } = await page(route, alice.token);
    expect(listed?.entries).toEqual([]);
    const { lists: hers } = await accountsOf(alice.wallet, []);
    const [looked, ...histories] = chain.calls.map((call) => call.target);
    expect(histories.sort()).toEqual([hers.wallet, hers.USDC, hers.USDT].sort());
    // Her allowances are looked for at addresses worked out from her wallet alone.
    const ids = Array.from({ length: SERVER_SCAN_IDS }, (_, n) =>
      allowanceAddresses(alice.wallet, n),
    );
    expect(looked).toBe((await Promise.all(ids)).map(({ config }) => config).join(' '));
  });

  it('answers a first look from the ledger alone, reading no history', async () => {
    const { wallet, user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('quick', proposalId));
    const chain = fakeChain({ [wallet]: [info('not-read', 10, FUTURE)] });
    const { route } = routeWith(chain);
    const { deps } = routeDeps(privy, database.app);
    const [status, body] = await read(await route(get('/api/activity?only=ledger', token), deps));
    expect(status).toBe(200);
    expect(ActivityResponse.parse(body)).toMatchObject({
      entries: [{ signature: sigOf('quick'), kind: 'send', counterparty: MOM }],
      cursor: null,
      chain: 'later',
    });
    expect(chain.calls.map(({ method }) => method)).toEqual(['accounts']);
  });

  it('takes no page from the budget for a first look, and never one with a cursor', async () => {
    const { token } = await userWithSend(database.app);
    const { route } = routeWith(fakeChain({}));
    const { deps } = routeDeps(privy, database.app);
    const ask = async (query: string) =>
      (await route(get(`/api/activity${query}`, token), deps)).status;
    for (let n = 0; n <= ACTIVITY_LIMITS.burst; n += 1) {
      expect(await ask('?only=ledger')).toBe(200);
    }
    expect(await ask('')).toBe(200);
    expect(await ask('?only=ledger&cursor=abc')).toBe(400);
    expect(await ask('?only=chain')).toBe(400);
  });

  it('calls money moved into your own allowance that in a first look too', async () => {
    let allowance!: OwnAllowance;
    let accounts!: Map<Address, RawAccount>;
    const { user, proposalId, token } = await userWithSend(database.app, async (main) => {
      [allowance, accounts] = await onChain(main, 1);
      return allowance.wallet;
    });
    await recordLedgerEntry(database.app, user.id, sendEntry('topped-up', proposalId));
    const { route } = routeWith(fakeChain({}, new Map(), accounts));
    const { deps } = routeDeps(privy, database.app);
    const [, body] = await read(await route(get('/api/activity?only=ledger', token), deps));
    expect(ActivityResponse.parse(body).entries).toMatchObject([
      { signature: sigOf('topped-up'), kind: 'between_wallets', counterparty: null },
    ]);
  });

  it('refuses a cursor not in its shape', async () => {
    const { token } = await userWithSend(database.app);
    const garbage = Buffer.from('{"v":1,"wallet":"x"}').toString('base64url');
    const { status, body } = await page(routeWith(fakeChain({})).route, token, garbage);
    expect([status, body]).toEqual([400, { error: 'invalid_request' }]);
  });

  it('shows the ledger, with a notice, when the chain does not answer in time', async () => {
    const { user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('still-shown', proposalId));
    let asked!: () => void;
    const chainAsked = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const deadline = new AbortController();
    let pageSignal: AbortSignal | null = null;
    const noAnswer = () => {
      asked();
      return new Promise<never>((_resolve, reject) => {
        pageSignal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    };
    const silent: ActivityChain = {
      accounts: noAnswer,
      signatures: noAnswer,
      transaction: () => Promise.reject(new Error('not asked')),
    };
    const route = activityRoute({
      chainFor: (_env, signal) => {
        pageSignal = signal;
        return silent;
      },
      chainDeadline: () => deadline.signal,
      caches: createChainCaches(),
      limiter: countingLimiter().limiter,
    });
    const answer = page(route, token);
    await chainAsked;
    deadline.abort();
    const { page: listed } = await answer;
    expect(listed?.chain).toBe('unavailable');
    expect(listed?.entries.map((entry) => entry.signature)).toEqual([sigOf('still-shown')]);
    expect(listed?.cursor).toBeNull();
  });

  it('tells the operator when the chain gave a page nothing', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const down = () => Promise.reject(new Error('the provider is down'));
    const chain = fakeChain({ [wallet]: [info('unseen', 10, FUTURE)] });
    for (const broken of [{ accounts: down }, { signatures: down }]) {
      const { deps, log } = routeDeps(privy, database.app);
      await routeWith({ ...chain, ...broken }).route(get('/api/activity', token), deps);
      expect(log.mock.calls.map(([event]) => event)).toEqual(['activity.chain_unavailable']);
    }
  });

  it('shows the ledger, with a notice, when the server has no usable RPC key', async () => {
    const { user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('keyless', proposalId));
    const log = vi.fn();
    const route = activityRoute({
      chainFor: (_env, signal) => liveActivityChain({}, signal, log),
      caches: createChainCaches(),
      limiter: countingLimiter().limiter,
    });
    const { page: listed } = await page(route, token);
    expect(listed?.chain).toBe('unavailable');
    expect(listed?.entries.map((entry) => entry.signature)).toEqual([sigOf('keyless')]);
  });

  it('pages with the cursor through the ledger and the chain, each entry once', async () => {
    const { wallet, user, token } = await userWithSend(database.app);
    const labels = Array.from({ length: 25 }, (_, i) => `p${String(i)}`);
    const times: Record<string, string> = {};
    for (const [i, label] of labels.entries()) {
      await recordLedgerEntry(database.app, user.id, sendEntry(label, null));
      times[sigOf(label)] = new Date(Date.UTC(2026, 11, 8, 10, 0, 59 - i)).toISOString();
    }
    await setLedgerTimes(times);
    const receives: SignatureInfo[] = Array.from({ length: 30 }, (_, i) =>
      info(`r${String(i)}`, 1000 - i, FUTURE - i),
    );
    const reads = new Map(
      receives.map((each) => [each.signature, usdcReceive(wallet, STRANGER, 5_000_000n)]),
    );
    const allow = () => ({ ok: true as const });
    const { route } = routeWith(fakeChain({ [wallet]: receives }, reads), {
      budget: allow,
      dailyBudget: allow,
    });
    const listed: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 20; pages += 1) {
      const { page: next } = await page(route, token, cursor);
      // A page that has read its share says nothing went wrong, because nothing did.
      expect(next?.chain).toBe('ok');
      listed.push(...(next?.entries ?? []).map((entry) => entry.signature));
      if (next?.cursor === null || next === null) break;
      cursor = next.cursor;
    }
    expect(listed).toEqual([...receives.map((each) => each.signature), ...labels.map(sigOf)]);
  });

  it('goes on after a whole page of the ledger, and says all along that a block was too full to list', async () => {
    const { wallet, user, token } = await userWithSend(database.app);
    const labels = Array.from({ length: PAGE_LIMIT + 1 }, (_, i) => `full${String(i)}`);
    const times: Record<string, string> = {};
    for (const [i, label] of labels.entries()) {
      await recordLedgerEntry(database.app, user.id, sendEntry(label, null));
      times[sigOf(label)] = new Date(Date.UTC(2026, 11, 8, 10, 0, 59 - i)).toISOString();
    }
    await setLedgerTimes(times);
    const crowded = Array.from({ length: SIGNATURES_PER_CALL_MAX }, (_, i) =>
      info(`crowd${String(i)}`, 900, PAST),
    );
    const { route } = routeWith(fakeChain({ [wallet]: crowded }));
    const { page: first } = await page(route, token);
    expect(first?.chain).toBe('cut');
    expect(first?.entries).toHaveLength(PAGE_LIMIT);
    const { page: second } = await page(route, token, first?.cursor ?? undefined);
    expect(second?.chain).toBe('cut');
    expect(second?.cursor).toBeNull();
    const listed = [...(first?.entries ?? []), ...(second?.entries ?? [])];
    expect(listed.map((entry) => entry.signature)).toEqual(labels.map(sigOf));
  });

  it('lists everything of a user whose six lists are all full', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const opened = await Promise.all([2, 5, 9].map((n) => onChain(wallet, n)));
    const newest = [...opened].reverse().map(([allowance]) => allowance);
    const { lists: accounts } = await accountsOf(wallet, newest);
    // 30 in each list, in turn: more in all than a page asks the ledger about for one list.
    const history = new Map<string, SignatureInfo[]>();
    const reads = new Map<string, TransactionRead>();
    for (const [offset, account] of Object.values(accounts).entries()) {
      const allowance = newest.find(({ config }) => config === account);
      const list = Array.from({ length: 30 }, (_, i) => {
        const at = 6 * i + offset;
        return info(`six${String(at)}`, 5_000 - at, FUTURE - at);
      });
      history.set(String(account), list);
      const one =
        allowance === undefined
          ? usdcReceive(wallet, STRANGER, 5_000_000n)
          : aiPays(allowance, MOM, 1_000_000n);
      for (const { signature } of list) reads.set(signature, one);
    }
    const allow = () => ({ ok: true as const });
    const chain = fakeChain(
      Object.fromEntries(history),
      reads,
      new Map(opened.flatMap(([, found]) => [...found])),
    );
    const { route } = routeWith(chain, { budget: allow, dailyBudget: allow });
    const listed: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 40; pages += 1) {
      const { page: next } = await page(route, token, cursor);
      expect(next?.chain).toBe('ok');
      listed.push(...(next?.entries ?? []).map((entry) => entry.signature));
      if (next === null || next.cursor === null) break;
      cursor = next.cursor;
    }
    expect(listed).toEqual(Array.from({ length: 180 }, (_, i) => sigOf(`six${String(i)}`)));
  });

  it('asks the ledger about more signatures than one lookup takes', async () => {
    const { user } = await userWithSend(database.app);
    for (const label of ['first', 'last']) {
      await recordLedgerEntry(database.app, user.id, sendEntry(label, null));
    }
    const between = Array.from({ length: 1_500 }, (_, i) => sigOf(`between${String(i)}`));
    const store = dbActivityStore(database.app, user.id);
    const found = await store.ledgerSignaturesAmong([sigOf('first'), ...between, sigOf('last')]);
    expect(found).toEqual([sigOf('first'), sigOf('last')]);
    expect(await store.ledgerSignaturesAmong([])).toEqual([]);
  });

  it('says a read failed partway, and goes on from there', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const receives = [info('late', 1002, FUTURE), info('early', 1001, FUTURE - 1)];
    const reads = new Map([[sigOf('late'), usdcReceive(wallet, STRANGER, 5_000_000n)]]);
    const { route } = routeWith(fakeChain({ [wallet]: receives }, reads));
    const { page: first } = await page(route, token);
    expect(first?.chain).toBe('incomplete');
    expect(first?.entries.map((entry) => entry.signature)).toEqual([sigOf('late')]);
    // Back again, the same read is asked for from where the first page stopped.
    reads.set(sigOf('early'), usdcReceive(wallet, STRANGER, 5_000_000n));
    const { page: second } = await page(route, token, first?.cursor ?? undefined);
    expect(second?.chain).toBe('ok');
    expect(second?.entries.map((entry) => entry.signature)).toEqual([sigOf('early')]);
  });

  it('refuses with rate_limited past either page budget, before reading anything', async () => {
    const { token } = await userWithSend(database.app);
    const spent = () => ({ ok: false as const, retryAfterSeconds: 5 });
    for (const budgets of [{ budget: spent }, { dailyBudget: spent }]) {
      const chain = fakeChain({});
      const { status, body } = await page(routeWith(chain, budgets).route, token);
      expect([status, body]).toEqual([429, { error: 'rate_limited' }]);
      expect(chain.calls).toEqual([]);
    }
    expect(ACTIVITY_LIMITS.burst).toBe(3);
    expect(DAILY_PAGES).toBe(200);
  });

  it('takes only a cursor this server handed this user, and calls each provider read through the limiter', async () => {
    const alice = await userWithSend(database.app);
    const bob = await userWithSend(database.app);
    const receives = Array.from({ length: 30 }, (_, i) =>
      info(`q${String(i)}`, 900 - i, FUTURE - i),
    );
    const reads = new Map(
      receives.map((each) => [each.signature, usdcReceive(alice.wallet, STRANGER, 5_000_000n)]),
    );
    const chain = fakeChain({ [alice.wallet]: receives }, reads);
    const { route, counted } = routeWith(chain);
    const first = await page(route, alice.token);
    const handed = first.page?.cursor;
    if (handed === null || handed === undefined) throw new Error('expected a cursor');
    expect(counted.calls).toBe(chain.calls.length);
    expect((await page(route, alice.token, handed)).status).toBe(200);
    // Bob can't use Alice's cursor, and a well-formed one nobody was handed is refused too.
    expect(await page(route, bob.token, handed)).toMatchObject({
      status: 410,
      body: { error: 'cursor_expired' },
    });
    const madeUp = encodeCursor({
      ledger: 'end',
      chain: lists<ChainPosition>({ wallet: { after: sigOf('q3') } }, 'end'),
      allowances: [],
    });
    expect(await page(route, alice.token, madeUp)).toMatchObject({
      status: 410,
      body: { error: 'cursor_expired' },
    });
  });

  it('refuses a cursor handed out before the AI allowance was listed, so the list starts again', async () => {
    const { token } = await userWithSend(database.app);
    const older = { v: 1, ledger: 'end', chain: { wallet: 'start', USDC: 'end', USDT: 'end' } };
    const cursor = Buffer.from(JSON.stringify(older)).toString('base64url');
    expect(await page(routeWith(fakeChain({})).route, token, cursor)).toMatchObject({
      status: 410,
      body: { error: 'cursor_expired' },
    });
  });

  it('refuses a user who has not completed first use', async () => {
    const privyUserId = newPrivyUserId();
    const { status, body } = await page(
      routeWith(fakeChain({})).route,
      await privy.tokenFor(privyUserId),
    );
    expect([status, body]).toEqual([403, { error: 'onboarding_required' }]);
  });

  it('keeps SOL legs in SOL and values only what the ledger stored', async () => {
    const { user, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, {
      signature: sigOf('swap'),
      kind: 'swap',
      proposalId: null,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: null,
      movements: [
        { direction: 'out', mint: SOL, amount: '500000000', usdPrice: null, fiatValue: null },
        { direction: 'in', mint: USDC, amount: '71185000', usdPrice: null, fiatValue: null },
      ],
    });
    const { page: listed } = await page(routeWith(fakeChain({})).route, token);
    expect(listed?.entries[0]).toMatchObject({
      kind: 'swap',
      status: 'submitted',
      counterparty: null,
      currency: null,
      legs: [
        { direction: 'out', token: 'SOL', amount: '500000000', valueThen: null },
        { direction: 'in', token: 'USDC', amount: '71185000', valueThen: null },
      ],
    });
  });
});

describe('GET /api/activity with an AI allowance', () => {
  it('lists what the AI spent, found in the allowance’s own history, and the move into it', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const [allowance, accounts] = await onChain(wallet, 0);
    const chain = fakeChain(
      {
        [wallet]: [info('setup', 10, PAST)],
        [allowance.config]: [info('ai-paid', 20, FUTURE), info('setup', 10, PAST)],
      },
      new Map([
        [sigOf('ai-paid'), aiPays(allowance, MOM, 2_000_000n)],
        [sigOf('setup'), movedIn(allowance, wallet, 30_000_000n)],
      ]),
      accounts,
    );
    const { page: listed } = await page(routeWith(chain).route, token);
    expect(listed?.chain).toBe('ok');
    expect(listed?.entries).toMatchObject([
      {
        signature: sigOf('ai-paid'),
        kind: 'allowance_send',
        legs: [{ direction: 'out', token: 'USDC', amount: '2000000', valueThen: null }],
        counterparty: MOM,
        feeLamports: null,
      },
      {
        signature: sigOf('setup'),
        kind: 'between_wallets',
        legs: [{ direction: 'out', token: 'SOL', amount: '30000000', valueThen: null }],
        counterparty: null,
        feeLamports: '5000',
      },
    ]);
    // In both histories, read from the chain once.
    const reads = chain.calls.filter((call) => call.method === 'transaction');
    expect(reads.map((call) => call.target)).toEqual([sigOf('ai-paid'), sigOf('setup')]);
  });

  it('lists a send the user made to their own allowance as a move, naming no stranger', async () => {
    const own = async (main: Address) => (await allowanceAddresses(main, 0)).wallet;
    const { wallet, user, proposalId, token } = await userWithSend(database.app, own);
    await recordLedgerEntry(database.app, user.id, sendEntry('topped-up', proposalId));
    const [, accounts] = await onChain(wallet, 0);
    const { page: listed } = await page(routeWith(fakeChain({}, new Map(), accounts)).route, token);
    expect(listed?.entries).toMatchObject([
      { signature: sigOf('topped-up'), kind: 'between_wallets', counterparty: null },
    ]);
  });

  it('leaves out an allowance account that has another wallet at its root', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const [planted, accounts] = await onChain(wallet, 0, STRANGER);
    const chain = fakeChain(
      {
        [wallet]: [info('sent', 10, FUTURE)],
        [planted.config]: [info('not-mine', 20, FUTURE)],
      },
      new Map([[sigOf('sent'), movedIn(planted, wallet, 30_000_000n)]]),
      accounts,
    );
    const { page: listed } = await page(routeWith(chain).route, token);
    expect(chain.calls.map((call) => call.target)).not.toContain(planted.config);
    expect(listed?.entries).toMatchObject([
      { signature: sigOf('sent'), kind: 'outside', counterparty: planted.wallet },
    ]);
  });

  it('looks for allowances once a listing, and pages through their history from the cursor', async () => {
    const { wallet, token } = await userWithSend(database.app);
    const [allowance, accounts] = await onChain(wallet, 7);
    const paid = Array.from({ length: 30 }, (_, i) =>
      info(`paid${String(i)}`, 500 - i, FUTURE - i),
    );
    const chain = fakeChain(
      { [allowance.config]: paid },
      new Map(paid.map((each) => [each.signature, aiPays(allowance, MOM, 1_000_000n)])),
      accounts,
    );
    const { route } = routeWith(chain, {
      budget: () => ({ ok: true }),
      dailyBudget: () => ({ ok: true }),
    });
    const listed: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 20; pages += 1) {
      const { page: next } = await page(route, token, cursor);
      listed.push(...(next?.entries ?? []).map((entry) => entry.signature));
      if (next === null || next.cursor === null) break;
      expect(decodeCursor(next.cursor)?.allowances).toEqual([7]);
      cursor = next.cursor;
    }
    expect(listed).toEqual(paid.map((each) => each.signature));
    expect(chain.calls.filter((call) => call.method === 'accounts')).toHaveLength(1);
  });

  it('shows the ledger alone when it can’t tell which allowances are the user’s', async () => {
    const { wallet, user, proposalId, token } = await userWithSend(database.app);
    await recordLedgerEntry(database.app, user.id, sendEntry('still-there', proposalId));
    // A move into the allowance would otherwise be listed as money that left the user.
    const chain: ActivityChain = {
      ...fakeChain({ [wallet]: [info('setup', 10, FUTURE)] }),
      accounts: () => Promise.reject(new Error('the provider is down')),
    };
    const { page: listed } = await page(routeWith(chain).route, token);
    expect(listed?.chain).toBe('unavailable');
    expect(listed?.entries.map((entry) => entry.signature)).toEqual([sigOf('still-there')]);
  });
});
