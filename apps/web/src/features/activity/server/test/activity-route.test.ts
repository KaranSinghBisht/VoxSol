import {
  applyContactChange,
  createProposal,
  markLedgerFailed,
  recordLedgerEntry,
  verifiedContactChange,
  type Db,
  type NewLedgerEntry,
} from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
import type { SignatureInfo, TransactionRead } from '@/features/chain/server/server-history';
import { ActivityResponse } from '../../contract';
import {
  activityRoute,
  ACTIVITY_LIMITS,
  DAILY_PAGES,
  type ActivityRouteDeps,
} from '../activity-route';
import { encodeCursor } from '../cursor';
import type { CallLimiter } from '../rpc-limiter';
import { createChainCaches, sourceAccounts, type ActivityChain } from '../chain-reads';
import { liveActivityChain } from '../live-deps';
import { fakeChain, info, sigOf, transaction } from './fixtures';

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

/** An onboarded user with Mom in the book and a send to her in the ledger. */
async function userWithSend(db: Db) {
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
      address: MOM,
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
    const accounts = await sourceAccounts(wallet);
    const chain = fakeChain({
      [wallet]: [info('mine', 5, FUTURE)],
      [accounts.USDC]: [info('mine', 5, FUTURE)],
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
    const accounts = await sourceAccounts(alice.wallet);
    expect(chain.calls.map((call) => call.target).sort()).toEqual(Object.values(accounts).sort());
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
    const silent: ActivityChain = {
      signatures: () => {
        asked();
        return new Promise((_resolve, reject) => {
          pageSignal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        });
      },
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
      listed.push(...(next?.entries ?? []).map((entry) => entry.signature));
      if (next?.cursor === null || next === null) break;
      cursor = next.cursor;
    }
    expect(listed).toEqual([...receives.map((each) => each.signature), ...labels.map(sigOf)]);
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
      chain: { wallet: { after: sigOf('q3') }, USDC: 'end', USDT: 'end' },
    });
    expect(await page(route, alice.token, madeUp)).toMatchObject({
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
