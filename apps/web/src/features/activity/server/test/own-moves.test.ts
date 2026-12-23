import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { allowanceAddresses } from '@/features/allowance/server/own-allowances';
import type { HistoryTransaction, TokenBalance } from '@/features/chain/server/server-history';
import { addressOf } from '@/server/test/support/test-wallet';
import { accountsOf } from '../own-accounts';
import { classifyForUser } from '../own-moves';
import { classifyTransaction } from '../receives';
import { transaction } from './fixtures';

/**
 * What an AI allowance's transactions are to the user who owns it. The five
 * ordinary ones have the balances of a real allowance's transactions on
 * mainnet, read on 24 Dec 2026 to the last lamport, with made-up addresses.
 */

const MINTS = { SOL: TOKENS.SOL.mint, USDC: TOKENS.USDC.mint, USDT: TOKENS.USDT.mint };
const MAIN = addressOf(1);
const AI_KEY = addressOf(2);
const MOM = addressOf(3);
const THIEF = addressOf(4);
const MAIN_USDC = addressOf(11);
const MOM_USDC = addressOf(13);
const THIEF_USDC = addressOf(14);
const POOL = addressOf(5);
const POOL_SOL = addressOf(15);
const POOL_USDC = addressOf(16);
const OTHER_MINT = addressOf(99);

const ALLOWANCE = await allowanceAddresses(MAIN, 0);
const SECOND = await allowanceAddresses(MAIN, 1);
const OWN = await accountsOf(MAIN, [ALLOWANCE]);
const OWN_BOTH = await accountsOf(MAIN, [SECOND, ALLOWANCE]);
const { config, wallet: AI_WALLET } = ALLOWANCE;
const [AI_SOL = '', AI_USDC = '', AI_USDT = ''] = ALLOWANCE.tokenAccounts;

/** One account in a transaction: how its lamports moved, and its tokens before and after. */
interface Moved {
  readonly account: string;
  readonly lamports?: bigint;
  readonly token?: {
    readonly mint: string;
    readonly owner: string | null;
    /** Null for an account opened or closed in this transaction. */
    readonly before: bigint | null;
    readonly after: bigint | null;
  };
}

const START = 1_000_000_000n;

/** A finalized transaction over these accounts, the first of them paying the fee. */
function tx(moved: readonly Moved[], fields: Partial<Omit<HistoryTransaction, 'accounts'>> = {}) {
  const side = (which: 'before' | 'after') =>
    moved.flatMap(({ token }, accountIndex): TokenBalance[] => {
      const amount = token?.[which] ?? null;
      if (token === undefined || amount === null) return [];
      return [{ accountIndex, mint: token.mint, owner: token.owner, amount }];
    });
  return transaction({
    accounts: moved.map(({ account }) => account),
    preBalances: moved.map(() => START),
    postBalances: moved.map(({ lamports = 0n }) => START + lamports),
    preTokenBalances: side('before'),
    postTokenBalances: side('after'),
    ...fields,
  });
}

const held = (mint: string, owner: string | null, before: bigint | null, after: bigint | null) => ({
  mint,
  owner,
  before,
  after,
});
const read = (transactionRead: HistoryTransaction) => classifyForUser(transactionRead, OWN, MINTS);
const out = (token: 'SOL' | 'USDC' | 'USDT', amount: bigint) => ({
  direction: 'out',
  token,
  amount,
});
const into = (token: 'SOL' | 'USDC' | 'USDT', amount: bigint) => ({
  direction: 'in',
  token,
  amount,
});

/** Setup's first transaction: it opens every account and puts 0.01 SOL and 1 USDC in. */
const SETUP: readonly Moved[] = [
  { account: MAIN, lamports: -23_308_425n },
  { account: config, lamports: 700_400n },
  { account: AI_WALLET, lamports: 329_600n },
  {
    account: AI_SOL,
    lamports: 10_754_475n,
    token: held(MINTS.SOL, AI_WALLET, null, 10_000_000n),
  },
  { account: AI_USDC, lamports: 754_475n, token: held(MINTS.USDC, AI_WALLET, null, 1_000_000n) },
  { account: AI_USDT, lamports: 754_475n, token: held(MINTS.USDT, AI_WALLET, null, 0n) },
  { account: AI_KEY, lamports: 10_000_000n },
  { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 5_000_000n, 4_000_000n) },
];

/** Setup with one account replaced or added. */
function setupWith(...changes: readonly Moved[]): Moved[] {
  const changed = new Map(changes.map((each) => [each.account, each]));
  const kept = SETUP.map((each) => changed.get(each.account) ?? each);
  const known = new Set(SETUP.map(({ account }) => account));
  return [...kept, ...changes.filter(({ account }) => !known.has(account))];
}

describe('the allowance’s own transactions', () => {
  it('reads setup as money moved to the allowance, not as money that left the user', () => {
    expect(read(tx(SETUP, { fee: 15_000n }))).toEqual({
      kind: 'between_wallets',
      legs: [out('SOL', 23_293_425n), out('USDC', 1_000_000n)],
      counterparty: null,
      fee: 15_000n,
    });
    // The very same transaction without knowing the allowance is the user's.
    expect(classifyTransaction(tx(SETUP, { fee: 15_000n }), MAIN, MINTS)).toMatchObject({
      kind: 'outside',
    });
  });

  it('reads the limits’ transaction the same way: only its rent moved', () => {
    const roles = tx(
      [
        { account: MAIN, lamports: -2_178_000n },
        { account: config, lamports: 2_163_000n },
      ],
      { fee: 15_000n },
    );
    expect(read(roles)).toEqual({
      kind: 'between_wallets',
      legs: [out('SOL', 2_163_000n)],
      counterparty: null,
      fee: 15_000n,
    });
  });

  it('reads a payment as the AI’s, to the person, with no fee of the user’s', () => {
    const payment = tx(
      [
        { account: AI_KEY, lamports: -55_000n },
        { account: config },
        { account: AI_WALLET },
        { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 1_000_000n, 800_000n) },
        { account: AI_USDT, token: held(MINTS.USDT, AI_WALLET, 3n, 3n) },
        { account: MOM_USDC, token: held(MINTS.USDC, MOM, 7n, 200_007n) },
      ],
      { fee: 55_000n },
    );
    expect(read(payment)).toEqual({
      kind: 'allowance_send',
      legs: [out('USDC', 200_000n)],
      counterparty: MOM,
      fee: null,
    });
  });

  it('reads a swap as the AI’s, both ways, naming nobody', () => {
    const swap = tx(
      [
        { account: AI_KEY, lamports: -55_000n },
        { account: config },
        { account: AI_WALLET },
        {
          account: AI_SOL,
          lamports: -3_000_000n,
          token: held(MINTS.SOL, AI_WALLET, 10_000_000n, 7_000_000n),
        },
        { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 800_000n, 965_100n) },
        {
          account: POOL_SOL,
          lamports: 3_000_000n,
          token: held(MINTS.SOL, POOL, 50_000_000n, 53_000_000n),
        },
        { account: POOL_USDC, token: held(MINTS.USDC, POOL, 9_000_000n, 8_834_900n) },
      ],
      { fee: 55_000n },
    );
    expect(read(swap)).toEqual({
      kind: 'allowance_swap',
      legs: [out('SOL', 3_000_000n), into('USDC', 165_100n)],
      counterparty: null,
      fee: null,
    });
  });

  it('reads Move home as money that came back', () => {
    const home = tx(
      [
        { account: MAIN, lamports: 11_411_425n },
        { account: config, lamports: -2_163_000n },
        { account: AI_WALLET },
        {
          account: AI_SOL,
          lamports: -7_754_475n,
          token: held(MINTS.SOL, AI_WALLET, 7_000_000n, null),
        },
        {
          account: AI_USDC,
          lamports: -754_475n,
          token: held(MINTS.USDC, AI_WALLET, 965_100n, null),
        },
        { account: AI_USDT, lamports: -754_475n, token: held(MINTS.USDT, AI_WALLET, 0n, null) },
        { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 4_000_000n, 4_965_100n) },
      ],
      { fee: 15_000n },
    );
    expect(read(home)).toEqual({
      kind: 'between_wallets',
      legs: [into('SOL', 11_426_425n), into('USDC', 965_100n)],
      counterparty: null,
      fee: 15_000n,
    });
  });

  it('reads a payment by the AI to the user’s own wallet as money that came back', () => {
    for (const amount of [500_000n, 1n]) {
      const back = tx([
        { account: AI_KEY, lamports: -5_000n },
        { account: config },
        { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 900_000n, 900_000n - amount) },
        { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 0n, amount) },
      ]);
      expect(read(back)).toEqual({
        kind: 'between_wallets',
        legs: [into('USDC', amount)],
        counterparty: null,
        fee: null,
      });
    }
  });

  it('reads the opening of a second allowance that also names the first', () => {
    const own = [SECOND, ALLOWANCE].map((each) => each.config);
    const opening = tx([
      { account: MAIN, lamports: -10_705_400n },
      ...own.map((account) => ({ account, lamports: account === SECOND.config ? 700_400n : 0n })),
      { account: AI_KEY, lamports: 10_000_000n },
    ]);
    expect(classifyForUser(opening, OWN_BOTH, MINTS)).toMatchObject({ kind: 'between_wallets' });
    // Not when neither is being opened: the same 0.01 SOL is then money that left.
    const named = tx([
      { account: MAIN, lamports: -10_005_000n },
      ...own.map((account) => ({ account })),
      { account: AI_KEY, lamports: 10_000_000n },
    ]);
    expect(classifyForUser(named, OWN_BOTH, MINTS)).toMatchObject({
      kind: 'outside',
      counterparty: AI_KEY,
    });
  });

  it('leaves a failed one out, whoever sent it', () => {
    expect(read(tx(SETUP, { failed: true }))).toEqual({ kind: 'failed' });
    const refused = tx([{ account: AI_KEY, lamports: -5_000n }, { account: config }], {
      failed: true,
    });
    expect(read(refused)).toEqual({ kind: 'failed' });
  });
});

describe('naming the allowance hides nothing', () => {
  it('lists a drain of the main wallet that names the allowance, with who took it', () => {
    for (const signer of [MAIN, THIEF]) {
      const drained = tx([
        { account: signer, lamports: -5_000n },
        { account: config },
        { account: AI_WALLET },
        { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 5_000_000n, 0n) },
        { account: THIEF_USDC, token: held(MINTS.USDC, THIEF, 0n, 5_000_000n) },
      ]);
      expect(read(drained)).toMatchObject({
        kind: 'outside',
        legs: [out('USDC', 5_000_000n)],
        counterparty: THIEF,
      });
    }
  });

  it('lists what a stranger got when only part of it went to the allowance', () => {
    const split = tx([
      { account: MAIN, lamports: -5_000n },
      { account: config },
      { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 5_000_000n, 0n) },
      { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 0n, 1_000_000n) },
      { account: THIEF_USDC, token: held(MINTS.USDC, THIEF, 0n, 4_000_000n) },
    ]);
    expect(read(split)).toEqual({
      kind: 'outside',
      legs: [out('USDC', 4_000_000n)],
      counterparty: THIEF,
      fee: 5_000n,
    });
  });

  it('allows setup exactly the AI key’s fee money, and not a lamport or a token more', () => {
    const more = setupWith(
      { account: MAIN, lamports: -23_308_426n },
      { account: AI_KEY, lamports: 10_000_001n },
    );
    expect(read(tx(more, { fee: 15_000n }))).toMatchObject({
      kind: 'outside',
      counterparty: AI_KEY,
    });
    for (const mint of [MINTS.USDC, MINTS.USDT, MINTS.SOL, OTHER_MINT]) {
      for (const owner of [THIEF, null]) {
        for (const before of [0n, 5n]) {
          const token = held(mint, owner, before, before + 1n);
          const given = setupWith({ account: THIEF_USDC, token });
          expect(read(tx(given, { fee: 15_000n })).kind).toBe('outside');
        }
      }
    }
  });

  it('doesn’t mind a stranger’s account that is named and stays as it was', () => {
    for (const owner of [THIEF, null]) {
      const bystander = { account: THIEF_USDC, token: held(MINTS.USDC, owner, 5n, 5n) };
      expect(read(tx(setupWith(bystander), { fee: 15_000n })).kind).toBe('between_wallets');
    }
  });

  it('allows it only where the allowance is being paid for, not wherever it is named', () => {
    for (const lamports of [5_000_000n, 1n]) {
      const gone = tx([
        { account: MAIN, lamports: -lamports - 5_000n },
        { account: config },
        { account: THIEF, lamports },
      ]);
      expect(read(gone)).toEqual({
        kind: 'outside',
        legs: [out('SOL', lamports)],
        counterparty: THIEF,
        fee: 5_000n,
      });
    }
  });

  it('lists what the AI’s key took as spent, even when a little of it came to the user', () => {
    const drained = tx([
      { account: AI_KEY, lamports: -5_000n },
      { account: config },
      { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 900_000n, 0n) },
      { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 0n, 1n) },
      { account: THIEF_USDC, token: held(MINTS.USDC, THIEF, 0n, 899_999n) },
    ]);
    expect(read(drained)).toEqual({
      kind: 'allowance_send',
      legs: [out('USDC', 900_000n)],
      counterparty: THIEF,
      fee: null,
    });
  });
});

describe('money that left the allowance and reached nobody', () => {
  it('is the AI’s spending, never money that came home', () => {
    const burned = tx([
      { account: AI_KEY, lamports: -5_000n },
      { account: config },
      { account: AI_USDC, token: held(MINTS.USDC, AI_WALLET, 900_000n, 0n) },
      { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 5n, 5n) },
    ]);
    expect(read(burned)).toEqual({
      kind: 'allowance_send',
      legs: [out('USDC', 900_000n)],
      counterparty: null,
      fee: null,
    });
  });
});

describe('what a stranger does with the allowance’s address', () => {
  it('reads dust sent to the main wallet as a receive, so it is still hidden as dust', () => {
    const dust = tx([
      { account: THIEF, lamports: -5_001n },
      { account: MAIN, lamports: 1n },
      { account: config },
    ]);
    expect(read(dust)).toEqual({
      kind: 'receive',
      legs: [into('SOL', 1n)],
      counterparty: THIEF,
      fee: null,
    });
  });

  it('reads a payment into the main wallet’s token account, which doesn’t name the wallet', () => {
    const paid = tx([
      { account: MOM, lamports: -5_000n },
      { account: config },
      { account: MOM_USDC, token: held(MINTS.USDC, MOM, 9_000_000n, 2_000_000n) },
      { account: MAIN_USDC, token: held(MINTS.USDC, MAIN, 0n, 7_000_000n) },
    ]);
    expect(read(paid)).toEqual({
      kind: 'receive',
      legs: [into('USDC', 7_000_000n)],
      counterparty: MOM,
      fee: null,
    });
  });

  it('lists nothing for one that moved none of the user’s money', () => {
    const named = tx([{ account: THIEF, lamports: -5_000n }, { account: config }]);
    const sent = tx([
      { account: THIEF, lamports: -5_001n },
      { account: AI_WALLET, lamports: 1n },
    ]);
    const between = tx([
      { account: THIEF, lamports: -5_000n },
      { account: config },
      { account: THIEF_USDC, token: held(MINTS.USDC, THIEF, 5n, 0n) },
      { account: MOM_USDC, token: held(MINTS.USDC, MOM, 0n, 5n) },
    ]);
    for (const none of [named, sent, between]) expect(read(none)).toEqual({ kind: 'nothing' });
  });

  it('reads a transaction that names no allowance as it always did', () => {
    const sentElsewhere = tx([
      { account: MAIN, lamports: -1_005_000n },
      { account: MOM, lamports: 1_000_000n },
    ]);
    const received = tx([
      { account: MOM, lamports: -2_005_000n },
      { account: MAIN, lamports: 2_000_000n },
    ]);
    // Signed in another app, and it moved nothing: an approval, say. Never "between your wallets".
    const signedOnly = tx([{ account: MAIN, lamports: -5_000n }]);
    for (const plain of [sentElsewhere, received, signedOnly]) {
      expect(read(plain)).toEqual(classifyTransaction(plain, MAIN, MINTS));
    }
    expect(read(sentElsewhere)).toMatchObject({ kind: 'outside', counterparty: MOM });
    expect(read(signedOnly)).toEqual({
      kind: 'outside',
      legs: [],
      counterparty: null,
      fee: 5_000n,
    });
  });
});
