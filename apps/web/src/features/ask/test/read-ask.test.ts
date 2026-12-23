import { describe, expect, it } from 'vitest';
import type { Holdings } from '@/features/portfolio/holdings';
import { snapshotOf, type PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';
import type { PortfolioView } from '@/features/portfolio/portfolio-view';
import { handoffOf, payableNames, readAsk } from '../read-ask';
import { spotAnswer } from '../spot-answer';

const TEXT = 'send 2 SOL to Rahul Verma';

describe('readAsk', () => {
  it('reads a send the way voice does, and hands off the typed text unchanged', () => {
    const reading = readAsk(TEXT, { contacts: ['Rahul Verma'] }, true);
    expect(reading.target).toBe('send');
    expect(reading.words.key).toBe('reading.send_token');
    expect(reading.namesPending).toBe(false);
    expect(handoffOf(reading.target, TEXT)).toEqual({ target: 'send', text: TEXT });
  });

  it('does not treat a missing name as unknown while the book is not ready', () => {
    const reading = readAsk(TEXT, { contacts: [] }, false);
    expect(reading.namesPending).toBe(true);
    expect(reading.target).toBeNull();
  });

  it('answers a price and a balance in words, and offers neither to Send or Swap', () => {
    const price = readAsk("what's the price of SOL", { contacts: [] }, true);
    const balance = readAsk('how much SOL do I have', { contacts: [] }, true);
    expect(price.intent).toEqual({ type: 'get_price', token: 'SOL' });
    expect(price.target).toBeNull();
    expect(handoffOf(price.target, "what's the price of SOL")).toBeNull();
    expect(balance.intent).toEqual({ type: 'get_portfolio' });
    expect(balance.target).toBeNull();
  });

  it('keeps the parser reason when the words are not a command', () => {
    const reading = readAsk('hello', { contacts: [] }, true);
    expect(reading.intent).toEqual({ type: 'unknown', reason: 'not_understood' });
    expect(reading.namesPending).toBe(false);
  });
});

describe('payableNames', () => {
  it('skips a contact set aside, and a name the parser would refuse', () => {
    expect(
      payableNames([
        { name: 'Mummy', setAside: null },
        { name: 'Rahul', setAside: 'duplicate' },
        { name: '', setAside: null },
      ]),
    ).toEqual(['Mummy']);
  });
});

const SOL = {
  symbol: 'SOL' as const,
  amount: '1.5' as const,
  price: 150,
  value: 225,
  change24hPct: null,
};

function holdings(pricesUnavailable = false): Holdings {
  return {
    currency: 'INR',
    fxDate: null,
    total: 225,
    change24hPct: null,
    partial: false,
    pricesUnavailable,
    tokens: [SOL],
    allowance: { state: 'none' },
  };
}

function ready(pricesUnavailable = false): PortfolioSnapshot {
  return snapshotOf({
    state: 'ready',
    updatedAt: 0,
    problem: null,
    holdings: holdings(pricesUnavailable),
  });
}

describe('spotAnswer', () => {
  it('says the portfolio has not loaded, instead of inventing a balance', () => {
    expect(spotAnswer({ type: 'get_portfolio' }, { status: 'pending' })).toEqual({
      kind: 'not-loaded',
    });
    expect(spotAnswer({ type: 'get_price', token: 'SOL' }, { status: 'pending' })).toEqual({
      kind: 'not-loaded',
    });
  });

  it("names the AI allowance's money too, marked, since the wallet can't send it", () => {
    const usdc = { symbol: 'USDC', amount: '2', price: 90, value: 180, change24hPct: 0 } as const;
    const loaded = snapshotOf({
      state: 'ready',
      updatedAt: 0,
      problem: null,
      holdings: { ...holdings(), allowance: { state: 'held', value: 180, tokens: [usdc] } },
    });
    expect(spotAnswer({ type: 'get_portfolio' }, loaded)).toEqual({
      kind: 'balance',
      lines: [
        { symbol: 'SOL', amount: '1.5', inAllowance: false },
        { symbol: 'USDC', amount: '2', inAllowance: true },
      ],
    });
    // Its price is known too, though the wallet holds none of it.
    expect(spotAnswer({ type: 'get_price', token: 'USDC' }, loaded)).toMatchObject({ price: 90 });
  });

  it('returns the loaded amounts and the loaded price', () => {
    expect(spotAnswer({ type: 'get_portfolio' }, ready())).toEqual({
      kind: 'balance',
      lines: [{ symbol: 'SOL', amount: '1.5', inAllowance: false }],
    });
    expect(spotAnswer({ type: 'get_price', token: 'SOL' }, ready())).toEqual({
      kind: 'price',
      symbol: 'SOL',
      price: 150,
      currency: 'INR',
    });
  });

  it('does not invent a price the loaded portfolio does not have', () => {
    expect(spotAnswer({ type: 'get_price', token: 'USDC' }, ready(true))).toMatchObject({
      kind: 'price',
      symbol: 'USDC',
      price: null,
    });
  });

  it('does not answer a send from the portfolio', () => {
    const reading = readAsk(TEXT, { contacts: ['Rahul Verma'] }, true);
    expect(spotAnswer(reading.intent, ready())).toEqual({ kind: 'none' });
  });
});

describe('snapshotOf', () => {
  it('keeps holdings while they refresh, and treats a failure as not loaded', () => {
    const refreshing: PortfolioView = {
      state: 'refreshing',
      updatedAt: 0,
      problem: null,
      holdings: holdings(),
    };
    expect(snapshotOf(refreshing).status).toBe('ready');
    expect(snapshotOf({ state: 'loading' }).status).toBe('pending');
    expect(snapshotOf({ state: 'failed', problem: 'error' }).status).toBe('pending');
  });
});
