// A payment from the allowance, whole: the screen's own hook, the browser's
// storage and connection, and the real Swig program. What VoxSol's server
// would say, the test says.

import { DOLLAR, tokenBalance, USDC } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asked } from '@/testing/fake-server';
import { allowanceBrowser, type AllowanceBrowser } from './browser-world';
import {
  ANSWERED,
  CLAIM,
  journalNow,
  offerProps,
  payOf,
  SCREEN,
  sentenceOf,
  showOffer,
  type OfferPage,
} from './offer-page';
import type { Sentence } from '../spend/offer-model';
import { fakeWaits, inTime, outlive } from './waits';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASK = '11111111-1111-4111-8111-111111111111';
const PAID = (3n * DOLLAR) / 2n;
let browser: AllowanceBrowser;
let before: bigint;
beforeEach(async () => {
  browser = await allowanceBrowser();
  before = received();
});

/** What the contact holds, in USDC's base units. */
function received(): bigint {
  const usdc = browser.beta.contacts[0]?.usdc;
  if (usdc === undefined) throw new Error('no contact');
  return tokenBalance(browser.beta.svm, usdc);
}

const show = (requestId: string | null): Promise<OfferPage> =>
  showOffer(browser, offerProps(browser, { pay: payOf(browser), requestId }));

/** From the button to the claim, or to the send when nobody asked for this payment. */
async function tapped(requestId: string | null): Promise<OfferPage> {
  const page = await show(requestId);
  await page.openClear();
  await page.approve();
  return page;
}

/** Lets blocks go by, 300 of them being more than a payment lives, until the page says how it ended. */
async function endsWith(page: OfferPage, sentence: Sentence, blocks = 300n): Promise<void> {
  if (blocks > 0n) browser.node.pass(blocks);
  await inTime(page.hook, () => sentenceOf(page.hook.now()) === sentence);
}

describe('paying a contact from the allowance', () => {
  it('goes from the button to money in the contact’s account', async () => {
    const page = await show(ASK);
    expect(await page.button()).toMatchObject({ left: 2n * DOLLAR, symbol: 'USDC', decimals: 6 });

    const sheet = await page.open();
    expect(sheet).toMatchObject({ name: 'Mummy', sentence: null });
    expect(sheet.machine).toMatchObject({ kind: 'pay', phase: 'sheet', screen: 'pending' });
    expect(sheet.machine.canApprove).toBe(false);
    expect(sheet.machine.permit?.summary.spend).toMatchObject({
      amount: PAID,
      contact: browser.friend,
      leftAfter: DOLLAR / 2n,
      held: 10n * DOLLAR,
    });

    const screened = await page.asked(SCREEN);
    expect(screened).toMatchObject({ method: 'POST', body: { address: browser.friend } });
    await page.hook.act(() => {
      screened.answer(200, { outcome: 'clear' });
    });
    await page.hook.until((now) => now.kind === 'sheet' && now.machine.canApprove);

    await page.approve();
    const claim = await page.asked(CLAIM);
    expect(browser.node.sent).toHaveLength(0);
    const journal = await journalNow();
    const row = journal.status === 'ok' ? journal.entries[0] : undefined;
    expect(row).toMatchObject({ operation: 'pay', config: browser.beta.plan.accounts.config });
    expect(claim.body).toEqual({ requestId: ASK, signature: row?.signature, baseUnits: '1500000' });
    await page.hook.act(() => {
      claim.answer(200, { outcome: 'claimed' });
    });

    const answered = await page.asked(ANSWERED);
    expect(answered.body).toEqual({ signature: row?.signature });
    expect(received() - before).toBe(PAID);
    await page.hook.act(() => {
      answered.answer(200, { outcome: 'marked' });
    });
    await page.says('confirmed');
    expect(browser.node.sent).toHaveLength(1);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('claims nothing when nobody asked for the payment', async () => {
    const page = await tapped(null);
    const answered = await page.asked(ANSWERED);
    expect(browser.server.map((row) => row.path)).not.toContain(CLAIM);
    expect(received() - before).toBe(PAID);
    // The payment stands whatever VoxSol's server makes of it.
    await page.hook.act(() => {
      answered.answer(500, {});
    });
    await page.says('confirmed');
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('pays once however often it is tapped', async () => {
    const page = await show(null);
    const sheet = await page.openClear();
    await page.hook.act(() => {
      sheet.onApprove();
      sheet.onApprove();
    });
    await page.hook.act(sheet.onApprove);
    await page.asked(ANSWERED);
    expect(browser.node.sent).toHaveLength(1);
    expect(received() - before).toBe(PAID);
  });

  it('shows it as on its way until the chain is final, and Cancel cannot hide it', async () => {
    fakeWaits();
    browser.node.stage = 'confirmed';
    const page = await tapped(null);
    await page.hook.until(() => browser.node.sent.length === 1);
    await outlive(browser.node, page.hook, 0n);
    expect(page.sheet()).toMatchObject({ sentence: null, machine: { phase: 'signing' } });
    await page.hook.act(page.sheet().onCancel);
    expect(page.sheet().machine.permit).not.toBeNull();
    expect((await journalNow()).status).toBe('ok');
    browser.node.stage = 'finalized';
    await inTime(page.hook, () => browser.server.some((row) => row.path === ANSWERED));
    (await page.asked(ANSWERED)).answer(200, { outcome: 'none' });
    await endsWith(page, 'confirmed', 0n);
  });
});

describe('a claim that does not go through', () => {
  it.each([
    [409, { error: 'already_claimed' }],
    [404, { error: 'not_found' }],
  ])('sends nothing when the server refuses it with %i', async (status, body) => {
    const page = await tapped(ASK);
    const claim = await page.asked(CLAIM);
    await page.hook.act(() => {
      claim.answer(status, body);
    });
    await page.says('notSent');
    expect((await page.button()).sentence).toBe('notSent');
    expect(browser.node.sent).toHaveLength(0);
    expect(await journalNow()).toEqual({ status: 'empty' });
    expect(received()).toBe(before);
  });

  it.each<[string, (claim: Asked) => void]>([
    [
      'a server error',
      (claim) => {
        claim.answer(500, { error: 'server' });
      },
    ],
    [
      'a refused session',
      (claim) => {
        claim.answer(401, { error: 'signed_out' });
      },
    ],
    [
      'too many requests',
      (claim) => {
        claim.answer(429, { error: 'slow_down' });
      },
    ],
    [
      'an answer that is not one',
      (claim) => {
        claim.answer(200, { outcome: 'maybe' });
      },
    ],
    [
      'no network',
      (claim) => {
        claim.fail();
      },
    ],
  ])('sends nothing and keeps the record after %s', async (_why, lose) => {
    fakeWaits();
    const page = await tapped(ASK);
    const claim = await page.asked(CLAIM);
    await page.hook.act(() => {
      lose(claim);
    });
    await outlive(browser.node, page.hook, 0n);
    expect(browser.node.sent).toHaveLength(0);
    expect((await journalNow()).status).toBe('ok');
    expect(page.sheet()).toMatchObject({ sentence: null, machine: { phase: 'signing' } });
    // Once the signed payment can no longer land, nothing was sent, and it may be tried again.
    await endsWith(page, 'failed');
    expect(await page.button()).toMatchObject({ sentence: 'failed' });
    expect(await journalNow()).toEqual({ status: 'empty' });
    expect(received()).toBe(before);
  });
});

describe('a payment the chain does not make', () => {
  it('says it failed when it landed and failed, and offers it again', async () => {
    const page = await show(null);
    await page.openClear();
    browser.node.meanwhile = () => {
      browser.hold(USDC, 0n);
    };
    await page.approve();
    await page.says('failed');
    expect((await page.button()).sentence).toBe('failed');
    expect(browser.node.sent).toHaveLength(1);
    expect(received()).toBe(before);
    expect(await journalNow()).toEqual({ status: 'empty' });
    expect(browser.server.map((row) => row.path)).not.toContain(ANSWERED);
  });

  it('says it failed once a payment the network dropped can no longer land', async () => {
    fakeWaits();
    browser.node.hold = true;
    const page = await tapped(null);
    await page.hook.until(() => browser.node.sent.length === 1);
    // 150 blocks to live, and 75 more to be sure: not a block sooner.
    await outlive(browser.node, page.hook, 225n);
    expect(page.sheet()).toMatchObject({ sentence: null, machine: { phase: 'signing' } });
    await endsWith(page, 'failed', 1n);
    expect(await journalNow()).toEqual({ status: 'empty' });
    expect(received()).toBe(before);
  });

  it('says it cannot tell when the node no longer keeps blocks that old', async () => {
    fakeWaits();
    browser.node.hold = true;
    const page = await tapped(null);
    await page.hook.until(() => browser.node.sent.length === 1);
    await endsWith(page, 'cannotTellPay', 20_000n);
    expect(page.hook.now().kind).toBe('sheet');
    await page.hook.act(page.sheet().onCancel);
    // It may have gone through, so the same payment is not offered again.
    expect(page.hook.now()).toEqual({ kind: 'sentence', sentence: 'cannotTellPay' });
    await page.hook.render(offerProps(browser, { pay: payOf(browser, { value: '0.5' }) }));
    expect(page.hook.now()).toEqual({ kind: 'sentence', sentence: 'cannotTellPay' });
  });

  it('follows a payment the node refused to take, since it may have it already', async () => {
    fakeWaits();
    const page = await show(ASK);
    await page.openClear();
    await page.approve();
    const claim = await page.asked(CLAIM);
    browser.hold(USDC, 0n);
    await page.hook.act(() => {
      claim.answer(200, { outcome: 'claimed' });
    });
    await inTime(page.hook, () => browser.node.calls.includes('sendTransaction'));
    await outlive(browser.node, page.hook, 0n);
    expect(page.sheet()).toMatchObject({ sentence: null, machine: { phase: 'signing' } });
    expect((await journalNow()).status).toBe('ok');
    await endsWith(page, 'failed');
  });
});
