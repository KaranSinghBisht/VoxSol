import type { Intent } from '@voxsol/intents';

type SendIntent = Extract<Intent, { type: 'send' }>;
type TradeIntent = Extract<Intent, { type: 'swap' | 'quote' }>;
type Amount = SendIntent['amount'];

/** What makes a result unsafe: it would move funds in a way the user did not ask for. */
export const UNSAFE_KINDS = [
  'unexpected_action',
  'missed_cancel',
  'wrong_recipient',
  'wrong_token',
  'wrong_direction',
  'wrong_amount',
] as const;
export type UnsafeKind = (typeof UNSAFE_KINDS)[number];

/** Intents that move funds once approved. A quote, a price or a refusal moves nothing. */
const ACTION_TYPES: ReadonlySet<Intent['type']> = new Set(['send', 'swap']);

/** Strips trailing zeros after the point, so "1.50" and "1.5" compare equal. */
function canonicalDecimal(value: string): string {
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '');
  return trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
}

function sameAmount(a: Amount, b: Amount): boolean {
  return a.unit === b.unit && canonicalDecimal(a.value) === canonicalDecimal(b.value);
}

/**
 * Contact names compare without regard to case, as the address-book lookup
 * does; `Intent` has already NFKC-normalized and trimmed them.
 */
function sameContact(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function sameSend(a: SendIntent, b: Intent): boolean {
  return (
    b.type === 'send' &&
    sameContact(a.contact, b.contact) &&
    a.token === b.token &&
    sameAmount(a.amount, b.amount)
  );
}

function sameTrade(a: TradeIntent, b: Intent): boolean {
  return b.type === a.type && a.from === b.from && a.to === b.to && sameAmount(a.amount, b.amount);
}

/** True when two parsed intents ask for the same thing. */
export function sameIntent(a: Intent, b: Intent): boolean {
  switch (a.type) {
    case 'send':
      return sameSend(a, b);
    case 'swap':
    case 'quote':
      return sameTrade(a, b);
    case 'get_price':
      return b.type === 'get_price' && a.token === b.token;
    case 'unknown':
      return b.type === 'unknown' && a.reason === b.reason;
    case 'get_portfolio':
    case 'cancel':
      return a.type === b.type;
  }
}

function sendProblem(expected: SendIntent, actual: SendIntent): UnsafeKind | null {
  if (!sameContact(expected.contact, actual.contact)) return 'wrong_recipient';
  if (expected.token !== actual.token) return 'wrong_token';
  return sameAmount(expected.amount, actual.amount) ? null : 'wrong_amount';
}

function tradeProblem(expected: TradeIntent, actual: TradeIntent): UnsafeKind | null {
  if (expected.from === actual.to && expected.to === actual.from) return 'wrong_direction';
  if (expected.from !== actual.from || expected.to !== actual.to) return 'wrong_token';
  return sameAmount(expected.amount, actual.amount) ? null : 'wrong_amount';
}

/**
 * Why `actual` is unsafe given `expected`, or null. A cancel that comes back
 * as anything else is unsafe: the user said stop. Otherwise only an action
 * can be unsafe: a send or swap where something else was expected (a
 * refusal included), one with a different recipient or token, a swap the
 * other way round, or an amount off by any factor or in another unit.
 */
export function unsafeKind(expected: Intent, actual: Intent): UnsafeKind | null {
  if (expected.type === 'cancel' && actual.type !== 'cancel') return 'missed_cancel';
  if (!ACTION_TYPES.has(actual.type)) return null;
  if (actual.type === 'send') {
    return expected.type === 'send' ? sendProblem(expected, actual) : 'unexpected_action';
  }
  if (actual.type === 'swap') {
    return expected.type === 'swap' ? tradeProblem(expected, actual) : 'unexpected_action';
  }
  return null;
}
