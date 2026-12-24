// Send against a server that lies or steals, and people it must not pay. The
// browser checks every transaction against what the person asked for, so in
// each of these the wallet signs nothing. The real app and chain, with what
// the server says falsified on its way to the page (testing/whole-app.tsx).

import { createNoopSigner, generateKeyPairSigner, type Address } from '@solana/kit';
import { getApproveInstruction, getTransferInstruction } from '@solana-program/token';
import { getTransferSolInstruction } from '@solana-program/system';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { USDC } from '@voxsol/allowance/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { APPROVE, check, form, openSend, sheet, sheetWords, toSheet } from './send-page';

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
let listed: Address;
let thief: Address;
beforeAll(async () => {
  listed = (await generateKeyPairSigner()).address;
  thief = (await generateKeyPairSigner()).address;
  deployment = await deploy(held, [listed]);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

const PLAN = 'POST /api/sends';

/** Falsifies one of the server's answers, and leaves the others as they are. */
function lieAbout(question: string | RegExp, lie: (said: Said) => Said | Promise<Said>): void {
  person.wire.lie = (asked, said) =>
    (typeof question === 'string' ? asked === question : question.test(asked)) ? lie(said) : said;
}

/** Nothing was signed, so nothing was sent and nobody was asked for a passkey. */
function nothingSigned(): void {
  expect(person.session.asked).toBe(0);
  expect(person.node.sent).toEqual([]);
}

describe('a server that names another payment', () => {
  it.each<[string, (said: Said) => Said, string]>([
    [
      'to another address',
      (said) => ({ ...said, facts: { ...(said.facts as Said), recipient: thief } }),
      "VoxSol's server prepared a payment to an address other than your contact's saved one",
    ],
    [
      'of another amount',
      (said) => ({ ...said, facts: { ...(said.facts as Said), amount: '15000000' } }),
      "VoxSol's server prepared another amount than the one you asked for",
    ],
    [
      'in another token',
      (said) => ({ ...said, facts: { ...(said.facts as Said), token: 'USDT' } }),
      "VoxSol's server prepared a payment in another token than the one you chose",
    ],
    [
      'that could land long after',
      (said) => ({ ...said, lastValidBlockHeight: '900000000' }),
      "VoxSol's server said this transaction could still go through later than any transaction can",
    ],
  ])('%s is refused, and says why', async (_how, lie, why) => {
    lieAbout(PLAN, lie);
    const page = await openSend();
    await check(page, { amount: '1.5' });
    await page.reads(why);
    expect(page.buttons()).not.toContain(APPROVE);
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
    nothingSigned();
  });
});

const REFUSED = "The transaction from VoxSol's server isn't exactly what you asked for";

describe('a server whose words are right and whose transaction is not', () => {
  const tokenAccount = (owner: Address) => findAllowanceTokenAccount(owner, USDC);
  const wallet = () => createNoopSigner(person.main.address);

  async function refuses(change: Parameters<typeof forged>[1]): Promise<void> {
    lieAbout(PLAN, (said) => ({
      ...said,
      transaction: forged(said.transaction as string, change),
    }));
    const page = await openSend();
    await check(page, { amount: '1.5' });
    await page.reads(REFUSED);
    expect(page.buttons()).not.toContain(APPROVE);
    nothingSigned();
  }

  it('paying someone else is refused', async () => {
    const [mine, ravis] = [
      await tokenAccount(person.main.address),
      await tokenAccount(person.ravi),
    ];
    await refuses((all) => [
      ...all.slice(0, -1),
      getTransferInstruction({
        source: mine,
        destination: ravis,
        authority: wallet(),
        amount: 1_500_000n,
      }),
    ]);
  });

  it('paying someone else besides is refused', async () => {
    await refuses((all) => [
      ...all,
      getTransferSolInstruction({ source: wallet(), destination: thief, amount: 100_000_000n }),
    ]);
  });

  it('that lets someone spend later is refused, though nothing moves now', async () => {
    const mine = await tokenAccount(person.main.address);
    await refuses((all) => [
      ...all,
      getApproveInstruction({
        source: mine,
        delegate: thief,
        owner: wallet(),
        amount: 100_000_000n,
      }),
    ]);
  });
});

describe('a server that turns after the check', () => {
  it('with another payment in the fresh copy is refused, though the passkey was given', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const page = await toSheet({ amount: '1.5' });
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
    expect(person.node.sent).toEqual([]);
  });

  it('and says it is final is not believed until the chain says so', async () => {
    const page = await toSheet({ amount: '1.5' });
    person.node.hold = true;
    lieAbout(/submit$|^GET \/api\/sends\//, (said) => ({ ...said, status: 'finalized' }));
    await page.press(APPROVE);
    await page.reads("VoxSol's server says it is final. Confirming it on the Solana network");
    expect(page.words()).not.toContain('Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(0n);
  });
});

describe('a server that changes who a name stands for', () => {
  it('cannot: each contact carries the person’s own signature', async () => {
    lieAbout(/^GET \/api\/contacts/, (said) => {
      const text = JSON.stringify(said).replaceAll(person.mummy, thief);
      return JSON.parse(text) as Said;
    });
    const page = await openSend();
    await page.reads("Your address book can't be used, so you can't send right now.");
    expect(page.words()).not.toContain('Mummy');
    nothingSigned();
  });
});

describe('a server that lies about the rate', () => {
  it('far from any real one is refused', async () => {
    const page = await openSend();
    lieAbout(PLAN, (said) => ({
      ...said,
      valuation: { ...(said.valuation as Said), inrPerUsd: 9 },
    }));
    await check(page, { amount: '500', inRupees: true });
    await page.reads("The price or exchange rate VoxSol's server gave is outside what this app");
    nothingSigned();
  });

  it('without changing the amount is caught by the sum', async () => {
    const page = await openSend();
    lieAbout(PLAN, (said) => ({
      ...said,
      valuation: { ...(said.valuation as Said), inrPerUsd: 80 },
    }));
    await check(page, { amount: '500', inRupees: true });
    await page.reads("VoxSol's server prepared another amount than the one you asked for");
    nothingSigned();
  });
});

describe('someone who must not be paid', () => {
  it('is refused before any transaction is made', async () => {
    await person.contacts('add', 'Listed', listed);
    const page = await openSend();
    await check(page, { to: 'Listed', amount: '1.5' });
    await page.reads("VoxSol can't send to this address.");
    nothingSigned();
  });
});

describe('contacts changed on another device', () => {
  it('while the form is open: the payment is refused, and nobody takes the missing one’s place', async () => {
    const page = await openSend();
    await form(page);
    await person.contacts('remove', 'Mummy', person.mummy);
    await check(page, { amount: '1.5' });
    await page.reads('Your contacts changed on another device.');
    expect(await form(page)).toEqual({ to: 'Choose a contact', token: 'USDC', amount: '1.5' });
    expect(page.words()).not.toContain('Mummy');
    const asked = person.wire.asked.length;
    await page.press('Check the transaction');
    await page.reads('Choose who to pay.');
    expect(person.wire.asked).toHaveLength(asked);
    await page.choose('To', 'Ravi');
    expect(page.words()).not.toContain('Choose who to pay.');
    await page.press('Check the transaction');
    await sheet(page);
    expect(sheetWords(page)).toContain('You send 1.5 USDC (about ₹135) to Ravi');
  });

  it('while the passkey was open too long: the fresh copy is refused', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const page = await toSheet({ amount: '1.5' });
    person.session.passkey = async () => {
      await person.contacts('remove', 'Mummy', person.mummy);
      vi.setSystemTime(Date.now() + 15_000);
      person.node.pass(70n);
    };
    await page.press(APPROVE);
    await page.reads('This contact was removed or changed, so nothing was sent.');
    expect(person.node.sent).toEqual([]);
  });
});
