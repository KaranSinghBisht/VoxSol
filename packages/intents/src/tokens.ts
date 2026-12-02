import { z } from 'zod';

/**
 * Tokens the beta supports. Adding a symbol here adds it to every intent
 * schema and to the JSON Schemas the model sees.
 */
export const TOKEN_SYMBOLS = ['SOL', 'USDC', 'USDT'] as const;

export const TokenSymbol = z.enum(TOKEN_SYMBOLS).describe('A supported token ticker.');

export type TokenSymbol = z.infer<typeof TokenSymbol>;
