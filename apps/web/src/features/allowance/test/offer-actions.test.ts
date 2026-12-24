// The checked sheet a payment from the allowance opens: what a tap signs,
// what stops it, and what happens to it when the form, the chain or the page
// changes underneath. On the real Swig program (browser-world.tsx).

import { DOLLAR, tokenBalance, USDC } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asked } from '@/testing/fake-server';
import { openDeviceKeyStore } from '../device/store';
import { allowanceBrowser, ASHA, type AllowanceBrowser } from './browser-world';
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
import { fakeWaits, inTime } from './waits';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASK = '11111111-1111-4111-8111-111111111111';
let browser: AllowanceBrowser;
beforeEach(async () => {
  browser = await allowanceBrowser();
});

const payProps = (value = '1.5', requestId: string | null = null) =>
  offerProps(browser, { pay: payOf(browser, { value }), requestId });
const show = (requestId: string | null = null): Promise<OfferPage> =>
  showOffer(browser, payProps('1.5', requestId));

function received(): bigint {
  const usdc = browser.beta.contacts[0]?.usdc;
  return usdc === undefined ? 0n : tokenBalance(browser.beta.svm, usdc);
}

/** Moves this browser's clock on. The sheet is good for eight seconds. */
function later(seconds: number): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + seconds * 1_000 });
}

/** The payment goes out and is confirmed. */
async function lands(page: OfferPage): Promise<void> {
  const answered = await page.asked(ANSWERED);
  await page.hook.act(() => {
    answered.answer(200, { outcome: 'none' });
  });
  await page.says('confirmed');
}

describe('screening the person paid', () => {
  it.each<[string, string, (asked: Asked) => void]>([
    [
      'is on a list',
      'listed',
      (asked) => {
        asked.answer(200, { outcome: 'listed' });
      },
    ],
    [
      'cannot be checked',
      'cannot_say',
      (asked) => {
        asked.answer(200, { outcome: 'cannot_say' });
      },
    ],
    [
      'got a server error',
      'cannot_say',
      (asked) => {
        asked.answer(503, { error: 'down' });
      },
    ],
    [
      'got an answer that is not one',
      'cannot_say',
      (asked) => {
        asked.answer(200, { outcome: 'ok' });
      },
    ],
    [
      'got no answer',
      'cannot_say',
      (asked) => {
        asked.fail();
      },
    ],
  ])('keeps Approve off when the address %s', async (_why, outcome, answer) => {
    const page = await show();
    await page.open();
    const screened = await page.asked(SCREEN);
    await page.hook.act(() => {
      answer(screened);
    });
    await page.hook.until(() => page.sheet().machine.screen === outcome);
    expect(page.sheet().machine.canApprove).toBe(false);
    await page.approve();
    expect(page.sheet().machine.phase).toBe('sheet');
    expect(browser.node.sent).toHaveLength(0);
  });
});

describe('the tap', () => {
  it('checks an old sheet again instead of signing it, screening included', async () => {
    const page = await show();
    await page.openClear();
    later(9);
    await page.approve();
    await page.hook.until(() => page.sheet().machine.phase === 'sheet');
    expect(page.sheet().machine).toMatchObject({ screen: 'pending', canApprove: false });
    expect(browser.node.sent).toHaveLength(0);
    const again = await page.asked(SCREEN);
    await page.hook.act(() => {
      again.answer(200, { outcome: 'clear' });
    });
    await page.hook.until(() => page.sheet().machine.canApprove);
    await page.approve();
    await lands(page);
    expect(browser.node.sent).toHaveLength(1);
  });

  it('closes an old sheet that can no longer be paid', async () => {
    const page = await show();
    await page.openClear();
    browser.hold(USDC, 0n);
    later(9);
    await page.approve();
    await page.says('notSent');
    expect(browser.node.sent).toHaveLength(0);
  });

  it('waits for a second look when the figures have changed, then pays', async () => {
    const page = await show();
    await page.openClear();
    browser.hold(USDC, 9n * DOLLAR);
    const before = received();
    await page.approve();
    await page.hook.until(() => page.sheet().machine.phase === 'changed');
    expect(page.sheet().machine.canApprove).toBe(false);
    expect(page.sheet().machine.permit?.summary.spend?.held).toBe(9n * DOLLAR);
    await page.approve();
    expect(browser.node.sent).toHaveLength(0);
    await page.hook.act(page.sheet().onAck);
    expect(page.sheet().machine).toMatchObject({ phase: 'sheet', canApprove: true });
    await page.approve();
    await lands(page);
    expect(received() - before).toBe((3n * DOLLAR) / 2n);
  });

  it('refuses when the money has gone, and signs nothing', async () => {
    const page = await show();
    await page.openClear();
    browser.hold(USDC, DOLLAR);
    await page.approve();
    await page.hook.until(() => page.sheet().machine.phase === 'refused');
    expect(page.sheet().machine).toMatchObject({ code: 'more_than_held', canApprove: false });
    expect(await journalNow()).toEqual({ status: 'empty' });
    await page.hook.act(page.sheet().onCancel);
    expect(page.hook.now().kind).not.toBe('sheet');
  });

  it('refuses when the chain cannot be read again', async () => {
    const page = await show();
    await page.openClear();
    browser.node.failing.add('getMultipleAccounts');
    await page.approve();
    await page.hook.until(() => page.sheet().machine.phase === 'refused');
    expect(page.sheet().machine.code).toBe('chain_unavailable');
    expect(browser.node.sent).toHaveLength(0);
  });

  it('sends nothing once this phone’s key is gone', async () => {
    const page = await show();
    await page.openClear();
    const store = await openDeviceKeyStore();
    await store.delete(ASHA);
    await page.approve();
    await page.hook.until(
      () => page.hook.now().kind !== 'button' && browser.node.sent.length === 0,
    );
    expect(browser.node.sent).toHaveLength(0);
  });
});

describe('opening the sheet', () => {
  it('says it is getting ready, and opens one sheet however often it is tapped', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    await page.hook.act(onOpen);
    expect(page.hook.all.some((now) => now.kind === 'button' && now.opening)).toBe(true);
    await page.hook.act(onOpen);
    await page.hook.until((now) => now.kind === 'sheet');
    expect(browser.server.filter((row) => row.path === SCREEN)).toHaveLength(1);
    await page.hook.act(page.sheet().onCancel);
    expect(await page.button()).toMatchObject({ opening: false, sentence: null });
  });

  it('says why when the fee money ran low meanwhile', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    browser.setFeeMoney(1_999_999n);
    await page.hook.act(onOpen);
    await page.hook.until((now) => now.kind === 'note');
    expect(page.hook.now()).toMatchObject({ note: 'fee_low', sentence: null });
  });

  it('says so when the person has closed their account for the token meanwhile', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    browser.closePayee();
    await page.hook.act(onOpen);
    await page.hook.until((now) => now.kind === 'note');
    expect(page.hook.now()).toMatchObject({ note: 'payee_no_account', sentence: null });
  });

  it('says nothing was sent when the money went away meanwhile', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    browser.hold(USDC, 0n);
    await page.hook.act(onOpen);
    await page.says('notSent');
  });
});

describe('changing the form', () => {
  it('closes a sheet for the old amount, and opens one for the new', async () => {
    const page = await show();
    await page.openClear();
    await page.hook.render(payProps('0.5'));
    expect(page.hook.now().kind).not.toBe('sheet');
    const sheet = await page.open();
    expect(sheet.machine.permit?.summary.spend?.amount).toBe(DOLLAR / 2n);
  });

  it('drops a sheet still being prepared for the old amount', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    const release = browser.node.stall();
    await page.hook.act(onOpen);
    await page.hook.render(payProps('0.5'));
    release();
    await page.hook.until((now) => now.kind === 'button' && !now.opening);
    expect(page.hook.all.map((now) => now.kind)).not.toContain('sheet');
    expect(page.hook.now()).toMatchObject({ sentence: null });
    const sheet = await page.open();
    expect(sheet.machine.permit?.summary.spend?.amount).toBe(DOLLAR / 2n);
  });

  it('forgets that the last payment went through', async () => {
    const page = await show();
    await page.openClear();
    await page.approve();
    await lands(page);
    await page.hook.render(payProps('0.5'));
    await page.hook.until((now) => now.kind === 'button' && now.left === DOLLAR / 2n);
    expect(await page.button()).toMatchObject({ sentence: null });
  });

  it('claims the request the sheet was opened for, whatever the form says since', async () => {
    const page = await show(ASK);
    await page.openClear();
    const sheet = page.sheet();
    await page.hook.act(sheet.onApprove);
    await page.hook.render(payProps('0.5', '22222222-2222-4222-8222-222222222222'));
    const claim = await page.asked(CLAIM);
    expect(claim.body).toMatchObject({ requestId: ASK, baseUnits: '1500000' });
  });
});

describe('leaving and coming back', () => {
  it('drops a check nobody is waiting for', async () => {
    const page = await show();
    await page.open();
    const screened = await page.asked(SCREEN);
    await page.hook.leave();
    expect(screened.dropped()).toBe(true);
  });

  it('sends nothing when the page goes before the claim is answered', async () => {
    const page = await show(ASK);
    await page.openClear();
    await page.approve();
    const claim = await page.asked(CLAIM);
    await page.hook.leave();
    expect(claim.dropped()).toBe(true);
    expect(browser.node.sent).toHaveLength(0);
    expect((await journalNow()).status).toBe('ok');
  });

  it('follows a payment after a reload, and offers no second one', async () => {
    browser.node.hold = true;
    const page = await show();
    await page.openClear();
    await page.approve();
    await page.hook.until(() => browser.node.sent.length === 1);
    await page.hook.leave();

    fakeWaits();
    const back = await show();
    await back.hook.until((now) => now.kind === 'sheet');
    expect(back.sheet()).toMatchObject({
      sentence: null,
      machine: { kind: 'pay', phase: 'following', permit: null, canApprove: false },
    });
    await back.hook.act(back.sheet().onCancel);
    await back.approve();
    expect(back.sheet().machine.phase).toBe('following');
    browser.node.land();
    await inTime(back.hook, () => browser.server.some((row) => row.path === ANSWERED));
    const answered = await back.asked(ANSWERED);
    await back.hook.act(() => {
      answered.answer(200, { outcome: 'none' });
    });
    await inTime(back.hook, () => sentenceOf(back.hook.now()) === 'confirmed');
    expect(browser.node.sent).toHaveLength(1);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('offers it again after a reload when the payment had failed', async () => {
    browser.node.hold = true;
    const page = await show();
    await page.openClear();
    await page.approve();
    await page.hook.until(() => browser.node.sent.length === 1);
    await page.hook.leave();
    browser.hold(USDC, DOLLAR);
    browser.node.land();
    browser.hold(USDC, 10n * DOLLAR);
    const back = await show();
    await back.says('failed');
    expect(await back.button()).toMatchObject({ sentence: 'failed' });
  });
});
