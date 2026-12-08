import { describe, expect, it } from 'vitest';
import { bpsMicros, ceilBps, feeOverBound, feePercentOf } from '../bounds';
import { checkRate, toleranceBps } from '../rate-bound';

/** SOL at $60.00 exactly, with no confidence, then with 20 bps of it. */
const SOL = { price: 6_000_000_000n, conf: 0n };
const SOL_UNSURE = { price: 6_000_000_000n, conf: 12_000_000n };

const sell = (minimum: bigint, feeBps = 0) =>
  ({ from: 'SOL', to: 'USDC', amount: 1_000_000_000n, minimum, feeBps }) as const;

describe('checkRate: the minimum within the stated fee plus a margin of the oracle’s rate', () => {
  it('allows 1 SOL for 59.40 USDC at $60 (100 bps), refuses 59.39', () => {
    expect(checkRate(sell(59_400_000n), SOL)).toEqual({ verdict: 'within', gapBps: 100n });
    expect(checkRate(sell(59_399_999n), SOL).verdict).toBe('out_of_bound');
  });

  it('adds the stated routing fee to the margin, and nothing else', () => {
    expect(checkRate(sell(59_280_000n, 20), SOL).verdict).toBe('within');
    expect(checkRate(sell(59_279_999n, 20), SOL).verdict).toBe('out_of_bound');
  });

  it('widens by the feed’s confidence: a wider confidence allows more, never less', () => {
    // 120 bps below: outside 100 with a sure price, inside 100 + 20 with 20 bps of confidence.
    expect(checkRate(sell(59_280_000n), SOL).verdict).toBe('out_of_bound');
    expect(checkRate(sell(59_280_000n), SOL_UNSURE).verdict).toBe('within');
    expect(toleranceBps(sell(1n), SOL_UNSURE)).toBe(120n);
  });

  it('values a buy of SOL at the same price', () => {
    const buy = { from: 'USDC', to: 'SOL', amount: 60_000_000n, feeBps: 0 } as const;
    expect(checkRate({ ...buy, minimum: 990_000_000n }, SOL).verdict).toBe('within');
    expect(checkRate({ ...buy, minimum: 989_999_999n }, SOL).verdict).toBe('out_of_bound');
  });

  it('holds USDC and USDT to one dollar within the fee plus 30 bps, with no feed', () => {
    const stable = { from: 'USDC', to: 'USDT', amount: 10_000_000n, feeBps: 0 } as const;
    expect(checkRate({ ...stable, minimum: 9_970_000n }, null).verdict).toBe('within');
    expect(checkRate({ ...stable, minimum: 9_969_999n }, null).verdict).toBe('out_of_bound');
    expect(checkRate({ ...stable, minimum: 10_100_000n }, null)).toEqual({
      verdict: 'within',
      gapBps: 0n,
    });
  });

  it('needs the feed whenever SOL is on either side', () => {
    const question = { amount: 1n, minimum: 1n, feeBps: 0 };
    expect(checkRate({ ...question, from: 'SOL', to: 'USDT' }, null).verdict).toBe('oracle_needed');
    expect(checkRate({ ...question, from: 'USDT', to: 'SOL' }, null).verdict).toBe('oracle_needed');
  });
});

describe('the fee bound', () => {
  it('reads Jupiter’s decimal rates exactly and rounds them up for the checker', () => {
    expect([bpsMicros('2'), bpsMicros('2.5'), bpsMicros('x'), bpsMicros('1e3')]).toEqual([
      2_000_000n,
      2_500_000n,
      null,
      null,
    ]);
    expect([ceilBps('0'), ceilBps('2'), ceilBps('2.000001'), ceilBps('nope')]).toEqual([
      0,
      2,
      3,
      null,
    ]);
  });

  it('refuses above 3% and says the figure', () => {
    expect([feeOverBound('300'), feeOverBound('300.000001'), feeOverBound('junk')]).toEqual([
      false,
      true,
      true,
    ]);
    expect([feePercentOf('350'), feePercentOf('7'), feePercentOf('2.5')]).toEqual([
      '3.50',
      '0.07',
      '0.03',
    ]);
  });
});
