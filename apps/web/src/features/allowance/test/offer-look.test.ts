// When a form may be paid from the allowance: what the button offers, when
// it says why not, and when it stays quiet. Read from the real Swig program.

import { DOLLAR, USDC, USDT, WSOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserChain } from '@/features/chain/browser-chain';
import { openDeviceKeyStore } from '../device/store';
import { allowanceJournal } from '../gate/journal';
import { buttonLook, prepareSpend, type LookInput } from '../spend/offer-look';
import type { PayOffer, TradeOffer } from '../spend/offer-props';
import { allowanceBrowser, ASHA, holdingsNow, type AllowanceBrowser } from './browser-world';
import { NODE_URL, swigOnMainnet } from './lite-node';
import { payOf } from './offer-page';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const HIDDEN = { kind: 'hidden' };
const STRANGER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
let browser: AllowanceBrowser;
beforeEach(async () => {
  browser = await allowanceBrowser();
});

function input(over: Partial<LookInput>): LookInput {
  return {
    chain: createBrowserChain([NODE_URL], { pause: () => Promise.resolve() }),
    userId: ASHA,
    holdings: holdingsNow(),
    pay: null,
    trade: null,
    signal: new AbortController().signal,
    ...over,
  };
}

const pay = (over: Partial<PayOffer> = {}, rest: Partial<LookInput> = {}) =>
  input({ pay: payOf(browser, over), ...rest });

function swap(over: Partial<TradeOffer> = {}, rest: Partial<LookInput> = {}): LookInput {
  return input({ trade: { from: 'USDC', to: 'SOL', value: '1', unit: 'token', ...over }, ...rest });
}

describe('a form the allowance can pay', () => {
  it.each<[string, Partial<PayOffer>, string, bigint]>([
    ['an amount of a token', { value: '1.5' }, 'USDC', 1_500_000n],
    ['the whole of today’s limit', { value: '2' }, 'USDC', 2_000_000n],
    ['the other dollar', { value: '1.8', token: 'USDT' }, 'USDT', 1_800_000n],
    ['rupees, at the portfolio’s rate', { value: '90', unit: 'inr' }, 'USDC', 1_000_000n],
    ['dollars', { value: '0.5', unit: 'usd' }, 'USDC', 500_000n],
  ])('offers a payment of %s', async (_what, over, symbol, amount) => {
    expect(await buttonLook(pay(over))).toEqual({
      kind: 'ready',
      left: 2n * DOLLAR,
      symbol,
      decimals: 6,
    });
    expect(await prepareSpend(pay(over))).toEqual({
      role: 'pay',
      amount,
      mint: symbol === 'USDT' ? USDT : USDC,
      decimals: 6,
      symbol,
      outputMint: null,
      contact: browser.friend,
      name: 'Mummy',
      sol: null,
    });
  });

  it('offers a swap, with what is left of the token sold', async () => {
    expect(await buttonLook(swap({ value: '3' }))).toEqual({
      kind: 'ready',
      left: 3n * DOLLAR,
      symbol: 'USDC',
      decimals: 6,
    });
    expect(await prepareSpend(swap())).toMatchObject({
      role: 'trade',
      amount: DOLLAR,
      mint: USDC,
      outputMint: WSOL,
      contact: null,
      name: null,
    });
  });

  it('prices rupees of SOL from the feed and the portfolio together', async () => {
    const asked = swap({ from: 'SOL', to: 'USDC', value: '100', unit: 'inr' });
    // $150 and its 15 cents of doubt, at ₹102 a dollar: ₹15,315.30 for one SOL.
    expect(await prepareSpend(asked)).toMatchObject({
      amount: 6_529_418n,
      sol: { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n },
    });
    expect(await buttonLook(asked)).toMatchObject({ kind: 'ready', symbol: 'SOL', decimals: 9 });
  });
});

describe('a form the allowance cannot pay', () => {
  it.each<[string, () => LookInput]>([
    ['more than today’s limit', () => pay({ value: '2.000001' })],
    [
      'more than it may ever pay, though today allows it',
      () => pay({ value: '1.9', token: 'USDT' }),
    ],
    ['rupees past today’s limit', () => pay({ value: '181', unit: 'inr' })],
    ['a swap past today’s limit', () => swap({ value: '3.000001' })],
    ['someone who is not in it', () => pay({ contact: STRANGER })],
    ['an address that is not one', () => pay({ contact: 'mummy' })],
    ['SOL to a person', () => pay({ token: 'SOL', value: '0.001' })],
    ['no amount', () => pay({ value: ' ' })],
    ['an amount of nothing', () => pay({ value: '0' })],
    ['words for an amount', () => pay({ value: 'one' })],
    ['more decimals than the token has', () => pay({ value: '1.0000001' })],
    ['a token for itself', () => swap({ to: 'USDC' })],
    ['dollars of SOL', () => swap({ from: 'SOL', to: 'USDC', value: '1', unit: 'usd' })],
    [
      'rupees before the portfolio has come',
      () => pay({ value: '90', unit: 'inr' }, { holdings: null }),
    ],
    [
      'rupees of SOL before the portfolio has come',
      () => swap({ from: 'SOL', to: 'USDC', value: '100', unit: 'inr' }, { holdings: null }),
    ],
    ['nothing at all', () => input({})],
    ['a payment and a swap at once', () => pay({}, { trade: swap().trade })],
    ['a page that has moved on', () => pay({}, { signal: AbortSignal.abort() })],
    ['another person on this phone', () => pay({}, { userId: 'did:privy:ravi' })],
  ])('stays quiet for %s', async (_what, asked) => {
    expect(await buttonLook(asked())).toEqual(HIDDEN);
  });

  it('stays quiet when it holds less than the amount', async () => {
    browser.hold(USDC, DOLLAR);
    expect(await buttonLook(pay({ value: '1.000001' }))).toEqual(HIDDEN);
    expect(await buttonLook(pay({ value: '1' }))).toMatchObject({ kind: 'ready' });
  });

  it('stays quiet when the two prices for SOL disagree, or there is only one', async () => {
    const asked = swap({ from: 'SOL', to: 'USDC', value: '100', unit: 'inr' });
    const holdings = holdingsNow();
    const dearer = holdings.tokens.map((row) =>
      row.symbol === 'SOL' ? { ...row, price: 16_000 } : row,
    );
    expect(await buttonLook({ ...asked, holdings: { ...holdings, tokens: dearer } })).toEqual(
      HIDDEN,
    );
    browser.node.accounts.set('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE' as never, null);
    expect(await buttonLook(asked)).toEqual(HIDDEN);
  });

  it('stays quiet on a phone without the key', async () => {
    await (await openDeviceKeyStore()).delete(ASHA);
    expect(await buttonLook(pay())).toEqual(HIDDEN);
  });

  it('stays quiet when the account is gone', async () => {
    browser.node.accounts.set(browser.beta.plan.accounts.config, null);
    expect(await buttonLook(pay())).toEqual(HIDDEN);
  });

  it('stays quiet while an earlier transaction is not settled', async () => {
    const put = {
      userId: ASHA,
      operation: 'stop' as const,
      config: browser.beta.plan.accounts.config,
      signature: '5'.repeat(88),
      signedWire: new Uint8Array(8),
      lastValidBlockHeight: 1n,
      committedAtMs: 1,
    };
    await allowanceJournal().put(put);
    expect(await buttonLook(pay())).toEqual(HIDDEN);
    await allowanceJournal().remove(put.signature);
    expect(await buttonLook(pay())).toMatchObject({ kind: 'ready' });
  });

  it.each(['getMultipleAccounts', 'getAccountInfo', 'getMinimumBalanceForRentExemption'])(
    'stays quiet when the node will not answer %s',
    async (method) => {
      browser.node.failing.add(method);
      expect(await buttonLook(pay())).toEqual(HIDDEN);
    },
  );
});

describe('a form the allowance would pay, but for one thing', () => {
  it('says the fee money is low, below 0.002 SOL', async () => {
    browser.setFeeMoney(2_000_000n);
    expect(await buttonLook(pay())).toMatchObject({ kind: 'ready' });
    browser.setFeeMoney(1_999_999n);
    expect(await buttonLook(pay())).toEqual({ kind: 'note', note: 'fee_low' });
    expect(await buttonLook(swap())).toEqual({ kind: 'note', note: 'fee_low' });
  });

  it('says the person has no account for the token', async () => {
    browser.closePayee();
    expect(await buttonLook(pay())).toEqual({ kind: 'note', note: 'payee_no_account' });
    expect(await buttonLook(pay({ token: 'USDT' }))).toMatchObject({ kind: 'ready' });
  });

  it('says it is paused once Swig is not the build VoxSol checked', async () => {
    for (const [at, account] of swigOnMainnet(1n)) browser.node.accounts.set(at, account);
    browser.setFeeMoney(0n);
    expect(await buttonLook(pay())).toEqual({ kind: 'note', note: 'paused' });
    expect(await buttonLook(swap())).toEqual({ kind: 'note', note: 'paused' });
  });
});
