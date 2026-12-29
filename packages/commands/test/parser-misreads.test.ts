import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src';
import { readAmount } from '../src/numbers';

const BOOK = { contacts: ['Rahul', 'Papa', 'Na Li', "Tony D'Souza"] };
const parse = (text: string): Intent => parseCommand(text, BOOK);

/** The one send every softened phrase below asks for: 5 USDC to Rahul. */
const FIVE_TO_RAHUL: Intent = {
  type: 'send',
  contact: 'Rahul',
  token: 'USDC',
  amount: { value: '5', unit: 'token' },
};

const swap = (from: 'SOL' | 'USDC', value: string, unit: 'inr' | 'usd' | 'token'): Intent => ({
  type: 'swap',
  from,
  to: from === 'SOL' ? 'USDC' : 'SOL',
  amount: { value, unit },
});

describe('"na" that says no is a cancel, never a send or a trade', () => {
  it.each([
    'Rahul ko 5 USDC na bhejo',
    'Rahul ko 5 USDC naa bhejo',
    'Rahul को 5 USDC ना भेजो',
    'Rahul को 5 USDC न भेजो',
    'Rahul ko 5 USDC transfer na karo',
    'Rahul ko 5 USDC transfer naa karo',
    'Rahul को 5 USDC ट्रांसफर ना करो',
    'Rahul ko 5 USDC send na karna',
    'Rahul ko 5 USDC send na karein please',
    'Rahul ko 5 USDC bhej na dena',
    'Rahul ko 5 USDC bhej na do',
    'Rahul को 5 USDC भेज ना देना',
    'Rahul ko bhej na do 5 USDC',
    'Rahul ko 5 USDC na bhej dena',
    'Rahul ko 5 USDC na hi bhejo',
    'Rahul ko na hi 5 USDC bhejo',
    'Rahul को 5 USDC ना ही भेजो',
    'Rahul ko 5 USDC na abhi bhejo',
    'Rahul को 5 USDC ना अभी भेजो',
    'Rahul ko na bhejo 5 USDC',
    'na Rahul ko 5 USDC bhejo',
    'ना Rahul को 5 USDC भेजो',
    'please na Rahul ko 5 USDC bhejo',
    'na na Rahul ko 5 USDC bhejo',
    'Rahul ko 5 USDC bhejna na karo',
    'SOL naa becho 500 rupaye ka',
    '500 rupaye ka SOL naa becho',
    'SOL ना खरीदो 500 रुपये का',
    '500 rupaye ka SOL buy na karo',
    '500 rupaye ka SOL na abhi kharido',
  ])('%s', (text) => {
    expect(parse(text)).toEqual({ type: 'cancel' });
  });

  it.each([
    'don’t send 5 USDC to Rahul',
    'Don’t send 5 USDC to Rahul',
    'don‘t send 5 USDC to Rahul',
    'donʼt send 5 USDC to Rahul',
    'don`t send 5 USDC to Rahul',
    'don´t send 5 USDC to Rahul',
    "don't send 5 USDC to Rahul",
    'don’t buy $50 of SOL',
  ])('any apostrophe: %s', (text) => {
    expect(parse(text)).toEqual({ type: 'cancel' });
  });
});

describe('"na" that softens still sends', () => {
  it.each([
    'Rahul ko 5 USDC bhejo na',
    'Rahul ko 5 USDC bhejo naa',
    'Rahul ko 5 USDC bhej do na',
    'Rahul ko 5 USDC bhej do ना please',
    'Rahul ko 5 USDC bhej na',
    'Rahul ko 5 USDC bhej na yaar',
    'Rahul ko 5 USDC transfer karo na',
    'Rahul ko 5 USDC transfer kar do na',
    'Rahul को 5 USDC भेज दो ना',
    'Rahul को 5 USDC भेजो न',
    'bhejo na Rahul ko 5 USDC',
    'bhejo na please Rahul ko 5 USDC',
    'Rahul ko na 5 USDC bhejo',
    'Rahul ko na, 5 USDC bhej do',
    'Rahul को ना 5 USDC भेज दो',
    'Rahul ko na 5 USDC bhej do na',
    'mujhe na Rahul ko 5 USDC bhejna hai',
    'send 5 USDC to Rahul',
  ])('%s', (text) => {
    expect(parse(text)).toEqual(FIVE_TO_RAHUL);
  });

  it('softens a trade and a question too', () => {
    expect(parse('500 rupaye ka SOL kharido na')).toEqual(swap('USDC', '500', 'inr'));
    expect(parse('500 rupaye ka SOL bech do na')).toEqual(swap('SOL', '500', 'inr'));
    expect(parse('SOL ka price batao na')).toEqual({ type: 'get_price', token: 'SOL' });
  });

  it('leaves names alone', () => {
    expect(parse('send 5 USDC to Na Li')).toEqual({ ...FIVE_TO_RAHUL, contact: 'Na Li' });
    expect(parse('send 5 USDC to Tony D’Souza')).toEqual({
      ...FIVE_TO_RAHUL,
      contact: "Tony D'Souza",
    });
  });
});

describe('a "na" that could be either is asked about, never sent', () => {
  it.each([
    'Rahul ko 5 USDC bhejna na',
    'Rahul को 5 USDC भेजना ना',
    'Rahul ko 5 USDC bhej dena na',
    'Rahul ko 5 USDC bhejo, na',
    '5 USDC na Rahul ko bhejo',
    'Rahul na ko 5 USDC bhejo',
    'transfer na Rahul ko 5 USDC karo',
    'Rahul ko na 5 USDC bhejo na SOL',
    'Rahul ko 5 USDC bhejo na ki SOL',
    'Rahul ko na do SOL bhejo',
    '5 USDC Rahul ko bhejo na Papa ko',
  ])('%s', (text) => {
    expect(parse(text)).toEqual({ type: 'unknown', reason: 'ambiguous' });
  });
});

describe('the verb decides which way a trade goes', () => {
  it.each([
    ['SOL mein se 500 rupaye ka bech do', swap('SOL', '500', 'inr')],
    ['SOL में से 500 रुपये का बेच दो', swap('SOL', '500', 'inr')],
    ['SOL mein 500 rupaye bech do', swap('SOL', '500', 'inr')],
    ['SOL में 500 रुपये बेच दो', swap('SOL', '500', 'inr')],
    ['SOL ka 500 rupaye bech do', swap('SOL', '500', 'inr')],
    ['sell $50 from my SOL', swap('SOL', '50', 'usd')],
    ['sell SOL to USDC for $50', swap('SOL', '50', 'usd')],
    ['SOL ka 500 rupaye kharido', swap('USDC', '500', 'inr')],
    ['SOL का 500 रुपये खरीदो', swap('USDC', '500', 'inr')],
    ['SOL ko kharido 500 rupaye ka', swap('USDC', '500', 'inr')],
    ['SOL ko USDC se kharido 500 rupaye ka', swap('USDC', '500', 'inr')],
    ['buy SOL from USDC for $50', swap('USDC', '50', 'usd')],
    ['buy $50 of SOL from USDC', swap('USDC', '50', 'usd')],
    ['USDC mein se 500 rupaye ka SOL kharido', swap('USDC', '500', 'inr')],
    ['buy USDC from SOL for $50', swap('SOL', '50', 'usd')],
    ['buy USDC from my SOL for $50', swap('SOL', '50', 'usd')],
    ['SOL mein se 500 rupaye ka USDC kharido', swap('SOL', '500', 'inr')],
    ['SOL से 500 रुपये का USDC खरीदो', swap('SOL', '500', 'inr')],
    ['swap $50 of USDC to SOL', swap('USDC', '50', 'usd')],
    ['swap to SOL from 50 USDC', swap('USDC', '50', 'token')],
    ['500 rupaye ka SOL badlo', swap('SOL', '500', 'inr')],
  ])('%s', (text, intent) => {
    expect(parse(text)).toEqual(intent);
  });

  it.each([
    'SOL se 500 rupaye ka kharido',
    'buy $50 with SOL',
    'sell $50 to SOL',
    'buy USDC to SOL for $50',
    'bech ke 500 rupaye ka SOL do',
    'SOL kharid ke bech do 500 rupaye ka',
    'SOL mein 500 rupaye ka USDC kharido',
  ])('asks when the verb and the words around the token disagree: %s', (text) => {
    expect(parse(text).type).toBe('unknown');
  });

  it('reads the verb next to the token when a trade has two', () => {
    expect(parse('bech ke 500 rupaye ka SOL kharido')).toEqual(swap('USDC', '500', 'inr'));
    expect(parse('SOL bech ke 500 rupaye ka USDC kharido')).toEqual(swap('SOL', '500', 'inr'));
    expect(parse('USDC bech ke 500 rupaye ka SOL kharido')).toEqual(swap('USDC', '500', 'inr'));
  });
});

describe('a whole number after a leading zero is unclear: its point may be lost', () => {
  it.each(['0050', '007', '05', '०५०'])('%s', (digits) => {
    expect(readAmount(digits)).toEqual({ ok: false, reason: 'ambiguous' });
    expect(parse(`send ${digits} SOL to Rahul`)).toEqual({ type: 'unknown', reason: 'ambiguous' });
  });

  it('still reads a decimal, however many zeros lead it', () => {
    expect(readAmount('00.5')).toEqual(readAmount('0.5'));
    expect(readAmount('.05')).toEqual(readAmount('0.05'));
  });
});

describe('a comma after a leading zero is unclear, never a thousand', () => {
  it.each(['0,050', '0,500', '00,500', '01,000', '0,05,000', '0,000', '०,०५०', '0,050.5'])(
    '%s',
    (digits) => {
      expect(readAmount(digits)).toEqual({ ok: false, reason: 'ambiguous' });
      expect(parse(`send ${digits} SOL to Rahul`)).toEqual({
        type: 'unknown',
        reason: 'ambiguous',
      });
    },
  );

  it.each([
    ['1,000', '1000'],
    ['10,000', '10000'],
    ['100,000', '100000'],
    ['1,25,000', '125000'],
    ['0.050', '0.05'],
    ['0.5', '0.5'],
  ])('%s is still read', (digits, value) => {
    expect(readAmount(digits)).toEqual({ ok: true, value });
  });
});
