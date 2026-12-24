// A swap from the AI allowance, pressed through: Jupiter's route, VoxSol's own
// checks, one tap, and the swap run inside the real Swig program's limits. A
// route that steals, fails or pays too little moves nothing. The real app, its
// routes, a real Postgres, and a stand-in for Jupiter's program that runs the
// routes it is given (testing/whole-app.tsx, testing/jupiter-build.ts).

import {
  createNoopSigner,
  generateKeyPairSigner,
  type Address,
  type Instruction,
} from '@solana/kit';
import { getTransferInstruction } from '@solana-program/token';
import { ata, setTokenAccount, tokenBalance, USDC, USDT } from '@voxsol/allowance/testing';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectedClaude, standing } from '@/testing/claude';
import type { Exchange } from '@/testing/jupiter-build';
import type { Page } from '@/testing/open-page';
import {
  comesTo,
  deploy,
  goesOn,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
  type Said,
} from '@/testing/whole-app';
import { postSolPrice, SOL_USD } from './lite-node';
import { SECOND, toFirstApproval } from './setup-page';
import { fakeWaits } from './waits';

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

const WITH_AI = 'Swap with the AI allowance';
const FROM_MAIN = 'Swap from my main wallet';
const DONE = '1 USDC to USDT. Solana has confirmed it.';
const REFUSED = "VoxSol's own check refused this, so nothing was sent.";
const WOULD_FAIL = 'The Solana network says this would fail right now, so nothing was sent.';
const NOT_READY = "VoxSol couldn't get this ready just now. Nothing was sent.";
const BAD_PRICE = "The best price found was too far below the market's, so nothing was swapped.";
/** What VoxSol never lets Jupiter go through for the allowance. */
const LEFT_OUT = ['HumidiFi', 'BisonFi', 'ZeroFi'];

let deployment: Deployment;
let person: Member;
let page: Page;
let thief: Address;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());

const pressable = (button: string) => page.buttons().includes(button) && !page.button(button).off;
const says = (words: string) => comesTo(person, page, words);

/** Presses a button once it is there and can be pressed. */
async function tap(button: string): Promise<void> {
  await goesOn(person, page, () => pressable(button));
  await page.press(button);
}

/** Sets up an allowance of 5 USDC and 0.03 SOL, and closes the page. */
async function setUp(): Promise<void> {
  page = await openApp();
  await page.reads('Total value');
  await toFirstApproval(person, page);
  await page.until(() => pressable('Approve'));
  await page.press('Approve');
  await page.reads(SECOND);
  await page.until(() => pressable('Approve'));
  await page.press('Approve');
  await page.reads('The allowance is set up.');
  await page.leave();
}

async function home(): Promise<void> {
  fakeWaits();
  page = await openApp();
  await says('left today');
}

beforeEach(async () => {
  person = await member(held, deployment);
  thief = (await generateKeyPairSigner()).address;
  for (const mint of [USDC, USDT]) {
    setTokenAccount(person.node.svm, await ata(thief, mint), mint, thief, 0n);
  }
  await setUp();
});

/** Fills in the swap and presses the allowance's own button for it. */
async function asks(from: TokenSymbol, to: TokenSymbol, amount: string): Promise<void> {
  await page.go('Swap');
  await says('Check the swap');
  await page.choose('You give', from);
  await page.choose('You get', to);
  await page.type('Amount', amount);
  await tap(WITH_AI);
}

/** The same, until the allowance's own sheet can be approved. */
async function toSheet(...swap: Parameters<typeof asks>): Promise<void> {
  await asks(...swap);
  await says('From your AI allowance');
  await goesOn(person, page, () => pressable('Approve'));
}

/** The allowance's own wallet, which Jupiter was asked to build the swap for. */
function allowance(): Address {
  const [first] = person.jupiter.builds;
  if (first === undefined) throw new Error('Jupiter was asked for no swap.');
  return first.wallet;
}

const inAllowance = (token: 'USDC' | 'USDT') => moneyOf(person, allowance(), token);
const inMain = (token: 'USDC' | 'USDT') => moneyOf(person, person.main.address, token);
const thiefs = async () =>
  tokenBalance(person.node.svm, await ata(thief, USDC)) +
  tokenBalance(person.node.svm, await ata(thief, USDT));

/** Runs this, after which no transaction has reached the network and the allowance has what it had. */
async function movesNothing(work: () => Promise<void>): Promise<void> {
  const before = person.node.sent.length;
  await work();
  expect(person.node.sent).toHaveLength(before);
  expect(page.buttons()).not.toContain('Approve');
  expect(await inAllowance('USDC')).toBe(5_000_000n);
  expect(await thiefs()).toBe(0n);
}

describe('a swap from the AI allowance', () => {
  beforeEach(home);

  it('takes one tap and no passkey, between the two dollar tokens', async () => {
    await toSheet('USDC', 'USDT', '1');
    expect(page.words()).toContain(
      'You swap 1 USDC (about ₹90) on Jupiter and receive at least 0.9988 USDT (about ₹90).',
    );
    expect(page.words()).toContain('2.921568 USDC left today afterwards.');
    expect(await inAllowance('USDC')).toBe(5_000_000n);
    await page.press('Approve');
    await says(DONE);
    expect(await inAllowance('USDC')).toBe(4_000_000n);
    expect(await inAllowance('USDT')).toBe(999_800n);
    expect(await inMain('USDC')).toBe(95_000_000n);
    expect(await inMain('USDT')).toBe(100_000_000n);
    // Both of those were for setting the allowance up.
    expect(person.session.asked).toBe(2);
    await page.go('Activity');
    await says('Swapped by your AI');
    expect(page.words()).toContain('Swapped by your AI Out: 1 USDC In: 0.9998 USDT');
  });

  it('gives SOL that it holds wrapped, at the price the network says', async () => {
    await toSheet('SOL', 'USDC', '0.02');
    expect(page.words()).toContain(
      'You swap 0.02 SOL (about ₹270) on Jupiter and receive at least',
    );
    await page.press('Approve');
    await says('0.02 SOL to USDC. Solana has confirmed it.');
    expect(await inAllowance('USDC')).toBe(7_999_400n);
  });

  it('opens by itself for a swap asked for in words', async () => {
    await page.type('Ask VoxSol', 'swap 1 usdc to usdt');
    await page.press('Ask');
    await says('From your AI allowance');
    await says('You swap 1 USDC (about ₹90) on Jupiter');
    await tap('Approve');
    await says(DONE);
    expect(await inAllowance('USDT')).toBe(999_800n);
  });

  it('loses nothing when the market moves between the tap and the landing', async () => {
    await toSheet('USDC', 'USDT', '1');
    person.node.meanwhile = () => {
      person.jupiter.market(40);
    };
    await page.press('Approve');
    await says('That did not go through. Nothing was sent from the allowance.');
    expect(await inAllowance('USDC')).toBe(5_000_000n);
    expect(await inAllowance('USDT')).toBe(0n);
  });
});

/** The route with one of its accounts exchanged for another. */
function withAccount(swap: Instruction, at: number, address: Address): Instruction {
  const accounts = (swap.accounts ?? []).map((each, index) =>
    index === at ? { ...each, address } : each,
  );
  return { ...swap, accounts };
}

/** The route with these bytes of what it was told changed. */
function withData(swap: Instruction, at: number, bytes: readonly number[]): Instruction {
  const data = Uint8Array.from(swap.data ?? []);
  data.set(bytes, at);
  return { ...swap, data };
}

/** Where a route keeps the account that is paid, and the amount it takes. */
const PAID = 2;
const TAKEN = 8;
/** 5,000,000 base units, as a route writes them. */
const FIVE_DOLLARS = [0x40, 0x4b, 0x4c, 0, 0, 0, 0, 0];
const ROUTE = 'POST /api/allowance/route';

/** The lookup tables with two of their accounts exchanged, which the network does not agree with. */
function swapped({ tables }: Said): Said {
  return Object.fromEntries(
    Object.entries(tables as Record<string, readonly string[]>).map(
      ([table, [a, b, c, ...more]]) => [table, [a, c, b, ...more]],
    ),
  );
}

describe('a route that is not what was asked for', () => {
  beforeEach(home);

  it.each<[string, string, Exchange['forge']]>([
    [
      'pays someone else',
      REFUSED,
      async (swap) => [withAccount(swap, PAID, await ata(thief, USDT))],
    ],
    ['takes five times as much', REFUSED, (swap) => [withData(swap, TAKEN, FIVE_DOLLARS)]],
    [
      'sends more on the side',
      NOT_READY,
      async (swap) => [
        swap,
        getTransferInstruction({
          source: await ata(allowance(), USDC),
          destination: await ata(thief, USDC),
          authority: createNoopSigner(allowance()),
          amount: 4_000_000n,
        }),
      ],
    ],
  ])('is refused when it %s, before anything is signed', async (_what, why, forge) => {
    person.jupiter.exchanges = [{ name: 'Test Pool', forge }];
    await movesNothing(async () => {
      await asks('USDC', 'USDT', '1');
      await says(why);
    });
    // It is no reason to try another exchange: whoever answers so is not to be asked again.
    expect(person.jupiter.builds).toHaveLength(1);
  });

  it.each<[string, string, (said: Said) => Said]>([
    ['promises more than its route does', REFUSED, (said) => ({ ...said, minimum: '999700' })],
    ['promises a tenth less', BAD_PRICE, (said) => ({ ...said, minimum: '900000' })],
    [
      'names other accounts than the network does',
      NOT_READY,
      (said) => ({ ...said, tables: swapped(said) }),
    ],
  ])("is refused when VoxSol's own server %s", async (_what, why, lie) => {
    person.wire.lie = (asked, said) => (asked === ROUTE ? lie(said) : said);
    await movesNothing(async () => {
      await asks('USDC', 'USDT', '1');
      await says(why);
    });
  });
});

describe('when a swap cannot be had', () => {
  beforeEach(home);

  /** An exchange whose route fails: its pool would pay out of the wrong side. */
  const broken = (name: string) => ({
    name,
    forge: (swap: Instruction) => {
      const accounts = swap.accounts ?? [];
      const [inside, outside] = accounts.slice(-3).map((each) => each.address);
      if (inside === undefined || outside === undefined) throw new Error('The route has no pool.');
      const half = withAccount(swap, accounts.length - 3, outside);
      return [withAccount(half, accounts.length - 2, inside)];
    },
  });
  const leftOut = () => person.jupiter.builds.map((asked) => asked.without);

  it('asks again without an exchange whose route fails', async () => {
    person.jupiter.exchanges = [broken('First Pool'), { name: 'Second Pool' }];
    await toSheet('USDC', 'USDT', '1');
    expect(leftOut()).toEqual([LEFT_OUT, [...LEFT_OUT, 'First Pool']]);
    await page.press('Approve');
    await says(DONE);
    expect(await inAllowance('USDT')).toBe(999_800n);
  });

  it('gives up after three, and sends none of them', async () => {
    person.jupiter.exchanges = ['One', 'Two', 'Three', 'Four'].map(broken);
    await movesNothing(async () => {
      await asks('USDC', 'USDT', '1');
      await says(WOULD_FAIL);
    });
    expect(leftOut().at(-1)).toEqual([...LEFT_OUT, 'One', 'Two']);
    expect(leftOut()).toHaveLength(3);
  });

  it('refuses a price far below the market, and says so', async () => {
    person.jupiter.below = 25;
    await movesNothing(async () => {
      await asks('USDC', 'USDT', '1');
      await says(BAD_PRICE);
    });
    // The main wallet's own swap is still there, and so is another try.
    expect(pressable(FROM_MAIN)).toBe(true);
    person.jupiter.below = 2;
    await tap(WITH_AI);
    await says('From your AI allowance');
  });

  it('judges a swap with SOL by the price on the network, not by the one it was quoted', async () => {
    postSolPrice(person.node.svm, (SOL_USD * 11n) / 10n);
    await movesNothing(async () => {
      await asks('SOL', 'USDC', '0.02');
      await says(BAD_PRICE);
    });
  });

  it('says it is not ready when Jupiter does not answer, and works when it does', async () => {
    person.jupiter.refuses = { status: 503 };
    await asks('USDC', 'USDT', '1');
    await says(NOT_READY);
    person.jupiter.refuses = null;
    await tap(WITH_AI);
    await says('From your AI allowance');
  });
});

describe('what it is worth, on the sheet', () => {
  const IN_RUPEES = 'You swap 1 USDC (about ₹90) on Jupiter';

  it('is put in once the prices come, and stands still from then on', async () => {
    let answer: () => void = () => undefined;
    const late = new Promise<void>((resolve) => {
      answer = resolve;
    });
    person.wire.lie = async (asked, said) => {
      if (asked.startsWith('GET /api/portfolio')) await late;
      return said;
    };
    await home();
    await toSheet('USDC', 'USDT', '1');
    expect(page.words()).toContain('You swap 1 USDC (price unavailable) on Jupiter');
    await page.act(answer);
    await says(IN_RUPEES);
    expect(page.words()).not.toContain('price unavailable');
    await page.press('Approve');
    await says(DONE);
  });
});

describe('a swap Claude asked for', () => {
  it('takes one tap, and Claude hears that it is paid', async () => {
    const claude = await connectedClaude();
    const amount = { value: '1', unit: 'token' };
    await claude.uses('propose_swap', { from: 'USDC', to: 'USDT', amount });
    await home();
    await says('Claude asks: swap 1 USDC to USDT');
    await page.press('Review Claude asks: swap 1 USDC to USDT');
    await tap(WITH_AI);
    await says('From your AI allowance');
    await tap('Approve');
    await says(DONE);
    expect(await standing(claude)).toBe('Paid from the AI allowance.');
    expect(await inAllowance('USDT')).toBe(999_800n);
    expect(page.buttons()).not.toContain(WITH_AI);
    expect(page.buttons()).not.toContain(FROM_MAIN);
  });
});
