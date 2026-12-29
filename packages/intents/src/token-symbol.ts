import * as z from 'zod';
import { TOKEN_SYMBOLS } from './tokens';

/** A ticker from the token registry, as the model writes it in an intent. */
export const TokenSymbol = z.enum(TOKEN_SYMBOLS).describe('A supported token ticker.');

export type TokenSymbol = z.infer<typeof TokenSymbol>;
