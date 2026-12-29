import * as z from 'zod';
import { Amount } from './amount';
import { ContactName } from './contact';
import { TokenSymbol } from './token-symbol';
import { UnknownReason } from './unknown-reason';

const tradeShape = {
  from: TokenSymbol.describe('The token the user gives.'),
  to: TokenSymbol.describe('The token the user gets.'),
  amount: Amount.describe(
    'How much of the "from" token to give, as a token quantity or its value in rupees or dollars.',
  ),
};

function hasDistinctTokens(trade: { from: TokenSymbol; to: TokenSymbol }): boolean {
  return trade.from !== trade.to;
}

const DISTINCT_TOKENS = { error: '"from" and "to" must be different tokens.', path: ['to'] };

export const GetPortfolioIntent = z
  .strictObject({ type: z.literal('get_portfolio') })
  .describe("Show the user's holdings and their total value.");

export const GetPriceIntent = z
  .strictObject({ type: z.literal('get_price'), token: TokenSymbol })
  .describe('Tell the user the current price of one token.');

export const QuoteIntent = z
  .strictObject({ type: z.literal('quote'), ...tradeShape })
  .refine(hasDistinctTokens, DISTINCT_TOKENS)
  .describe('Price a swap without making it.');

// SwapIntent.omit throws: zod refuses omit on a schema that already has a
// refinement. The tool input and the intent are both this object, so a field
// cannot be added to one of them only.
const swapObject = z.strictObject({ type: z.literal('swap'), ...tradeShape });

/** The swap fields a tool accepts. No `type`: the tool name already says swap. */
export const SwapTrade = swapObject.omit({ type: true }).refine(hasDistinctTokens, DISTINCT_TOKENS);

export const SwapIntent = swapObject
  .refine(hasDistinctTokens, DISTINCT_TOKENS)
  .describe('Swap one token for another. The app previews it and the user approves it first.');

export const SendIntent = z
  .strictObject({
    type: z.literal('send'),
    contact: ContactName,
    token: TokenSymbol,
    amount: Amount.describe(
      'How much to send, as a token quantity or its value in rupees or dollars.',
    ),
  })
  .describe('Send a token to a saved contact. The app previews it and the user approves it first.');

export const CancelIntent = z
  .strictObject({ type: z.literal('cancel') })
  .describe('Stop or cancel the action the user was about to take.');

export const UnknownIntent = z
  .strictObject({ type: z.literal('unknown'), reason: UnknownReason })
  .describe('Use when the request is unclear, unsupported, or unsafe.');

/** Every intent schema. The JSON Schemas and the union are built from this list. */
export const INTENT_SCHEMAS = [
  GetPortfolioIntent,
  GetPriceIntent,
  QuoteIntent,
  SwapIntent,
  SendIntent,
  CancelIntent,
  UnknownIntent,
] as const;

/** The only thing the model may return. Parse every model output with it. */
export const Intent = z.discriminatedUnion('type', INTENT_SCHEMAS);

export type Intent = z.infer<typeof Intent>;
export type IntentType = Intent['type'];
