import { parseCommand } from '@voxsol/commands';
import type { UnknownReason } from '@voxsol/intents';
import { takesCurrencyAmount } from '@/features/send/rate-bands';
import type { SwapChoice } from './approval';

export { MAX_COMMAND_LENGTH } from '@voxsol/commands';

/**
 * What a typed command came to, for the Swap section:
 * - swap: a choice, exactly as if the form had made it ("10 USDC ko SOL
 *   mein badlo"); the form is filled with it and nothing starts until the
 *   user presses Check;
 * - unknown: the parser's refusal, in words;
 * - cancel: the box is cleared;
 * - not_a_swap: a send, a price or a balance question;
 * - token_amount_needed: rupees or dollars of SOL: say the amount in SOL.
 */
export type SwapCommandReading =
  | { readonly kind: 'swap'; readonly choice: SwapChoice }
  | { readonly kind: 'unknown'; readonly reason: UnknownReason }
  | { readonly kind: 'cancel' | 'not_a_swap' | 'token_amount_needed' };

/** Reads a typed command with the rule-based parser in @voxsol/commands: no model, nothing guessed. */
export function readSwapCommand(text: string): SwapCommandReading {
  const intent = parseCommand(text, { contacts: [] });
  if (intent.type === 'unknown') return { kind: 'unknown', reason: intent.reason };
  if (intent.type === 'cancel') return { kind: 'cancel' };
  if (intent.type !== 'swap') return { kind: 'not_a_swap' };
  if (intent.amount.unit !== 'token' && !takesCurrencyAmount(intent.from)) {
    return { kind: 'token_amount_needed' };
  }
  return { kind: 'swap', choice: { from: intent.from, to: intent.to, amount: intent.amount } };
}
