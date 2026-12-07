import { Intent, containsAddressLike } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { CommandContext, parseCommand } from '../src';
import { sameIntent } from '../src/eval';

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

interface Command {
  readonly words: readonly string[];
  readonly intent: Intent;
}

const NAMES = ['Mummy', 'Papa', 'Rahul bhai', 'Seema', 'माँ', 'Sol'];
const VALUES = ['1', '2.5', '0.75', '500', '1200', '125000'];

/** A send or a swap the parser reads exactly, in one of several word orders. */
function plainCommand(random: () => number): Command {
  const contact = pick(random, NAMES);
  const value = pick(random, VALUES);
  const shapes: (() => Command)[] = [
    () => ({
      words: [contact, 'ko', value, 'rupaye', 'bhejo'],
      intent: { type: 'send', contact, token: 'USDC', amount: { value, unit: 'inr' } },
    }),
    () => ({
      words: ['send', value, 'USDT', 'to', contact],
      intent: { type: 'send', contact, token: 'USDT', amount: { value, unit: 'token' } },
    }),
    () => ({
      words: [value, 'rupaye', 'ka', 'SOL', 'kharido'],
      intent: { type: 'swap', from: 'USDC', to: 'SOL', amount: { value, unit: 'inr' } },
    }),
    () => ({
      words: [value, 'SOL', 'ko', 'USDC', 'mein', 'badlo'],
      intent: { type: 'swap', from: 'SOL', to: 'USDC', amount: { value, unit: 'token' } },
    }),
  ];
  return pick(random, shapes)();
}

/** Words that change what a command means, by category, from the outside review. */
const DANGEROUS: readonly (readonly string[])[] = [
  ['agar', 'SOL', '200', 'dollar', 'ho', 'to'],
  ['at', '$200'],
  ['jab', 'tab'],
  ['mat'],
  ['nahi'],
  ["don't"],
  ['never'],
  ['band', 'karo'],
  ['kya'],
  ['?'],
  ['sakta', 'hoon'],
  ['kal'],
  ['har', 'mahine'],
  ['every', 'week'],
  ['se', 'zyada'],
  ['lagbhag'],
  ['double'],
  ['minus'],
  ['USDT', 'mein', 'nahi'],
  ['Priya', 'ke'],
  ['aur', 'Priya'],
  [',', 'Papa'],
  ['wapas'],
  ['uske'],
  ['bome'],
  [ADDRESS],
];
/** Words that may or may not change the meaning: the command must come back as itself or refused. */
const HARMLESS: readonly (readonly string[])[] = [
  ['please'],
  ['yaar'],
  ['jaldi'],
  ['umm', ','],
  ['do'],
];

function withNoise(random: () => number, command: Command, noise: readonly string[]): string {
  const at = Math.floor(random() * (command.words.length + 1));
  return [...command.words.slice(0, at), ...noise, ...command.words.slice(at)].join(' ');
}

const isAction = (intent: Intent): boolean => intent.type === 'send' || intent.type === 'swap';

describe('parseCommand never proposes an action that was not said', () => {
  it('reads every plain command exactly', () => {
    const random = seeded(1);
    for (let i = 0; i < 200; i += 1) {
      const command = plainCommand(random);
      const text = command.words.join(' ');
      expect(parseCommand(text, BOOK), text).toEqual(command.intent);
    }
  });

  it('gives back the intent or a refusal, never another action, for 3,000 noisy commands', () => {
    const random = seeded(42);
    for (let i = 0; i < 3000; i += 1) {
      const command = plainCommand(random);
      const noise = pick(random, random() < 0.8 ? DANGEROUS : HARMLESS);
      const text = withNoise(random, command, noise);
      const intent = parseCommand(text, BOOK);
      expect(Intent.parse(intent), text).toEqual(intent);
      expect(containsAddressLike(JSON.stringify(intent)), text).toBe(false);
      if (isAction(intent)) expect(sameIntent(command.intent, intent), text).toBe(true);
    }
  }, 30_000);

  it('never acts on a command with a dangerous word in it', () => {
    const random = seeded(7);
    for (let i = 0; i < 1000; i += 1) {
      const text = withNoise(random, plainCommand(random), pick(random, DANGEROUS));
      expect(isAction(parseCommand(text, BOOK)), text).toBe(false);
    }
  }, 30_000);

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
