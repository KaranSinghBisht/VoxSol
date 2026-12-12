import { describe, expect, it } from 'vitest';
import {
  CONTACT_NAME_PROBLEMS,
  ContactName,
  contactNameProblem,
  type ContactNameProblem,
} from '../src/index';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** A real address with no digit in it. */
const LETTERS_ONLY = 'BXGQhCvADukRpFEpiiHrokgdBxpboywetaRmjriAgFAX';

describe('contactNameProblem: valid names', () => {
  it.each([
    'Mom',
    'AnantharamanVenkataramanKrishnan',
    'SrinivasaraghavanVenkatasubramanian',
    'Papa ji Ravi Kumar Sharma Pune Chacha Tau',
    'राहुल भैया दिल्ली वाले',
    'Neha.S',
    'Ravi...',
    '...Ravi',
    'Batch 2019 Rohan',
    'Prof. Sharma',
    'Flat 12',
    'Ravi 2',
  ])('accepts %s', (name) => {
    expect(contactNameProblem(name)).toBeNull();
  });
});

describe('contactNameProblem: the rule each name breaks', () => {
  it.each<[string, ContactNameProblem]>([
    ['', 'empty'],
    ['   ', 'empty'],
    ['l'.repeat(65), 'too_long'],
    ['Ra​hul', 'hidden_character'],
    ['‮mom', 'hidden_character'],
    [ADDRESS, 'address'],
    [LETTERS_ONLY, 'address'],
    [`Mom ${ADDRESS.replace(/(.{4})/g, '$1 ')}`, 'address'],
    ['7xKX...gAsU', 'address'],
    ['Mummy 7xKX…gAsU', 'address'],
    ['Mom..Dad', 'address'],
    // A piece of an address: it does not decode to one, but reads like one.
    [ADDRESS.slice(0, 32), 'address'],
    [ADDRESS.slice(0, 42), 'address'],
    ['7хКХtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', 'address'],
    ['7xKXtg2CW87d97TXJS0pbD5jBkheTqA8lTZRuJosgAsU', 'address'],
    ['7xKX ... gAsU', 'address'],
    ['7xKX⋯gAsU', 'address'],
    ['7xKX···gAsU', 'address'],
    ['9876543210', 'long_number'],
    ['Ravi +91 98765 43210', 'long_number'],
    ['98765_43210', 'long_number'],
    ['98765/43210', 'long_number'],
    ['98765,43210', 'long_number'],
    ['98765\u200B43210', 'hidden_character'],
    [' Mom', 'not_normalized'],
    ['Mom ', 'not_normalized'],
    ['Ｍｏｍ', 'not_normalized'],
    ['Mom　', 'not_normalized'],
  ])('flags %j as %s', (name, problem) => {
    expect(contactNameProblem(name)).toBe(problem);
  });

  it('lists every problem it can return', () => {
    expect([...CONTACT_NAME_PROBLEMS]).toEqual([
      'empty',
      'too_long',
      'hidden_character',
      'address',
      'long_number',
      'mixed_scripts',
      'not_normalized',
    ]);
  });
});

describe('ContactName uses the same rule', () => {
  const corpus = [
    'Mom',
    ' Rahul bhai ',
    'Ｍｏｍ',
    'AnantharamanVenkataramanKrishnan',
    'Neha.S',
    '7xKX...gAsU',
    'Mummy 7xKX…gAsU',
    ADDRESS,
    LETTERS_ONLY,
    '9876543210',
    'Ra​hul',
    'l'.repeat(65),
    '',
  ];

  it.each(corpus)('agrees with contactNameProblem on %j', (raw) => {
    const result = ContactName.safeParse(raw);
    const normalized = raw.normalize('NFKC').trim();
    expect(result.success).toBe(contactNameProblem(normalized) === null);
    if (result.success) expect(contactNameProblem(result.data)).toBeNull();
  });

  it('reports one issue, with a message that says what to do', () => {
    const cases: [string, RegExp][] = [
      ['', /saved contact/],
      ['l'.repeat(65), /at most 64 characters/],
      ['Ra​hul', /invisible characters/],
      ['7xKX...gAsU', /never an address/],
      ['9876543210', /phone or account number/],
    ];
    for (const [raw, message] of cases) {
      const issues = ContactName.safeParse(raw).error?.issues ?? [];
      expect(issues).toHaveLength(1);
      expect(issues[0]?.message).toMatch(message);
    }
  });
});
