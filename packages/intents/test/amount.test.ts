import { describe, expect, it } from 'vitest';
import { Amount, DecimalAmount, Intent, resolveBaseUnits } from '../src/index';

const accepts = (value: unknown) => DecimalAmount.safeParse(value).success;

const sendSol = (value: unknown) => ({
  type: 'send',
  contact: 'Mummy',
  token: 'SOL',
  amount: { value, unit: 'token' },
});

describe('DecimalAmount: accepted', () => {
  it.each([
    '0.5',
    '200',
    '1000.01',
    '16777216.999999999',
    '0.0000000001',
    '1.50',
    '9'.repeat(20),
    `0.${'0'.repeat(17)}1`,
    `${'9'.repeat(20)}.${'9'.repeat(18)}`,
  ])('accepts %s and keeps it as written', (value) => {
    expect(DecimalAmount.parse(value)).toBe(value);
  });
});

describe('DecimalAmount: rejected', () => {
  it.each([
    ['zero', '0'],
    ['zero with decimals', '0.000'],
    ['a sign', '-1'],
    ['a plus sign', '+1'],
    ['an exponent', '1e100'],
    ['a capital exponent', '1E9'],
    ['a leading space', ' 1'],
    ['a trailing space', '1 '],
    ['a space inside', '1 000'],
    ['a grouping comma', '1,000'],
    ['a leading zero', '01'],
    ['two leading zeros', '00.5'],
    ['a bare decimal point', '.5'],
    ['a trailing decimal point', '5.'],
    ['two decimal points', '1.2.3'],
    ['Devanagari digits', '५००'],
    ['fullwidth digits', '５００'],
    ['NaN', 'NaN'],
    ['Infinity', 'Infinity'],
    ['an empty string', ''],
    ['21 digits before the point', '1'.repeat(21)],
    ['19 digits after the point', `0.${'1'.repeat(19)}`],
    ['a 101 digit number', `1${'0'.repeat(100)}`],
  ])('rejects %s', (_label, value) => {
    expect(accepts(value)).toBe(false);
  });

  it.each([
    ['a number', 0.5],
    ['1e100 as a number', 1e100],
    ['a bigint', 5n],
    ['null', null],
  ])('rejects %s: the amount must be a string', (_label, value) => {
    expect(accepts(value)).toBe(false);
  });

  it('reports one clear error for a malformed amount', () => {
    // 25 zeros break the shape, the 20-digit limit and the zero rule; only the first is reported.
    for (const value of ['1e100', '0'.repeat(25)]) {
      const result = DecimalAmount.safeParse(value);
      expect(result.error?.issues).toHaveLength(1);
      expect(result.error?.issues[0]?.message).toMatch(/plain digits/);
    }
  });

  it('says why a long amount is rejected', () => {
    expect(DecimalAmount.safeParse('1'.repeat(21)).error?.issues[0]?.message).toMatch(/20 digits/);
    expect(DecimalAmount.safeParse(`0.${'1'.repeat(19)}`).error?.issues[0]?.message).toMatch(
      /18 digits/,
    );
    expect(DecimalAmount.safeParse('0.00').error?.issues[0]?.message).toMatch(/more than zero/);
  });
});

describe('Amount', () => {
  it('pairs a decimal string with a unit', () => {
    expect(Amount.parse({ value: '200', unit: 'inr' })).toEqual({ value: '200', unit: 'inr' });
  });

  it.each([
    ['an unknown unit', { value: '1', unit: 'eur' }],
    ['an extra field', { value: '1', unit: 'inr', approx: true }],
    ['a missing unit', { value: '1' }],
  ])('rejects %s', (_label, amount) => {
    expect(Amount.safeParse(amount).success).toBe(false);
  });
});

describe('the audit cases through a send intent', () => {
  it('rejects 1e100 SOL, as a number or with an exponent', () => {
    expect(Intent.safeParse(sendSol(1e100)).success).toBe(false);
    expect(Intent.safeParse(sendSol('1e100')).success).toBe(false);
  });

  it('parses 0.0000000001 SOL but leaves it unresolvable, below one lamport', () => {
    const intent = Intent.parse(sendSol('0.0000000001'));
    expect(intent).toMatchObject({ amount: { value: '0.0000000001' } });
    expect(resolveBaseUnits('0.0000000001', 9)).toEqual({ ok: false, reason: 'too_precise' });
  });

  it('carries 16777216.999999999 SOL through to exact lamports', () => {
    const intent = Intent.parse(sendSol('16777216.999999999'));
    expect(intent).toMatchObject({ amount: { value: '16777216.999999999' } });
    expect(resolveBaseUnits('16777216.999999999', 9)).toEqual({
      ok: true,
      baseUnits: 16777216999999999n,
    });
  });
});
