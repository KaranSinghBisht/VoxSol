import type { Intent, UnknownReason } from '@voxsol/intents';

/**
 * How the voice section shows what the parser made of a command: a message
 * key in the Voice catalog and its values, all from the typed intent (the
 * parser's reading, never the transcript's own words). Amounts are the
 * intent's exact decimal strings. The real preview, with what will move,
 * comes later from the simulation in Send.
 */
export type HeardWords =
  | {
      readonly key: 'reading.send_token' | 'reading.send_money';
      readonly values: Readonly<Record<'value' | 'token' | 'contact' | 'symbol', string>>;
    }
  | {
      readonly key:
        'reading.swap_token' | 'reading.swap_money' | 'reading.quote_token' | 'reading.quote_money';
      readonly values: Readonly<Record<'value' | 'from' | 'to' | 'symbol', string>>;
    }
  | { readonly key: 'reading.price'; readonly values: { readonly token: string } }
  | { readonly key: 'reading.portfolio' | 'reading.cancel'; readonly values: Record<string, never> }
  | { readonly key: 'unknown'; readonly reason: UnknownReason };

const SYMBOLS = { inr: '₹', usd: '$', token: '' } as const;

export function heardWords(intent: Intent): HeardWords {
  switch (intent.type) {
    case 'send': {
      const { value, unit } = intent.amount;
      const key = unit === 'token' ? 'reading.send_token' : 'reading.send_money';
      const values = { value, token: intent.token, contact: intent.contact, symbol: SYMBOLS[unit] };
      return { key, values };
    }
    case 'swap':
    case 'quote': {
      const { value, unit } = intent.amount;
      const money = unit === 'token' ? 'token' : 'money';
      const key = `reading.${intent.type}_${money}` as const;
      return { key, values: { value, from: intent.from, to: intent.to, symbol: SYMBOLS[unit] } };
    }
    case 'get_price':
      return { key: 'reading.price', values: { token: intent.token } };
    case 'get_portfolio':
      return { key: 'reading.portfolio', values: {} };
    case 'cancel':
      return { key: 'reading.cancel', values: {} };
    case 'unknown':
      return { key: 'unknown', reason: intent.reason };
  }
}
