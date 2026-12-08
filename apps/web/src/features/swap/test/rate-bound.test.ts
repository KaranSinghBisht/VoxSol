import { describe, expect, it } from 'vitest';
import { bpsMicros, ceilBps, feeOverBound, feePercentOf } from '../bounds';
import { checkRate } from '../rate-bound';

/** SOL at $60.00 exactly, and the feed's confidence of 0.02%. */
const SOL = { low: 5_998_800_000n, high: 6_001_200_000n };

describe('checkRate: the browser’s own bound on a swap’s rate', () => {
  it('passes 1 SOL for 58 USDC at $60 (3.3% below), refuses 56 USDC (6.7% below)', () => {
    const sell = { from: 'SOL', to: 'USDC', amount: 1_000_000_000n } as const;
    expect(checkRate({ ...sell, minimum: 58_000_000n }, SOL)).toBe('within');
    expect(checkRate({ ...sell, minimum: 56_000_000n }, SOL)).toBe('out_of_bound');
  });

  it('values a buy of SOL at the feed’s high end, so its confidence never refuses an honest quote', () => {
    const buy = { from: 'USDC', to: 'SOL', amount: 60_000_000n } as const;
    // $60 buys 1 SOL; 5% below is 0.95 SOL, valued at the high end of the range.
    expect(checkRate({ ...buy, minimum: 950_000_000n }, SOL)).toBe('within');
    expect(checkRate({ ...buy, minimum: 940_000_000n }, SOL)).toBe('out_of_bound');
  });

  it('holds USDC and USDT to one dollar within the tighter stable tolerance, with no feed', () => {
    const stable = { from: 'USDC', to: 'USDT', amount: 10_000_000n } as const;
    expect(checkRate({ ...stable, minimum: 9_700_000n }, null)).toBe('within');
    expect(checkRate({ ...stable, minimum: 9_699_999n }, null)).toBe('out_of_bound');
  });

  it('needs the feed whenever SOL is on either side', () => {
    expect(checkRate({ from: 'SOL', to: 'USDT', amount: 1n, minimum: 1n }, null)).toBe(
      'oracle_needed',
    );
    expect(checkRate({ from: 'USDT', to: 'SOL', amount: 1n, minimum: 1n }, null)).toBe(
      'oracle_needed',
    );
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
