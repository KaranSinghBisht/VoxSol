// The allowance's offer as Send, Swap and Ask show it: its button, its
// checked sheet and what it says at the end, read and pressed on the page.
// The money moves on the real Swig program (browser-world.tsx).

import { getBase64Decoder, type Address } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { DOLLAR, tokenBalance, USDC, USDT, WSOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asked } from '@/testing/fake-server';
import { openPage, type Page, type PageOptions } from '@/testing/open-page';
import { SWIG_DEPLOY_SLOT } from '../constants';
import type { OfferProps, OfferStatus } from '../spend/offer-props';
import { AllowanceOffer } from '../spend/offer-slot';
import { allowanceBrowser, type AllowanceBrowser } from './browser-world';
import { swigOnMainnet } from './lite-node';
import { ANSWERED, journalNow, offerProps, payOf, ROUTE, SCREEN } from './offer-page';
import { moved } from './spend-craft';
import { routeInstruction } from './spend-route';
import { closes, pressHeld } from './waits';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const PAY = 'Pay from the AI allowance';
const LEFT = '2 USDC left today. No passkey needed.';
const SHEET = 'From your AI allowance';
const CONFIRMED = 'Solana has confirmed it.';
const PAID = (3n * DOLLAR) / 2n;

let browser: AllowanceBrowser;
let statuses: OfferStatus[];
beforeEach(async () => {
  browser = await allowanceBrowser();
  statuses = [];
});

const status = () => statuses.at(-1);

function received(): bigint {
  const usdc = browser.beta.contacts[0]?.usdc;
  return usdc === undefined ? 0n : tokenBalance(browser.beta.svm, usdc);
}

function open(
  props: Partial<OfferProps> = {},
  options: Pick<PageOptions, 'locale'> = {},
): Promise<Page> {
  const onStatus = (next: OfferStatus) => void statuses.push(next);
  const given = { ...offerProps(browser, { pay: payOf(browser) }), onStatus, ...props };
  return openPage(<AllowanceOffer {...given} />, { ...options, around: browser.around });
}

/** Waits for the page's next request to a route, and answers it. */
async function answers(page: Page, path: string, body: unknown): Promise<void> {
  const open = (): Asked | undefined =>
    browser.server.findLast((row) => row.path === path && !row.dropped());
  await page.until(() => open() !== undefined);
  await page.act(() => {
    open()?.answer(200, body);
  });
}

/** From the button to a sheet that can be approved. */
async function checked(page: Page): Promise<void> {
  await page.reads(LEFT);
  await page.press(PAY);
  await page.reads(SHEET);
  await answers(page, SCREEN, { outcome: 'clear' });
  await page.until(() => !page.button('Approve').off);
}

describe('paying from the allowance on the page', () => {
  it('goes from the button to “Solana has confirmed it”', async () => {
    const page = await open();
    const before = received();
    await page.reads(LEFT);
    expect(status()).toBe('offer');
    expect(page.buttons()).toEqual([PAY]);
    await page.press(PAY);
    await page.reads(SHEET);
    expect(status()).toBe('sheet');
    expect(page.words()).toMatch(/1\.5 USDC \(about ₹135(\.00)?\)/);
    expect(page.words()).toContain('Mummy');
    expect(page.words()).toContain(`Full address ${browser.friend}`);
    expect(page.words()).toContain('0.5 USDC left today afterwards.');
    expect(page.words()).not.toContain('price unavailable');
    expect(page.button('Approve').off).toBe(true);
    await answers(page, SCREEN, { outcome: 'clear' });
    await page.until(() => !page.button('Approve').off);
    await pressHeld(browser.node, page, 'Approve', 'Sent. Waiting for Solana to confirm…');
    expect(page.button('Approve').off).toBe(true);
    expect(page.buttons()).not.toContain('Cancel');
    expect(received()).toBe(before);
    browser.node.land();
    await answers(page, ANSWERED, { outcome: 'none' });
    await page.reads(CONFIRMED);
    expect(page.words()).toBe(`1.5 USDC to Mummy. ${CONFIRMED}`);
    expect(page.focused()).toBe(page.words());
    expect(page.buttons()).toEqual([]);
    expect(status()).toBe('settled');
    expect(received() - before).toBe(PAID);
  });

  it('goes back to the button on Cancel, and sends nothing', async () => {
    const page = await open();
    await checked(page);
    await page.press('Cancel');
    await page.reads(LEFT);
    expect(page.buttons()).toEqual([PAY]);
    expect(status()).toBe('offer');
    expect(browser.node.sent).toHaveLength(0);
  });

  it('says so in Hindi', async () => {
    const page = await open({}, { locale: 'hi' });
    await page.reads('आज 2 USDC बचा है। पासकी की ज़रूरत नहीं।');
    await page.press('AI allowance से भुगतान करें');
    await page.reads('आपके AI allowance से');
    expect(page.words()).toContain('लगभग ₹135');
    await answers(page, SCREEN, { outcome: 'clear' });
    await page.until(() => !page.button('मंज़ूरी दें').off);
    await page.press('मंज़ूरी दें');
    await answers(page, ANSWERED, { outcome: 'none' });
    await page.reads('Solana ने इसकी पुष्टि कर दी है।');
  });

  it.each([
    ['listed', 'This address is on a sanctions list, so this payment stops.'],
    ['cannot_say', 'We could not check this address, so this payment stops.'],
  ])('says why it stops when screening answers %s', async (outcome, words) => {
    const page = await open();
    await page.reads(LEFT);
    await page.press(PAY);
    await page.reads(SHEET);
    await answers(page, SCREEN, { outcome });
    await page.reads(words);
    expect(page.button('Approve').off).toBe(true);
    await page.press('Approve');
    expect(browser.node.sent).toHaveLength(0);
    await page.press('Cancel');
    await page.reads(LEFT);
  });

  it('asks to look again when the figures changed under the sheet', async () => {
    const page = await open();
    await checked(page);
    browser.hold(USDC, 9n * DOLLAR);
    await page.press('Approve');
    await page.until(() => page.buttons().includes('Look again'));
    expect(page.button('Approve').off).toBe(true);
    expect(browser.node.sent).toHaveLength(0);
    await page.press('Look again');
    await page.until(() => !page.button('Approve').off);
    await page.press('Approve');
    await answers(page, ANSWERED, { outcome: 'none' });
    await page.reads(CONFIRMED);
  });

  it('says nothing was sent when the money has gone', async () => {
    const page = await open();
    await checked(page);
    browser.hold(USDC, DOLLAR);
    await page.press('Approve');
    await page.reads('Nothing was sent.');
    expect(page.button('Approve').off).toBe(true);
    expect(browser.node.sent).toHaveLength(0);
    await page.press('Cancel');
    await page.until(() => !page.words().includes(SHEET));
  });

  it('offers it again when it landed and failed', async () => {
    const page = await open();
    await checked(page);
    browser.node.decide = () => false;
    await page.press('Approve');
    await page.reads('That did not go through. Nothing was sent from the allowance.');
    await page.reads(LEFT);
    expect(page.buttons()).toEqual([PAY]);
    expect(status()).toBe('offer');
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('follows a payment after a reload without offering another', async () => {
    const page = await open();
    await checked(page);
    await pressHeld(browser.node, page, 'Approve', 'Sent. Waiting for Solana to confirm…');
    await closes(page);
    const back = await open();
    await back.reads('A payment from this allowance was signed.');
    expect(back.buttons()).toEqual([]);
    browser.node.land();
    await answers(back, ANSWERED, { outcome: 'none' });
    await back.reads(CONFIRMED);
    expect(browser.node.sent).toHaveLength(1);
  });
});

describe('swapping from the allowance on the page', () => {
  const MINTS = { SOL: WSOL, USDC, USDT } as const;

  /** One USDC for another token: Jupiter's route, and what the simulation makes of it. */
  async function routed(to: 'SOL' | 'USDT', quoted: bigint, minimum: bigint, arrives: bigint) {
    const { wallet } = browser.beta.plan.accounts;
    const account = (mint: Address) => findAllowanceTokenAccount(wallet, mint);
    const [source, destination] = await Promise.all([account(USDC), account(MINTS[to])]);
    const lamports = to === 'SOL' ? { lamports: arrives } : {};
    browser.node.setCraft(
      moved(browser.beta.svm, [
        { at: source, tokens: -DOLLAR },
        { at: destination, tokens: arrives, ...lamports },
      ]),
    );
    browser.node.decide = () => true;
    const swap = routeInstruction({
      wallet,
      source,
      destination,
      sourceMint: USDC,
      destinationMint: MINTS[to],
      inAmount: DOLLAR,
      quotedOutAmount: quoted,
    });
    return {
      inputMint: USDC,
      outputMint: MINTS[to],
      inAmount: DOLLAR.toString(),
      outAmount: quoted.toString(),
      minimum: minimum.toString(),
      venues: ['Meteora DLMM'],
      setup: [],
      swap: { ...swap, data: getBase64Decoder().decode(swap.data) },
      cleanup: null,
      other: [],
      tables: {},
    };
  }

  const swapping = (to: 'SOL' | 'USDT', locale: PageOptions['locale'] = 'en') =>
    open({ pay: null, trade: { from: 'USDC', to, value: '1', unit: 'token' } }, { locale });

  it.each([
    ['USDT', 1_000_000n, 998_000n, 999_000n, 'at least 0.998 USDT (about ₹90)'],
    ['USDT', 1_000_000n, 998_000n, 1_002_000n, 'at least 0.998 USDT (about ₹90)'],
    ['SOL', 6_650_000n, 6_620_000n, 6_648_000n, 'at least 0.00662 SOL (about ₹89)'],
  ] as const)(
    'promises only the minimum of a swap to %s, whatever the simulation gave',
    async (to, quoted, minimum, arrives, words) => {
      const page = await swapping(to);
      await page.reads('3 USDC left today. No passkey needed.');
      await page.press('Swap with the AI allowance');
      await answers(page, ROUTE, await routed(to, quoted, minimum, arrives));
      await page.reads(SHEET);
      expect(page.words()).toContain('You swap 1 USDC (about ₹90) on Jupiter and receive');
      expect(page.words()).toContain(words);
      expect(page.words()).toContain('2 USDC left today afterwards.');
      await page.press('Approve');
      await answers(page, ANSWERED, { outcome: 'none' });
      await page.reads(CONFIRMED);
      // What was asked for, and no figure for what came back: nobody has read that yet.
      expect(page.words()).toBe(`1 USDC to ${to}. ${CONFIRMED}`);
      expect(page.focused()).toBe(page.words());
      expect(page.buttons()).toEqual([]);
      expect(status()).toBe('settled');
    },
  );
});

describe('when the allowance cannot pay', () => {
  it('says the fee money is low', async () => {
    browser.setFeeMoney(1_999_999n);
    const page = await open();
    await page.reads('The fee money is low. Stop the allowance and set it up again.');
    expect(page.buttons()).toEqual([]);
    expect(status()).toBe('none');
  });

  it('says the person has no account for the token', async () => {
    browser.closePayee();
    const page = await open();
    await page.reads('This person has no account for that token.');
    expect(status()).toBe('none');
  });

  it('says it is paused when Swig was replaced', async () => {
    for (const [at, account] of swigOnMainnet(SWIG_DEPLOY_SLOT + 1n)) {
      browser.node.accounts.set(at, account);
    }
    const page = await open();
    await page.reads('The AI allowance is paused.');
    expect(status()).toBe('none');
  });

  it('stays out of the way for more than it may spend', async () => {
    const page = await open({ pay: payOf(browser, { value: '2.01' }) });
    await page.until(() => status() === 'none');
    expect(page.words()).toBe('');
  });
});

describe('the offer Ask opens', () => {
  it('opens its sheet by itself, once, and approves nothing', async () => {
    const page = await open({ opensItself: true });
    await page.reads(SHEET);
    await answers(page, SCREEN, { outcome: 'clear' });
    await page.until(() => !page.button('Approve').off);
    expect(browser.node.sent).toHaveLength(0);
    await page.press('Cancel');
    await page.reads(LEFT);
    for (let looks = 0; looks < 20; looks += 1) await page.act(() => undefined);
    expect(page.words()).not.toContain(SHEET);
    expect(page.buttons()).toEqual([PAY]);
  });

  it('says it is looking until the allowance has answered', async () => {
    const release = browser.node.stall();
    const page = await open({ opensItself: true });
    await page.reads('Checking whether your AI allowance can do this…');
    expect(status()).toBe('looking');
    release();
    await page.reads(SHEET);
  });
});
