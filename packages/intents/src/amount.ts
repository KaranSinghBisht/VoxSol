import * as z from 'zod';
import { DECIMAL_PATTERN } from './base-units';

export const AMOUNT_UNITS = ['token', 'inr', 'usd'] as const;

/** 20 digits hold U64_MAX for a token without decimals. */
const MAX_WHOLE_DIGITS = 20;

/** 18 decimal places cover every common mint (SOL has 9, USDC and USDT 6). */
const MAX_FRACTION_DIGITS = 18;

const wholeDigits = (value: string): number => value.split('.')[0]?.length ?? 0;
const fractionDigits = (value: string): number => value.split('.')[1]?.length ?? 0;

/**
 * An amount as an exact decimal string, never a JavaScript number, so nothing
 * is rounded before code resolves it against the mint's decimals with
 * `resolveBaseUnits`. Strictly positive, at most 20 digits before the point
 * and 18 after.
 */
export const DecimalAmount = z
  .string()
  .regex(DECIMAL_PATTERN, {
    error:
      'Write the amount as plain digits with at most one decimal point, such as "0.5" or "200": no sign, exponent, spaces, commas or extra leading zeros.',
    abort: true,
  })
  .refine((value) => wholeDigits(value) <= MAX_WHOLE_DIGITS, {
    error: `Use at most ${String(MAX_WHOLE_DIGITS)} digits before the decimal point.`,
    abort: true,
  })
  .refine((value) => fractionDigits(value) <= MAX_FRACTION_DIGITS, {
    error: `Use at most ${String(MAX_FRACTION_DIGITS)} digits after the decimal point.`,
    abort: true,
  })
  .refine((value) => /[1-9]/.test(value), { error: 'The amount must be more than zero.' })
  .describe(
    'The amount as a string of plain digits with at most one decimal point, exactly as the user said it, for example "0.5", "200" or "1000.01". More than zero; no sign, exponent, spaces or commas.',
  );

export const Amount = z
  .strictObject({
    value: DecimalAmount,
    unit: z
      .enum(AMOUNT_UNITS)
      .describe('"token" for a token quantity, "inr" for rupees, "usd" for US dollars.'),
  })
  .describe('An amount the user asked for.');

export type Amount = z.infer<typeof Amount>;
