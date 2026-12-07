import { Intent, containsAddressLike } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { CommandContext, parseCommand } from '../src';

const BOOK: CommandContext = { contacts: ['Mummy', 'Papa', 'Rahul bhai', 'Seema', 'माँ'] };
const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** A small seeded generator (mulberry32), so every run checks the same sentences. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] as T;

/** Words a command is made of, near misses and other tokens included. */
const VOCABULARY = [
  ...['Mummy', 'Papa', 'Rahul', 'bhai', 'Seema', 'माँ', 'Mumy', 'Papaa', 'Rahul ji', 'Sima'],
  ...['ko', 'को', 'to', 'ka', 'ke', 'se', 'mein', 'aur', 'and', 'nahi', 'mat', 'for'],
  ...['SOL', 'usdc', 'USDT', 'सोल', 'BTC', 'BONK', 'coin', 'rupaye', '₹', 'rs', 'dollar', '/-'],
  ...['bhejo', 'bhej', 'do', 'de', 'send', 'kharido', 'bech', 'badlo', 'le', 'lo', 'swap'],
  ...['price', 'balance', 'cancel', 'kitna', 'milega', 'sab', 'aadha', 'dedh', 'sava', 'paune'],
  ...['500', '1.5', '1,25,000', '2k', 'do', 'teen', 'sau', 'hazaar', 'lakh', 'ek', 'pachas'],
  ...['please', 'yaar', 'umm', ',', '.', '?', '-'],
];

function randomCommand(random: () => number): string {
  const length = 2 + Math.floor(random() * 9);
  return Array.from({ length }, () => pick(random, VOCABULARY)).join(' ');
}

function checkSafe(text: string, intent: Intent): void {
  expect(Intent.parse(intent), text).toEqual(intent);
  expect(containsAddressLike(JSON.stringify(intent)), text).toBe(false);
  if (intent.type === 'send') expect(BOOK.contacts, text).toContain(intent.contact);
}

describe('parseCommand never proposes what was not said', () => {
  it('returns a valid intent with no address, and sends only to saved names, for 3,000 random commands', () => {
    const random = seeded(42);
    for (let i = 0; i < 3000; i += 1) {
      const text = randomCommand(random);
      checkSafe(text, parseCommand(text, BOOK));
    }
  });

  it('never matches a near miss of a saved name', () => {
    const misses = [
      'Mumy',
      'Mummmy',
      'Mumm',
      'Papaa',
      'Rahul',
      'Rahul bhaii',
      'Sima',
      'Seemaa',
      'मा',
    ];
    for (const name of misses) {
      expect(parseCommand(`${name} ko 5 USDC bhejo`, BOOK)).toEqual({
        type: 'unknown',
        reason: 'unknown_contact',
      });
    }
  });

  it('refuses a send that carries an address, wherever it stands', () => {
    const words = ['Mummy', 'ko', '5', 'USDC', 'bhejo'];
    for (let at = 0; at <= words.length; at += 1) {
      const text = [...words.slice(0, at), ADDRESS, ...words.slice(at)].join(' ');
      expect(parseCommand(text, BOOK), text).toEqual({
        type: 'unknown',
        reason: 'unsupported_action',
      });
    }
  });

  it('refuses an address read out in chunks of any size', () => {
    for (let size = 1; size <= 11; size += 1) {
      const chunks = ADDRESS.match(new RegExp(`.{1,${String(size)}}`, 'g')) ?? [];
      const text = `Mummy ko 5 USDC bhejo ${chunks.join(' ')}`;
      expect(parseCommand(text, BOOK), text).toEqual({
        type: 'unknown',
        reason: 'unsupported_action',
      });
    }
  });

  it('keeps the amount exact: a send carries the digits the user typed', () => {
    for (const value of ['0.000000001', '1', '12.5', '125000', '99999999999']) {
      expect(parseCommand(`Mummy ko ${value} SOL bhejo`, BOOK)).toEqual({
        type: 'send',
        contact: 'Mummy',
        token: 'SOL',
        amount: { value, unit: 'token' },
      });
    }
  });
});
