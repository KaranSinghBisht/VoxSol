import { describe, expect, it } from 'vitest';
import { describeChange, formatReadTime, formatTokenAmount } from '../display';

describe('formatReadTime', () => {
  const noon = new Date(2026, 11, 3, 12, 0).getTime();

  it('shows the time alone for balances read today', () => {
    const readAt = new Date(2026, 11, 3, 9, 5).getTime();
    expect(formatReadTime(readAt, noon, 'en')).toBe(
      new Intl.DateTimeFormat('en', { timeStyle: 'short' }).format(readAt),
    );
    expect(formatReadTime(readAt, noon, 'en')).not.toContain('2026');
  });

  it('adds the date for balances read on another day, so they cannot pass for today', () => {
    const yesterday = new Date(2026, 11, 2, 23, 50).getTime();
    expect(formatReadTime(yesterday, noon, 'en')).toContain('Dec 2, 2026');
    expect(formatReadTime(yesterday, noon, 'hi')).toContain('2026');
  });
});

describe('formatTokenAmount', () => {
  it('groups digits for the UI language', () => {
    expect(formatTokenAmount('1234567.5', 'USDC', 'en')).toBe('1,234,567.5');
    expect(formatTokenAmount('1234567.5', 'USDC', 'hi')).toBe('12,34,567.5');
  });

  it("keeps every decimal up to the token's own", () => {
    expect(formatTokenAmount('0.000000001', 'SOL', 'en')).toBe('0.000000001');
    expect(formatTokenAmount('0.00203928', 'SOL', 'en')).toBe('0.00203928');
    expect(formatTokenAmount('1.123456', 'USDT', 'en')).toBe('1.123456');
  });

  it('keeps every digit of an amount too large for a float', () => {
    expect(formatTokenAmount('18446744073709.551623', 'USDT', 'en')).toBe(
      '18,446,744,073,709.551623',
    );
  });

  it('shows zero as 0', () => {
    expect(formatTokenAmount('0', 'SOL', 'en')).toBe('0');
  });
});

describe('describeChange', () => {
  it('reads a rise as up, to one decimal place', () => {
    expect(describeChange(2.06, 'en')).toEqual({ direction: 'up', percent: '2.1%' });
  });

  it('reads a fall as down, with the size and no minus sign', () => {
    expect(describeChange(-12.345, 'en')).toEqual({ direction: 'down', percent: '12.3%' });
  });

  it('reads a change that rounds to 0.0% as flat, either way', () => {
    expect(describeChange(0.04, 'en')).toEqual({ direction: 'flat', percent: '0.0%' });
    expect(describeChange(-0.04, 'en')).toEqual({ direction: 'flat', percent: '0.0%' });
    expect(describeChange(0, 'en')).toEqual({ direction: 'flat', percent: '0.0%' });
  });

  it('reads the smallest change that shows as one', () => {
    expect(describeChange(0.05, 'en')).toEqual({ direction: 'up', percent: '0.1%' });
  });

  it('formats in Hindi too', () => {
    expect(describeChange(1234.56, 'hi')).toEqual({ direction: 'up', percent: '1,234.6%' });
  });
});
