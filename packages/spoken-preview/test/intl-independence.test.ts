import { afterEach, describe, expect, it, vi } from 'vitest';
import { JUPITER, MUMMY, SWAP, arriving, out, sendSol } from './fixtures';

const RealNumberFormat = Intl.NumberFormat;
const ROUNDING_OPTIONS = ['roundingMode', 'roundingIncrement', 'roundingPriority'];

/** The options of every NumberFormat built while the legacy one stands in. */
const seen: Intl.NumberFormatOptions[] = [];

/**
 * A NumberFormat like Firefox before 116: it silently ignores roundingMode
 * and the other rounding options, and rounds to nearest instead.
 */
class LegacyNumberFormat extends RealNumberFormat {
  constructor(locales?: Intl.LocalesArgument, options: Intl.NumberFormatOptions = {}) {
    seen.push(options);
    const supported: Intl.NumberFormatOptions = { ...options };
    for (const key of ROUNDING_OPTIONS) Reflect.deleteProperty(supported, key);
    super(locales, supported);
  }
}

/** Loads the package afresh with the legacy NumberFormat in place of the real one. */
async function loadWithLegacyIntl() {
  seen.length = 0;
  vi.stubGlobal(
    'Intl',
    Object.assign(Object.create(Intl) as object, { NumberFormat: LegacyNumberFormat }),
  );
  vi.resetModules();
  return import('../src/index');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('rounding does not depend on Intl', () => {
  it('uses a stand-in that really ignores roundingMode', () => {
    const floor = new LegacyNumberFormat('en-US', {
      maximumFractionDigits: 0,
      roundingMode: 'floor',
    });
    expect(floor.format(1.9)).toBe('2');
  });

  it('gives the same previews when Intl ignores roundingMode', async () => {
    const { describeBalanceDiff } = await loadWithLegacyIntl();
    expect(describeBalanceDiff(SWAP, 'en', 'speech')).toContain(
      'receive at least forty one point two three U S D C',
    );
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'speech')).toContain(
      'You send at most one thousand one Sol',
    );
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'text')).toContain(
      'You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU).',
    );
    const minimum = {
      movements: [
        out('USDC', 1_000_000n, null, JUPITER),
        arriving('SOL', 16_777_216_999_999_999n, null),
      ],
      networkFee: SWAP.networkFee,
    };
    expect(describeBalanceDiff(minimum, 'en', 'text')).toContain('1,67,77,216.999999999 SOL');
    expect(describeBalanceDiff(minimum, 'en', 'speech')).toContain(
      'seventy seven thousand two hundred sixteen Sol',
    );
  });

  it('never asks Intl to round a token amount', async () => {
    const { describeBalanceDiff, formatTokenAmount, tokenAmountToWords } =
      await loadWithLegacyIntl();
    describeBalanceDiff(SWAP, 'hi', 'text');
    formatTokenAmount({ symbol: 'SOL', baseUnits: 1n, decimals: 9 });
    tokenAmountToWords({ symbol: 'SOL', baseUnits: 123_456_789n, decimals: 9 }, 'en', 'up');
    expect(seen.length).toBeGreaterThan(0);
    const asked = seen.filter((options) => ROUNDING_OPTIONS.some((key) => key in options));
    expect(asked).toEqual([]);
  });
});
