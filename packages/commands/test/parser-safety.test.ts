import { Intent, containsAddressLike } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { CommandContext, MAX_COMMAND_LENGTH, parseCommand } from '../src';
import { tokenize } from '../src/text/tokenize';

const BOOK: CommandContext = { contacts: ['Mummy', 'Papa', 'Rahul bhai', 'Seema', 'माँ', 'Sol'] };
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

/**
 * A command the parser reads exactly, the intent it means, where the amount
 * starts, and the gaps between its phrases, where a filler fits.
 */
interface Command {
  readonly words: readonly string[];
  readonly intent: Intent;
  readonly amountAt: number;
  readonly gaps: readonly number[];
}

const NAMES = ['Mummy', 'Papa', 'Rahul bhai', 'Seema', 'माँ', 'Sol'];
const VALUES = ['1', '2.5', '0.75', '500', '1200', '125000'];

function plainCommand(random: () => number): Command {
  const contact = pick(random, NAMES);
  const value = pick(random, VALUES);
  const shapes: (() => Command)[] = [
    () => ({
      words: [contact, 'ko', value, 'rupaye', 'bhejo'],
      intent: { type: 'send', contact, token: 'USDC', amount: { value, unit: 'inr' } },
      amountAt: 2,
      gaps: [0, 2, 4, 5],
    }),
    () => ({
      words: ['send', value, 'USDT', 'to', contact],
      intent: { type: 'send', contact, token: 'USDT', amount: { value, unit: 'token' } },
      amountAt: 1,
      gaps: [0, 1, 3, 5],
    }),
    () => ({
      words: [value, 'rupaye', 'ka', 'SOL', 'kharido'],
      intent: { type: 'swap', from: 'USDC', to: 'SOL', amount: { value, unit: 'inr' } },
      amountAt: 0,
      gaps: [0, 4, 5],
    }),
    () => ({
      words: [value, 'SOL', 'ko', 'USDC', 'mein', 'badlo'],
      intent: { type: 'swap', from: 'SOL', to: 'USDC', amount: { value, unit: 'token' } },
      amountAt: 0,
      gaps: [0, 5, 6],
    }),
  ];
  return pick(random, shapes)();
}

/** From the audited filler list and the punctuation that may go unread. */
const HARMLESS = [
  'please',
  'kripya',
  'yaar',
  'jaldi',
  'umm',
  'haan',
  'abhi',
  'turant',
  'zara',
  ',',
  '.',
  '...',
  '!',
  '।',
];

/**
 * Noise that changes what is meant, by category. `beforeAmount` words
 * change it only there ("like 500"); the rest anywhere.
 */
const CHANGES_MEANING: readonly (readonly [readonly string[], 'anywhere' | 'beforeAmount'])[] = [
  [['mat'], 'anywhere'],
  [['nahi'], 'anywhere'],
  [["don't"], 'anywhere'],
  [['never'], 'anywhere'],
  [['no', 'need'], 'anywhere'],
  [['bas', 'karo'], 'anywhere'],
  [['agar', 'SOL', '200', 'dollar', 'ho', 'to'], 'anywhere'],
  [['at', '$200'], 'anywhere'],
  [['jab'], 'anywhere'],
  [['kal'], 'anywhere'],
  [['har', 'mahine'], 'anywhere'],
  [['every', 'week'], 'anywhere'],
  [['tha'], 'anywhere'],
  [['kya'], 'anywhere'],
  [['?'], 'anywhere'],
  [['bhejun'], 'anywhere'],
  [['lagbhag'], 'anywhere'],
  [['se', 'zyada'], 'anywhere'],
  [['double'], 'anywhere'],
  [['about'], 'anywhere'],
  [['~'], 'anywhere'],
  [['≈'], 'anywhere'],
  [['−'], 'beforeAmount'],
  [['+'], 'beforeAmount'],
  [['like'], 'beforeAmount'],
  [['koi'], 'beforeAmount'],
  [['❌'], 'anywhere'],
  [['🙏'], 'anywhere'],
  [['#'], 'anywhere'],
  [['aur', 'Papa'], 'anywhere'],
  [[',', 'Priya'], 'anywhere'],
  [['USDT', 'mein', 'nahi'], 'anywhere'],
  [['wapas'], 'anywhere'],
  [['galti'], 'anywhere'],
  [[ADDRESS], 'anywhere'],
];

const insert = (words: readonly string[], at: number, noise: readonly string[]): string =>
  [...words.slice(0, at), ...noise, ...words.slice(at)].join(' ');

/**
 * Not a speed bound: the length cap bounds the work, and a busy machine
 * parses these in well under a second. This only ends a hang, which no
 * limit at all would leave running until the CI job times out.
 */
const HANG_LIMIT_MS = 120_000;

function withinCap(text: string): void {
  expect(text.length, text).toBeLessThanOrEqual(MAX_COMMAND_LENGTH);
  expect(tokenize(text).length, text).toBeLessThanOrEqual(text.length);
}

const isAction = (intent: Intent): boolean => intent.type === 'send' || intent.type === 'swap';

describe('harmless noise gives the original intent back', () => {
  it(
    'for 200 plain commands',
    () => {
      const random = seeded(1);
      for (let i = 0; i < 200; i += 1) {
        const command = plainCommand(random);
        const text = command.words.join(' ');
        withinCap(text);
        expect(parseCommand(text, BOOK), text).toEqual(command.intent);
      }
    },
    HANG_LIMIT_MS,
  );

  it('refuses a command longer than the length cap', () => {
    const text = `Mummy ko 5 USDC bhejo ${'yaar '.repeat(100)}`;
    expect(text.length).toBeGreaterThan(MAX_COMMAND_LENGTH);
    expect(parseCommand(text, BOOK)).toEqual({ type: 'unknown', reason: 'not_understood' });
  });

  it(
    'for 2,000 commands with fillers and punctuation between their phrases',
    () => {
      const random = seeded(2);
      for (let i = 0; i < 2000; i += 1) {
        const command = plainCommand(random);
        const text = insert(command.words, pick(random, command.gaps), [pick(random, HARMLESS)]);
        withinCap(text);
        expect(parseCommand(text, BOOK), text).toEqual(command.intent);
      }
    },
    HANG_LIMIT_MS,
  );
});

describe('noise that changes the meaning never gives an action', () => {
  it(
    'for 3,000 commands with a negation, condition, question, time, modifier, symbol, second person, ruled-out token or stray word',
    () => {
      const random = seeded(42);
      for (let i = 0; i < 3000; i += 1) {
        const command = plainCommand(random);
        const [noise, where] = pick(random, CHANGES_MEANING);
        const at =
          where === 'beforeAmount'
            ? command.amountAt
            : Math.floor(random() * (command.words.length + 1));
        const text = insert(command.words, at, noise);
        withinCap(text);
        const intent = parseCommand(text, BOOK);
        expect(Intent.parse(intent), text).toEqual(intent);
        expect(containsAddressLike(JSON.stringify(intent)), text).toBe(false);
        expect(isAction(intent), `${text} gave ${JSON.stringify(intent)}`).toBe(false);
      }
    },
    HANG_LIMIT_MS,
  );
});

describe('names, addresses and amounts', () => {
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
