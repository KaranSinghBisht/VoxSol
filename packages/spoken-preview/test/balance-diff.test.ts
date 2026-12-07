import { describe, expect, it } from 'vitest';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type ContactCounterparty,
  type Language,
  type PreviewMode,
} from '../src/index';
import {
  FEE,
  JUPITER,
  MUMMY,
  PAPA,
  PAPA_ADDRESS,
  SWAP,
  arriving,
  inr,
  mintOf,
  out,
  sendSol,
} from './fixtures';

const BOTH: readonly [Language, PreviewMode][] = [
  ['en', 'text'],
  ['hi', 'text'],
  ['en', 'speech'],
  ['hi', 'speech'],
];

describe('describeBalanceDiff: a swap', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You swap 0.5 SOL (about ₹3,450) on Jupiter and receive at least 41.236612 USDC (about ₹3,812). Network fee: 0.000005 SOL (about ₹0.03).',
    ],
    [
      'hi',
      'text',
      'आप Jupiter पर 0.5 SOL (लगभग ₹3,450) स्वैप करेंगे और कम से कम 41.236612 USDC (लगभग ₹3,812) पाएंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।',
    ],
    [
      'en',
      'speech',
      'You swap zero point five Sol, about three thousand four hundred fifty rupees, on Jupiter, and receive at least forty one point two three U S D C, about three thousand eight hundred twelve rupees. Network fee, zero point zero zero zero zero zero five Sol, about three paise.',
    ],
    [
      'hi',
      'speech',
      'आप Jupiter पर शून्य दशमलव पांच सोल, यानी लगभग तीन हज़ार चार सौ पचास रुपये, स्वैप करेंगे और कम से कम इकतालीस दशमलव दो तीन यू एस डी सी, यानी लगभग तीन हज़ार आठ सौ बारह रुपये, पाएंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।',
    ],
  ])('in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(SWAP, lang, mode)).toBe(expected);
  });
});

describe('describeBalanceDiff: the audit case, 1000.01 SOL to a contact', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You send 1,000.01 SOL (about ₹1,50,00,000) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03).',
    ],
    [
      'hi',
      'text',
      'आप Mummy (7xKX…gAsU) को 1,000.01 SOL (लगभग ₹1,50,00,000) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।',
    ],
    [
      'en',
      'speech',
      'You send at most one thousand and one Sol, about one crore fifty lakh rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise.',
    ],
    [
      'hi',
      'speech',
      'आप Mummy को ज़्यादा से ज़्यादा एक हज़ार और एक सोल, यानी लगभग एक करोड़ पचास लाख रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।',
    ],
  ])(
    'states the exact debit on screen and a bound in speech, in %s, %s mode',
    (lang, mode, expected) => {
      expect(describeBalanceDiff(sendSol(MUMMY), lang, mode)).toBe(expected);
    },
  );

  it('never states the rounded figure as the payment', () => {
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'text')).not.toContain('1,001');
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'speech')).not.toContain('send one thousand');
  });

  it('adds no bound when speech can say the amount exactly', () => {
    const diff: BalanceDiff = {
      movements: [out('USDC', 2_160_000n, inr(200), MUMMY)],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'speech')).toBe(
      'You send two point one six U S D C, about two hundred rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise.',
    );
    expect(describeBalanceDiff(diff, 'hi', 'speech')).not.toContain('ज़्यादा');
  });
});

describe('describeBalanceDiff: the recipient is bound into the confirmation', () => {
  it.each(BOTH)('says two contacts apart for the same amount, in %s, %s mode', (lang, mode) => {
    expect(describeBalanceDiff(sendSol(MUMMY), lang, mode)).not.toBe(
      describeBalanceDiff(sendSol(PAPA), lang, mode),
    );
  });

  it('tells apart two contacts with the same name by their short addresses on screen', () => {
    const rahulOne: ContactCounterparty = { ...MUMMY, name: 'Rahul' };
    const rahulTwo: ContactCounterparty = { ...PAPA, name: 'Rahul' };
    const first = describeBalanceDiff(sendSol(rahulOne), 'en', 'text');
    const second = describeBalanceDiff(sendSol(rahulTwo), 'en', 'text');
    expect(first).toContain('Rahul (7xKX…gAsU)');
    expect(second).toContain('Rahul (9WzD…AWWM)');
  });

  it('names the contact in speech, without any form of the address', () => {
    for (const lang of ['en', 'hi'] as const) {
      const spoken = describeBalanceDiff(sendSol(PAPA), lang, 'speech');
      expect(spoken).toContain('Papa');
      expect(spoken).not.toContain('…');
      expect(spoken).not.toContain(PAPA_ADDRESS.slice(0, 4));
    }
  });

  it('groups what goes to each recipient, in the order they first appear', () => {
    const diff: BalanceDiff = {
      movements: [
        out('SOL', 1_000_000_000n, inr(6900), MUMMY),
        out('USDC', 2_000_000n, inr(185), PAPA),
        out('USDT', 10_000_000n, inr(925.5), MUMMY),
      ],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 1 SOL (about ₹6,900) and 10 USDT (about ₹926) to Mummy (7xKX…gAsU) and send 2 USDC (about ₹185) to Papa (9WzD…AWWM). Network fee: 0.000005 SOL (about ₹0.03).',
    );
    expect(describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'आप Mummy (7xKX…gAsU) को 1 SOL (लगभग ₹6,900) और 10 USDT (लगभग ₹926) भेजेंगे और Papa (9WzD…AWWM) को 2 USDC (लगभग ₹185) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।',
    );
  });
});

describe('describeBalanceDiff: the audit case, a minimum of 16777216.999999999 SOL', () => {
  const diff: BalanceDiff = {
    movements: [
      out('USDC', 1_000_000n, inr(92.5), JUPITER),
      arriving('SOL', 16_777_216_999_999_999n, null),
    ],
    networkFee: FEE,
  };

  it('shows the exact minimum on screen', () => {
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You swap 1 USDC (about ₹93) on Jupiter and receive at least 1,67,77,216.999999999 SOL (price unavailable). Network fee: 0.000005 SOL (about ₹0.03).',
    );
  });

  it('rounds the minimum down in speech, never up to 16777217', () => {
    expect(describeBalanceDiff(diff, 'en', 'speech')).toContain(
      'receive at least one crore sixty seven lakh seventy seven thousand two hundred sixteen Sol, price unavailable.',
    );
    expect(describeBalanceDiff(diff, 'hi', 'speech')).toContain(
      'कम से कम एक करोड़ सड़सठ लाख सतहत्तर हज़ार दो सौ सोलह सोल, कीमत उपलब्ध नहीं, पाएंगे।',
    );
  });
});

// This case used to expect "You send 0.1235 SOL", a rounded debit stated as the exact payment.
describe('describeBalanceDiff: rounding direction', () => {
  const diff: BalanceDiff = {
    movements: [
      out('SOL', 123_410_000n, inr(851.5), JUPITER),
      arriving('USDC', 41_236_600n, inr(3812.2)),
    ],
    networkFee: FEE,
  };

  it('shows exact amounts on screen', () => {
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You swap 0.12341 SOL (about ₹852) on Jupiter and receive at least 41.2366 USDC (about ₹3,812). Network fee: 0.000005 SOL (about ₹0.03).',
    );
  });

  it('rounds what you give up and what you get down in speech, and says so', () => {
    expect(describeBalanceDiff(diff, 'hi', 'speech')).toBe(
      'आप Jupiter पर ज़्यादा से ज़्यादा शून्य दशमलव एक दो तीन पांच सोल, यानी लगभग आठ सौ बावन रुपये, स्वैप करेंगे और कम से कम इकतालीस दशमलव दो तीन यू एस डी सी, यानी लगभग तीन हज़ार आठ सौ बारह रुपये, पाएंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी।',
    );
    expect(describeBalanceDiff(diff, 'en', 'speech')).toMatch(
      /^You swap at most zero point one two three five Sol, about eight hundred fifty two rupees, on Jupiter, and receive at least forty one point two three U S D C,/,
    );
  });
});

describe('describeBalanceDiff: fees', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'No tokens leave or arrive. You pay only the network fee: 0.000005 SOL (about ₹0.03).',
    ],
    ['hi', 'text', 'न कोई टोकन जाएगा, न आएगा। आप सिर्फ़ नेटवर्क फ़ीस देंगे: 0.000005 SOL (लगभग ₹0.03)।'],
    [
      'en',
      'speech',
      'No tokens leave or arrive. You pay only the network fee, zero point zero zero zero zero zero five Sol, about three paise.',
    ],
    [
      'hi',
      'speech',
      'न कोई टोकन जाएगा, न आएगा। आप सिर्फ़ नेटवर्क फ़ीस देंगे, शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे।',
    ],
  ])('says a fee-only transaction still costs the fee, in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff({ movements: [], networkFee: FEE }, lang, mode)).toBe(expected);
  });

  it('says when nothing moves and nothing is paid', () => {
    const diff: BalanceDiff = { movements: [], networkFee: { lamports: 0n, value: null } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'No tokens leave or arrive. No network fee.',
    );
    expect(describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'न कोई टोकन जाएगा, न आएगा। कोई नेटवर्क फ़ीस नहीं लगेगी।',
    );
  });

  it('says when a transfer carries no network fee', () => {
    const diff: BalanceDiff = { ...SWAP, networkFee: { lamports: 0n, value: inr(0) } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toMatch(/\. No network fee\.$/);
  });

  it('rounds a long fee up in speech and says "at most"', () => {
    const diff: BalanceDiff = { ...SWAP, networkFee: { lamports: 12_345n, value: inr(0.07) } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toContain(
      'Network fee: 0.000012345 SOL (about ₹0.07).',
    );
    expect(describeBalanceDiff(diff, 'en', 'speech')).toContain(
      'Network fee, at most zero point zero zero zero zero one two three five Sol, about seven paise.',
    );
  });

  it.each(BOTH)('reads an unpriced fee as price unavailable, in %s, %s mode', (lang, mode) => {
    const diff: BalanceDiff = { ...SWAP, networkFee: { lamports: 5000n, value: null } };
    const preview = describeBalanceDiff(diff, lang, mode);
    expect(preview).toContain(lang === 'en' ? 'price unavailable' : 'कीमत उपलब्ध नहीं');
    expect(preview).not.toContain('₹0.03');
  });
});

describe('describeBalanceDiff: routing fee', () => {
  const diff: BalanceDiff = {
    ...SWAP,
    routingFee: { mint: mintOf('USDC'), baseUnits: 41_234n, value: inr(3.81) },
  };

  it.each<[Language, PreviewMode, string]>([
    ['en', 'text', 'Routing fee: 0.041234 USDC (about ₹4).'],
    ['hi', 'text', 'रूटिंग फ़ीस 0.041234 USDC (लगभग ₹4) लगेगी।'],
    [
      'en',
      'speech',
      'Routing fee, at most zero point zero four one two four U S D C, about four rupees.',
    ],
    [
      'hi',
      'speech',
      'रूटिंग फ़ीस ज़्यादा से ज़्यादा शून्य दशमलव शून्य चार एक दो चार यू एस डी सी, यानी लगभग चार रुपये, लगेगी।',
    ],
  ])('is exact on screen and bounded in speech, in %s, %s mode', (lang, mode, expectedEnding) => {
    expect(describeBalanceDiff(diff, lang, mode).endsWith(expectedEnding)).toBe(true);
  });

  it('says nothing about routing when there is no routing fee', () => {
    expect(describeBalanceDiff(SWAP, 'en', 'text')).not.toContain('Routing');
  });
});

describe('describeBalanceDiff: other shapes', () => {
  it('describes tokens arriving with nothing leaving', () => {
    const diff: BalanceDiff = {
      movements: [arriving('SOL', 2_039_280n, inr(14.1))],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You receive at least 0.00203928 SOL (about ₹14). Network fee: 0.000005 SOL (about ₹0.03).',
    );
    expect(describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'आप कम से कम 0.00203928 SOL (लगभग ₹14) पाएंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।',
    );
  });

  it('shows big amounts in lakh and crore, exactly', () => {
    const diff: BalanceDiff = {
      movements: [out('USDC', 150_000_000_000n, inr(13_875_000), MUMMY)],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toMatch(
      /^You send 1,50,000 USDC \(about ₹1,38,75,000\) to Mummy/,
    );
    expect(describeBalanceDiff(diff, 'en', 'speech')).toMatch(
      /^You send one lakh fifty thousand U S D C, about one crore thirty eight lakh seventy five thousand rupees, to Mummy\./,
    );
  });

  it('reads unpriced tokens as price unavailable, never as ₹0', () => {
    const diff: BalanceDiff = {
      movements: [out('SOL', 500_000_000n, null, JUPITER), arriving('USDC', 1n, null)],
      networkFee: FEE,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You swap 0.5 SOL (price unavailable) on Jupiter and receive at least 0.000001 USDC (price unavailable). Network fee: 0.000005 SOL (about ₹0.03).',
    );
    expect(describeBalanceDiff(diff, 'hi', 'speech')).toContain(
      'कम से कम शून्य दशमलव शून्य शून्य शून्य शून्य शून्य एक यू एस डी सी, कीमत उपलब्ध नहीं, पाएंगे।',
    );
  });

  it.each<[Language]>([['en'], ['hi']])('keeps %s speech free of digits and symbols', (lang) => {
    for (const diff of [SWAP, sendSol(MUMMY), { movements: [], networkFee: FEE }]) {
      expect(describeBalanceDiff(diff, lang, 'speech')).not.toMatch(/[\p{Nd}₹$…]/u);
    }
  });

  it.each(BOTH)('writes NFC text, in %s, %s mode', (lang, mode) => {
    const preview = describeBalanceDiff(sendSol(MUMMY), lang, mode);
    expect(preview).toBe(preview.normalize('NFC'));
  });
});
