import { parseCommand } from '@voxsol/commands';
import type { Intent } from '@voxsol/intents';
import { contactNameKey } from '@voxsol/intents/contact-name';

type Action = Extract<Intent, { type: 'send' | 'swap' }>;

/** "1.50" as "1.5" and "2.0" as "2", as the rules write an amount they read. */
function plain(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

function amountWords(token: string, amount: Action['amount']): string {
  if (amount.unit === 'token') return `${amount.value} ${token}`;
  return `${amount.unit === 'inr' ? '₹' : '$'}${amount.value} of ${token}`;
}

function wordsFor(intent: Action): string {
  return intent.type === 'send'
    ? `send ${amountWords(intent.token, intent.amount)} to ${intent.contact}`
    : `swap ${amountWords(intent.from, intent.amount)} to ${intent.to}`;
}

function sameAction(a: Action, b: Intent): boolean {
  if (a.type !== b.type || !('amount' in b)) return false;
  if (a.amount.value !== b.amount.value || a.amount.unit !== b.amount.unit) return false;
  if (a.type === 'send' && b.type === 'send') {
    return a.token === b.token && contactNameKey(a.contact) === contactNameKey(b.contact);
  }
  return a.type === 'swap' && b.type === 'swap' && a.from === b.from && a.to === b.to;
}

/**
 * The words alone, with a space each side, so "Sol" is not found inside
 * "solana". Not contactNameKey, which drops the spaces between words.
 */
function spaced(text: string): string {
  const words = text.normalize('NFKC').toLowerCase();
  return ` ${words.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;
}

/** The saved name the model meant, as it is saved, when the user's own words hold it. */
function namedContact(name: string, contacts: readonly string[], said: string): string | undefined {
  const key = contactNameKey(name);
  const saved = contacts.filter((each) => contactNameKey(each) === key);
  return saved.length === 1 && spaced(said).includes(spaced(name)) ? saved[0] : undefined;
}

/**
 * A model's payment or swap as a plain command, written by this code, that
 * the app's own rules read back to exactly the same thing: the token, the
 * amount, its unit, and a contact who is in this browser's verified book
 * and in the user's own words (`said`). Null when any of that fails, and
 * the model's answer is dropped. So a model can only ever suggest something
 * the user could have typed, and everything after the user's yes (the
 * address, the checks, the approval) starts from that text.
 */
export function commandText(
  intent: Intent,
  contacts: readonly string[],
  said: string,
): string | null {
  if (intent.type !== 'send' && intent.type !== 'swap') return null;
  const amount = { ...intent.amount, value: plain(intent.amount.value) };
  let action: Action = { ...intent, amount };
  if (intent.type === 'send') {
    const contact = namedContact(intent.contact, contacts, said);
    if (contact === undefined) return null;
    action = { ...intent, amount, contact };
  }
  const text = wordsFor(action);
  return sameAction(action, parseCommand(text, { contacts: [...contacts] })) ? text : null;
}
