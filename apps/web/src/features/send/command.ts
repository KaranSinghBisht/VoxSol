import type { Address } from '@solana/kit';
import { MAX_COMMAND_LENGTH, parseCommand } from '@voxsol/commands';
import { ContactName, type UnknownReason } from '@voxsol/intents';
import { contactNameKey } from '@voxsol/intents/contact-name';
import type { SendChoice } from './approval';
import { takesCurrencyAmount } from './rate-bands';

export { MAX_COMMAND_LENGTH };

/** A contact the verified book lets the user pay (not set aside). */
export interface PayableContact {
  readonly name: string;
  readonly address: Address;
}

/**
 * What a typed command came to:
 * - send: a choice, exactly as if the form had made it;
 * - unknown: the parser's refusal, shown in words, and the form stays;
 * - cancel: "ruko", "rehne do": the box is cleared;
 * - not_a_send: a swap, a price or a balance question, which this box doesn't do;
 * - token_amount_needed: rupees or dollars of a token not pegged to the
 *   dollar ("Mummy ko 500 rupaye ka SOL bhejo"): say the amount in the token
 *   (rate-bands.ts says why).
 */
export type CommandReading =
  | { readonly kind: 'send'; readonly choice: SendChoice }
  | { readonly kind: 'unknown'; readonly reason: UnknownReason }
  | { readonly kind: 'cancel' | 'not_a_send' | 'token_amount_needed' };

/**
 * Reads a typed command ("Mummy ko 500 rupaye bhejo") with the rule-based
 * parser in @voxsol/commands: no model, nothing guessed. The parser knows
 * only the names of the contacts the user can pay; the address comes from
 * the verified book, for the one contact whose name compares the same.
 */
export function readCommand(text: string, contacts: readonly PayableContact[]): CommandReading {
  const names = contacts
    .map((contact) => contact.name)
    .filter((name) => ContactName.safeParse(name).success);
  const intent = parseCommand(text, { contacts: names });
  if (intent.type === 'unknown') return { kind: 'unknown', reason: intent.reason };
  if (intent.type === 'cancel') return { kind: 'cancel' };
  if (intent.type !== 'send') return { kind: 'not_a_send' };
  if (intent.amount.unit !== 'token' && !takesCurrencyAmount(intent.token)) {
    return { kind: 'token_amount_needed' };
  }
  const key = contactNameKey(intent.contact);
  const matches = contacts.filter((contact) => contactNameKey(contact.name) === key);
  const [contact] = matches;
  if (matches.length !== 1 || contact === undefined) {
    return { kind: 'unknown', reason: 'unknown_contact' };
  }
  return { kind: 'send', choice: { contact, token: intent.token, amount: intent.amount } };
}
