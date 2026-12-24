import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { readAsk } from '../read-ask';

const read = (words: string, contact: string) =>
  readAsk(words.replaceAll(/[“”]/g, ''), { contacts: [contact, 'Ravi'] }, true).intent;

/** What the app tells people to type or say has to be something it understands by itself. */
describe('the examples on screen', () => {
  it.each([
    ['English', en.Ask.placeholder],
    ['Hindi', hi.Ask.placeholder],
  ])('in Ask, in %s, is a payment', (_language, words) => {
    expect(read(words, 'Mummy')).toEqual({
      type: 'send',
      contact: 'Mummy',
      token: 'SOL',
      amount: { value: '1', unit: 'token' },
    });
  });

  it.each([
    ['English', en.Ask.intro, 'the price of SOL'],
    ['Hindi', hi.Ask.intro, 'SOL की कीमत'],
  ])("in Ask's intro, in %s, is a question about a price", (_language, intro, words) => {
    expect(intro).toContain(words);
    expect(read(words, 'Mummy')).toEqual({ type: 'get_price', token: 'SOL' });
  });

  it.each([
    ['English', en.Voice.sayExample, 'Mummy'],
    ['Hindi', hi.Voice.sayExample, 'मम्मी'],
  ])('in Talk, in %s, is a payment in rupees', (_language, words, contact) => {
    expect(read(words, contact)).toEqual({
      type: 'send',
      contact,
      token: 'USDC',
      amount: { value: '500', unit: 'inr' },
    });
  });
});
