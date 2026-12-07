import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { resolveSendAmount, type PriceSnapshot } from '../amount';
import { approvalFor, sameSend, type SendChoice } from '../approval';
import { MAX_RECIPIENT_ACCOUNT_DEPOSIT, SEND_FEE_CEILING } from '../ceilings';
import type { SendFacts } from '../contract';
import { bytesAddress } from './chain-fixtures';

const WALLET = bytesAddress(1);
const MUMMY = bytesAddress(2);
const ATTACKER = bytesAddress(3);
const PRICES: PriceSnapshot = { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 };

function facts(overrides: Partial<SendFacts> = {}): SendFacts {
  return {
    token: 'USDC',
    mint: TOKENS.USDC.mint as SendFacts['mint'],
    amount: '5000000',
    recipient: MUMMY,
    opensAccount: true,
    accountDeposit: '1488440',
    networkFee: '5000',
    ...overrides,
  };
}

const CHOICE: SendChoice = {
  contact: { name: 'Mummy', address: MUMMY },
  token: 'USDC',
  amount: { value: '5', unit: 'token' },
};

describe('approvalFor', () => {
  it('builds the approval from the choice, the book and the wallet, with the app’s ceilings', () => {
    expect(approvalFor(CHOICE, WALLET, { facts: facts(), prices: PRICES })).toEqual({
      ok: true,
      approval: {
        kind: 'send',
        wallet: WALLET,
        token: 'USDC',
        amount: 5_000_000n,
        recipient: MUMMY,
        maxNetworkFee: SEND_FEE_CEILING,
        accountDeposit: MAX_RECIPIENT_ACCOUNT_DEPOSIT,
      },
    });
  });

  it('never takes a ceiling from the server: a huge stated fee or deposit changes nothing', () => {
    const greedy = facts({ networkFee: '900000000', accountDeposit: '900000000' });
    const outcome = approvalFor(CHOICE, WALLET, { facts: greedy, prices: PRICES });
    expect(outcome.ok && outcome.approval.maxNetworkFee).toBe(SEND_FEE_CEILING);
    expect(outcome.ok && outcome.approval.accountDeposit).toBe(MAX_RECIPIENT_ACCOUNT_DEPOSIT);
  });

  it('allows no deposit at all for SOL', () => {
    const sol: SendChoice = { ...CHOICE, token: 'SOL', amount: { value: '0.05', unit: 'token' } };
    const solFacts = facts({
      token: 'SOL',
      mint: TOKENS.SOL.mint as SendFacts['mint'],
      amount: '50000000',
    });
    const outcome = approvalFor(sol, WALLET, { facts: solFacts, prices: PRICES });
    expect(outcome.ok && outcome.approval.accountDeposit).toBe(0n);
  });

  it('refuses a server that names another recipient', () => {
    expect(
      approvalFor(CHOICE, WALLET, { facts: facts({ recipient: ATTACKER }), prices: PRICES }),
    ).toEqual({
      ok: false,
      mismatch: 'recipient',
    });
  });

  it('refuses another token, or the right symbol with another mint', () => {
    const usdt = facts({ token: 'USDT', mint: TOKENS.USDT.mint as SendFacts['mint'] });
    expect(approvalFor(CHOICE, WALLET, { facts: usdt, prices: PRICES })).toEqual({
      ok: false,
      mismatch: 'token',
    });
    const fakeMint = facts({ mint: ATTACKER });
    expect(approvalFor(CHOICE, WALLET, { facts: fakeMint, prices: PRICES })).toEqual({
      ok: false,
      mismatch: 'token',
    });
  });

  it('refuses another amount than the one typed', () => {
    expect(
      approvalFor(CHOICE, WALLET, { facts: facts({ amount: '5000001' }), prices: PRICES }),
    ).toEqual({
      ok: false,
      mismatch: 'amount',
    });
  });

  it('takes a rupee amount from the server only when its own prices give exactly that amount', () => {
    const rupees: SendChoice = { ...CHOICE, amount: { value: '500', unit: 'inr' } };
    const right = approvalFor(rupees, WALLET, {
      facts: facts({ amount: '5555555' }),
      prices: PRICES,
    });
    expect(right.ok && right.approval.amount).toBe(5_555_555n);
    const padded = approvalFor(rupees, WALLET, {
      facts: facts({ amount: '6000000' }),
      prices: PRICES,
    });
    expect(padded).toEqual({ ok: false, mismatch: 'amount' });
  });

  it('never converts rupees into SOL, whatever price the server states', () => {
    const rupees: SendChoice = { ...CHOICE, token: 'SOL', amount: { value: '500', unit: 'inr' } };
    const lowball = { usdPrices: { ...PRICES.usdPrices, SOL: 0.5 }, inrPerUsd: 90 };
    // At $0.50 a SOL, ₹500 would be 11.1 SOL reading "about ₹500": SOL is sent by its own amount only.
    const claim = {
      facts: facts({
        token: 'SOL',
        mint: TOKENS.SOL.mint as SendFacts['mint'],
        amount: '11111111111',
      }),
      prices: lowball,
    };
    expect(approvalFor(rupees, WALLET, claim)).toEqual({
      ok: false,
      valuation: 'token_not_pegged',
    });
  });
});

describe('a rupee or dollar amount', () => {
  const rupees: SendChoice = { ...CHOICE, amount: { value: '500', unit: 'inr' } };
  const converted = facts({ amount: '5555555' });

  it('is refused for SOL, which is sent by its own amount only', () => {
    const sol: SendChoice = { ...rupees, token: 'SOL' };
    const solFacts = facts({ token: 'SOL', mint: TOKENS.SOL.mint as SendFacts['mint'] });
    expect(approvalFor(sol, WALLET, { facts: solFacts, prices: PRICES })).toEqual({
      ok: false,
      valuation: 'token_not_pegged',
    });
  });

  it('is refused when the server prices USDC away from one dollar', () => {
    const offPeg = { ...PRICES, usdPrices: { ...PRICES.usdPrices, USDC: 0.97 } };
    expect(approvalFor(rupees, WALLET, { facts: converted, prices: offPeg })).toEqual({
      ok: false,
      valuation: 'rate_out_of_band',
    });
  });

  it('is refused at a rupee rate outside 80 to 105, and accepted at either end', () => {
    for (const [rate, ok] of [
      [79.99, false],
      [80, true],
      [105, true],
      [105.01, false],
    ] as const) {
      const prices = { ...PRICES, inrPerUsd: rate };
      const converted = resolveSendAmount(rupees.amount, 'USDC', prices);
      const amount = converted.ok ? converted.baseUnits.toString() : '1';
      const outcome = approvalFor(rupees, WALLET, { facts: facts({ amount }), prices });
      expect(outcome.ok || ('valuation' in outcome && outcome.valuation), String(rate)).toBe(
        ok ? true : 'rate_out_of_band',
      );
    }
  });

  it('in dollars needs no rupee rate at all', () => {
    const dollars: SendChoice = { ...CHOICE, amount: { value: '5', unit: 'usd' } };
    const outcome = approvalFor(dollars, WALLET, {
      facts: facts({ amount: '5000000' }),
      prices: { ...PRICES, inrPerUsd: null },
    });
    expect(outcome.ok && outcome.approval.amount).toBe(5_000_000n);
  });
});

describe('sameSend', () => {
  it('passes a fresh transaction for the same send, and names what differs otherwise', () => {
    const outcome = approvalFor(CHOICE, WALLET, { facts: facts(), prices: PRICES });
    if (!outcome.ok) throw new Error('no approval');
    expect(
      sameSend(outcome.approval, facts({ opensAccount: false, accountDeposit: '0' })),
    ).toBeNull();
    expect(sameSend(outcome.approval, facts({ recipient: ATTACKER }))).toBe('recipient');
    expect(sameSend(outcome.approval, facts({ amount: '1' }))).toBe('amount');
    expect(sameSend(outcome.approval, facts({ mint: ATTACKER }))).toBe('token');
  });
});
