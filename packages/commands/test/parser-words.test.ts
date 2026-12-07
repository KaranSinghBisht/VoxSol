import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { CommandContext, parseCommand } from '../src';

const BOOK: CommandContext = { contacts: ['Rahul', 'Priya', 'Mummy', 'Papa'] };
const parse = (text: string, context: CommandContext = BOOK): Intent => parseCommand(text, context);
const refused = (reason: string): Intent => ({ type: 'unknown', reason }) as Intent;
const rahul500: Intent = {
  type: 'send',
  contact: 'Rahul',
  token: 'USDC',
  amount: { value: '500', unit: 'inr' },
};

describe('symbols are read, never skipped', () => {
  it.each<[string, Intent]>([
    ['Rahul ko ~500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko <500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko >500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko ≈500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko ≈ ₹500 bhejo', refused('ambiguous')],
    ['Rahul ko −500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko –500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko +500 rupaye bhejo', refused('ambiguous')],
    ['Rahul ko 500+ rupaye bhejo', refused('ambiguous')],
    ['Rahul ko 500 rupaye bhejo ❌', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo 👎', refused('not_understood')],
    ['🚫 Rahul ko 500 rupaye bhejo', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo 🙏', refused('not_understood')],
    ['Rahul ko #500 rupaye bhejo', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo *', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo @Priya', refused('not_understood')],
    ['50% SOL bech do', refused('needs_amount')],
    ['Rahul ko 500 rupaye bhejo 100%', refused('ambiguous')],
    ['Rahul/Priya ko 500 rupaye bhejo', refused('ambiguous')],
    ['Rahul + Priya ko 500 rupaye bhejo', refused('ambiguous')],
    ['send 500 rupees to Rahul & Priya', refused('ambiguous')],
    ['Rahul ko 500 rupaye bhejo / jaldi', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo & jaldi', refused('not_understood')],
  ])('%s', (text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it.each([
    'Rahul ko ₹500 bhejo',
    'Rahul ko $6 bhejo',
    'Rahul ko 500/- bhejo',
    'Rahul ko "500 rupaye" bhejo.',
    'Rahul ko (500 rupaye) bhejo!',
    'Rahul ko 500 rupaye bhejo।',
    'Rahul ko... 500 rupaye bhejo; jaldi',
    'Rahul ko 500 rupaye bhejo - jaldi',
  ])('lets ordinary punctuation and currency signs through: %s', (text) => {
    expect(parse(text).type).toBe('send');
  });
});

describe('filler words that change the meaning where they stand', () => {
  it.each<[string, Intent]>([
    ['send like 500 rupees to Rahul', refused('ambiguous')],
    ['Rahul ko koi 500 rupaye bhej do', refused('ambiguous')],
    ['Rahul ko 500 rupaye bhejo... bas karo', { type: 'cancel' }],
    ['bas', { type: 'cancel' }],
    ['Rahul ko 500 rupaye bhejne the', refused('unsupported_action')],
    ['Rahul ko 500 rupaye bheja tha', refused('unsupported_action')],
    ['I was going to send 500 rupees to Rahul', refused('unsupported_action')],
    ['do I need to send 500 rupees to Rahul', refused('unsupported_action')],
    ['do you want to send 500 rupees to Rahul?', refused('unsupported_action')],
    ['SOL 200 dollar ho toh 1 SOL bech do', refused('unsupported_action')],
    ['Rahul matlab Priya ko 500 rupaye bhejo', refused('unknown_contact')],
    ['Rahul ko 500 rupaye wala bhejo', refused('not_understood')],
    ['Rahul ko 500 rupaye bhejo boss ke liye', refused('ambiguous')],
    ['yaar ko 500 rupaye bhejo', refused('ambiguous')],
    ['Ankit ko 1 SOL bhejun ya nahi?', refused('unsupported_action')],
  ])('%s', (text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it.each([
    'send 500 rupees to Rahul, I would like to',
    'Rahul ko bas 500 rupaye bhejo',
    'achha toh Rahul ko 500 rupaye bhejo',
    'kripya Rahul ko 500 rupaye bhejiye',
    'Rahul ko 500 rupaye bhej dijiye, dhanyavaad',
    'send 500 rupees to Rahul, thanks',
    'umm haan, Rahul ko 500 rupaye bhejo yaar',
    'zara jaldi Rahul ko 500 rupaye bhejo please',
    'abhi Rahul ko 500 rupaye bhej do',
    'Rahul ko 500 rupaye turant bhejo',
  ])('still reads the plain command: %s', (text) => {
    expect(parse(text)).toEqual(rahul500);
  });
});

describe('a saved name that could also be read as grammar', () => {
  it.each<[string, readonly string[], Intent]>([
    ['abhi Sharma ko 500 rupaye bhejo', ['Abhi Sharma', 'Sharma'], refused('ambiguous')],
    ['zara Khan ko 500 rupaye bhejo', ['Zara Khan', 'Khan'], refused('ambiguous')],
    ['please Rahul ko 500 rupaye bhejo', ['Please Rahul', 'Rahul'], refused('ambiguous')],
    ['send 500 rupees to please Rahul', ['Please Rahul', 'Rahul'], refused('ambiguous')],
    ['Sab ko 500 rupaye bhejo', ['Sab', 'Rahul'], refused('ambiguous')],
    ['send 500 rupees to Me', ['Me', 'Rahul'], refused('ambiguous')],
    ['Boss ko 500 rupaye bhejo', ['Boss', 'Rahul'], refused('ambiguous')],
  ])('%s with %j saved', (text, contacts, expected) => {
    expect(parse(text, { contacts: [...contacts] })).toEqual(expected);
  });

  it('reads the name when only one reading exists', () => {
    const intent = parse('abhi Sharma ko 500 rupaye bhejo', { contacts: ['Abhi Sharma'] });
    expect(intent).toMatchObject({ type: 'send', contact: 'Abhi Sharma' });
    expect(parse('Bhai ko 500 rupaye bhejo', { contacts: ['Bhai'] })).toMatchObject({
      type: 'send',
      contact: 'Bhai',
    });
  });
});

describe('numbers before sau and after hazaar', () => {
  it.each<[string, string]>([
    ['Rahul ko pachees sau rupaye bhejo', '2500'],
    ['send 25 hundred rupees to Rahul', '2500'],
    ['Rahul ko do hazaar pachas rupaye bhejo', '2050'],
  ])('%s', (text, value) => {
    expect(parse(text)).toMatchObject({ type: 'send', amount: { value, unit: 'inr' } });
  });
});

/**
 * One word the grammar does not know, put anywhere in a command, refuses it.
 * Without the every-word rule, most of these would come back as the send.
 */
describe('a word left over refuses the command', () => {
  const bases = [
    ['Rahul', 'ko', '500', 'rupaye', 'bhejo'],
    ['send', '2', 'SOL', 'to', 'Priya'],
    ['Mummy', 'ko', '1', 'USDC', 'bhej', 'do'],
    ['100', 'rupaye', 'ka', 'SOL', 'kharido'],
    ['1', 'SOL', 'ko', 'USDC', 'mein', 'badlo'],
    ['SOL', 'ka', 'price', 'kya', 'hai'],
  ];
  const strays = [
    'wapas',
    'dobara',
    'galti',
    'uska',
    'shayad',
    'refund',
    'loan',
    'nahin?',
    'xyz',
    'फिरसे',
  ];
  const cases = bases.flatMap((words) =>
    strays.flatMap((stray) =>
      [0, 2, words.length].map((at) =>
        [...words.slice(0, at), stray, ...words.slice(at)].join(' '),
      ),
    ),
  );

  it.each(cases)('%s', (text) => {
    const intent = parse(text);
    expect(['send', 'swap', 'get_price']).not.toContain(intent.type);
  });
});
