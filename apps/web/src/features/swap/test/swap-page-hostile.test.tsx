// Swap when the other side is not honest, or not well: a server that quotes
// one swap and hands over another, a transaction that does more than its words
// say, a poor price honestly stated, a price nobody can check, Jupiter saying
// no. The real app, site and chain (testing/whole-app.tsx), with Jupiter's
// stand-in on it (testing/jupiter.ts).

import { getTransferSolInstruction } from '@solana-program/system';
import { getApproveInstruction } from '@solana-program/token';
import {
  createNoopSigner,
  generateKeyPairSigner,
  type Address,
  type Instruction,
} from '@solana/kit';
import { findAllowanceTokenAccount, JUPITER_PROGRAM_ADDRESS } from '@voxsol/allowance';
import { USDC, USDT } from '@voxsol/allowance/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { postSolPrice, SOL_USD } from '@/features/allowance/test/lite-node';
import { forged } from '@/testing/forge';
import {
  deploy,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
  type Said,
} from '@/testing/whole-app';
import { APPROVE, check, form, openSwap, sheet, sheetWords, toSheet } from './swap-page';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', () => ({ useUpdateEmail: () => ({}) }));
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

let deployment: Deployment;
let person: Member;
let thief: Address;
beforeAll(async () => {
  thief = (await generateKeyPairSigner()).address;
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

const PLAN = 'POST /api/swaps';
const TRADE = { from: 'USDC', to: 'USDT', amount: '15' } as const;
const WITH_SOL = { from: 'USDC', to: 'SOL', amount: '15' } as const;

/** Falsifies one of the server's answers, and leaves the others as they are. */
function lieAbout(question: string | RegExp, lie: (said: Said) => Said | Promise<Said>): void {
  person.wire.lie = (asked, said) =>
    (typeof question === 'string' ? asked === question : question.test(asked)) ? lie(said) : said;
}

/** Nothing was signed, so nothing was handed to Jupiter and nobody was asked for a passkey. */
function nothingSigned(): void {
  expect(person.session.asked).toBe(0);
  expect(person.jupiter.executed).toEqual([]);
  expect(person.node.sent).toEqual([]);
}

/** Asks for the swap, and is told this instead of being shown a sheet. */
async function refusedWith(why: string | RegExp, trade: Parameters<typeof check>[1] = TRADE) {
  const page = await openSwap();
  await check(page, trade);
  await page.reads(why);
  expect(page.buttons()).not.toContain(APPROVE);
  expect(await form(page)).toEqual(trade);
  nothingSigned();
  return page;
}

describe('a server that names another swap', () => {
  const facts = (change: Said) => (said: Said) => ({
    ...said,
    facts: { ...(said.facts as Said), ...change },
  });
  it.each<[string, (said: Said) => Said, string]>([
    [
      'for another token',
      facts({ to: 'SOL' }),
      "VoxSol's server quoted other tokens than the ones you chose. Nothing was signed.",
    ],
    [
      'of another token',
      facts({ from: 'SOL' }),
      "VoxSol's server quoted other tokens than the ones you chose. Nothing was signed.",
    ],
    [
      'of another amount',
      facts({ amount: '50000000' }),
      "VoxSol's server quoted another amount than the one you chose. Nothing was signed.",
    ],
    [
      'with a minimum above its own quote',
      facts({ minimum: '99000000' }),
      "The quote's minimum is above its own quote, which can't be right. Nothing was signed.",
    ],
    [
      'that charges in a third token',
      facts({
        routingFee: { mint: 'So11111111111111111111111111111111111111112', bps: '2', amount: null },
      }),
      'The quote charges its fee in a token outside this swap. Nothing was signed.',
    ],
    [
      'that takes a tenth of it as a fee',
      facts({ routingFee: { mint: USDT, bps: '1000', amount: null } }),
      "Jupiter's fee for this swap is 10.00%, more than VoxSol allows (3%). Nothing was swapped.",
    ],
    [
      'that says Jupiter pays the fee the person would',
      facts({ payer: 'jupiter' }),
      "The transaction says someone else pays its network fee than VoxSol's server said.",
    ],
  ])('%s is refused, and says why', async (_how, lie, why) => {
    lieAbout(PLAN, lie);
    await refusedWith(why);
  });
});

const REFUSED = "The transaction from VoxSol's server isn't exactly what you asked for";

/** Where Jupiter's route instruction keeps what it was given, after its 8 byte name. */
const IN_AMOUNT = 8;
const QUOTED = 16;
const SLIPPAGE = 24;

/** The same transaction, with Jupiter's own instruction told something else. */
function retold(change: (route: Instruction, view: DataView) => Instruction) {
  return (all: readonly Instruction[]) =>
    all.map((each) => {
      if (each.programAddress !== JUPITER_PROGRAM_ADDRESS) return each;
      const data = Uint8Array.from(each.data ?? []);
      return change({ ...each, data }, new DataView(data.buffer));
    });
}

describe('a transaction that does more than its words say', () => {
  const wallet = () => createNoopSigner(person.main.address);
  /** One that steals, as the instructions it would hold. */
  const thefts: readonly [string, () => Promise<Parameters<typeof forged>[1]>][] = [
    [
      'sends what comes back to someone else',
      async () => {
        const theirs = await findAllowanceTokenAccount(person.ravi, USDT);
        return retold((route) => ({
          ...route,
          accounts: (route.accounts ?? []).map((account, i) =>
            i === 2 ? { ...account, address: theirs } : account,
          ),
        }));
      },
    ],
    [
      'gives more than was typed',
      () =>
        Promise.resolve(
          retold((route, view) => {
            view.setBigUint64(IN_AMOUNT, 50_000_000n, true);
            return route;
          }),
        ),
    ],
    [
      'accepts far less than it promised',
      () =>
        Promise.resolve(
          retold((route, view) => {
            view.setUint16(SLIPPAGE, 1_000, true);
            return route;
          }),
        ),
    ],
    [
      'was quoted far less than the words say',
      () =>
        Promise.resolve(
          retold((route, view) => {
            view.setBigUint64(QUOTED, 9_000_000n, true);
            return route;
          }),
        ),
    ],
    [
      'pays someone besides',
      () =>
        Promise.resolve((all) => [
          ...all,
          getTransferSolInstruction({ source: wallet(), destination: thief, amount: 100_000_000n }),
        ]),
    ],
    [
      'lets someone spend later, though nothing more moves now',
      async () => {
        const mine = await findAllowanceTokenAccount(person.main.address, USDC);
        return (all) => [
          ...all,
          getApproveInstruction({
            source: mine,
            delegate: thief,
            owner: wallet(),
            amount: 100_000_000n,
          }),
        ];
      },
    ],
  ];

  it.each(thefts)('and %s is refused here, whatever the server says', async (_how, theft) => {
    const change = await theft();
    lieAbout(PLAN, (said) => ({
      ...said,
      transaction: forged(said.transaction as string, change),
    }));
    await refusedWith(REFUSED);
  });

  it.each(thefts)(
    'and %s never leaves VoxSol’s server, if Jupiter made it',
    async (_how, theft) => {
      const change = await theft();
      person.jupiter.forge = change;
      const said: Said[] = [];
      lieAbout(PLAN, (answer) => {
        said.push(answer);
        return answer;
      });
      await refusedWith(
        /VoxSol's own check refused this swap|Jupiter offered a kind of swap VoxSol can't check/,
      );
      expect(said).toEqual([]);
    },
  );
});

describe('a server that turns after the check', () => {
  it('with a fresh copy that pays someone is refused, though the passkey was given', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const page = await toSheet(TRADE);
    lieAbout(/\/transaction$/, (said) => ({
      ...said,
      transaction: forged(said.transaction as string, (all) => [
        ...all,
        getTransferSolInstruction({
          source: createNoopSigner(person.main.address),
          destination: thief,
          amount: 100_000_000n,
        }),
      ]),
    }));
    person.session.passkey = () => {
      vi.setSystemTime(Date.now() + 15_000);
      person.node.pass(70n);
      return Promise.resolve();
    };
    await page.press(APPROVE);
    await page.reads(REFUSED);
    expect(person.session.asked).toBe(1);
    expect(person.jupiter.executed).toEqual([]);
  });

  it.each([
    ['the wallet pays', false],
    ['Jupiter pays', true],
  ])(
    'and says it is final is not believed until the chain says so, when %s',
    async (_who, gasless) => {
      person.jupiter.gasless = gasless;
      const page = await toSheet(TRADE);
      person.node.hold = true;
      lieAbout(/submit$|^GET \/api\/swaps\//, (said) => ({ ...said, status: 'finalized' }));
      await page.press(APPROVE);
      await page.reads("VoxSol's server says it is final. Confirming it on the Solana network");
      expect(page.words()).not.toContain('Swapped, and final.');
      expect(await moneyOf(person, person.main.address, 'USDC')).toBe(100_000_000n);
    },
  );
});

describe('a price that is not a fair one', () => {
  const STABLE_POOR =
    'This quote gives you much less than one dollar for each of USDC and USDT says it should';
  const POOR =
    "This quote gives you much less than SOL's price on the Solana network says it should";
  it.each([
    ['with SOL, 2% under the market', WITH_SOL, 200, POOR],
    ['between USDC and USDT, half a percent under', TRADE, 50, STABLE_POOR],
  ])('%s is refused, though everything about it is honest', async (_how, trade, below, why) => {
    person.jupiter.below = below;
    await refusedWith(why, trade);
  });

  it.each([
    [
      'has not been updated for minutes',
      () => {
        person.node.pass(1_000n);
      },
      'was last updated',
    ],
    [
      'is a guess',
      () => {
        postSolPrice(person.node.svm, SOL_USD, SOL_USD / 20n);
      },
      'is too uncertain right now',
    ],
    [
      'says something else than the quote',
      () => {
        postSolPrice(person.node.svm, (SOL_USD * 9n) / 10n);
      },
      POOR,
    ],
  ])('is not taken on trust when the network’s own price %s', async (_how, change, why) => {
    change();
    await refusedWith(why, WITH_SOL);
  });

  it('just inside the bound is shown for what it is', async () => {
    person.jupiter.below = 85;
    const page = await toSheet(WITH_SOL);
    expect(sheetWords(page)).toContain('You get at least 0.098912221 SOL');
    // 0.098912221 where the feed's price gives 0.1.
    expect(sheetWords(page)).toContain(
      'The least you get is 1.09% below the rate VoxSol checked. Read it before you approve.',
    );
  });

  it('a fair one says nothing about a gap', async () => {
    const page = await toSheet(WITH_SOL);
    expect(sheetWords(page)).not.toContain('below the rate');
  });
});

describe('Jupiter saying no', () => {
  it.each<[string, NonNullable<Member['jupiter']['refuses']>, string]>([
    ['is busy', { status: 429 }, 'Too many tries. Please wait a moment and try again.'],
    ['is down', { status: 503 }, "Jupiter didn't answer, so there is no quote."],
    ['does not know the key', { status: 401 }, "Jupiter didn't answer, so there is no quote."],
    [
      'cannot build one for this wallet',
      { errorCode: 3 },
      'Jupiter found no way to make this swap for your wallet right now. Nothing was swapped.',
    ],
    [
      'sees no SOL for the fee',
      { errorCode: 2 },
      "Your wallet doesn't have enough SOL for the network fee.",
    ],
  ])('because it %s: the reason is given, and the form is kept', async (_why, refuses, says) => {
    person.jupiter.refuses = refuses;
    const page = await refusedWith(says);
    person.jupiter.refuses = null;
    // Jupiter's own limit, passed on.
    person.wire.tooOften = [];
    await page.press('Check the swap');
    await sheet(page);
  });
});
