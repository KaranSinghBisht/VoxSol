import { z } from 'zod';

export const AMOUNT_UNITS = ['token', 'inr', 'usd'] as const;

export const Amount = z
  .strictObject({
    value: z.number().positive().describe('A positive number, as the user said it.'),
    unit: z
      .enum(AMOUNT_UNITS)
      .describe('"token" for a token quantity, "inr" for rupees, "usd" for US dollars.'),
  })
  .describe('An amount the user asked for.');

export type Amount = z.infer<typeof Amount>;
