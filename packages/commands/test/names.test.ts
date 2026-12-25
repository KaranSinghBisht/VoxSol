import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCommand } from '../src/parser/parse-command';
import { nearName } from '../src/names/near-name';
import { soundsLike } from '../src/names/sounds-like';

// The real functions, with their calls counted: how much work a name takes is
// the same on any machine, and how long it takes is not.
vi.mock('../src/names/sounds-like', { spy: true });
vi.mock('../src/parser/parse-command', { spy: true });
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** Names as Hindi writes them, each with the ways people save them in English letters. */
const SAME: readonly (readonly [string, string])[] = [
  ['मम्मी', 'Mummy Mommy Mummi'],
  ['मॉम', 'Mom'],
  ['माँ', 'Maa Ma'],
  ['पापा', 'Papa Pappa'],
  ['दीदी', 'Didi Deedi'],
  ['भैया', 'Bhaiya Bhaiyya'],
  ['भाभी', 'Bhabhi Bhabi'],
  ['मौसी', 'Mausi Mousi'],
  ['बुआ', 'Bua'],
  ['ताऊ', 'Tau'],
  ['अम्मा', 'Amma'],
  ['आंटी', 'Aunty Aunti'],
  ['अंकल', 'Uncle'],
  ['डैडी', 'Daddy'],
  ['राहुल', 'Rahul Raahul'],
  ['प्रिया', 'Priya Priyaa Pria'],
  ['रवि', 'Ravi'],
  ['अंकित', 'Ankit'],
  ['करण', 'Karan'],
  ['नेहा', 'Neha'],
  ['संजय', 'Sanjay Sanjai'],
  ['पूजा', 'Pooja Puja Poojah'],
  ['श्रेया', 'Shreya'],
  ['विक्रम', 'Vikram'],
  ['अमित', 'Amit'],
  ['दीपक', 'Deepak Dipak'],
  ['सुनील', 'Sunil Suneel'],
  ['सीमा', 'Seema Sima'],
  ['गौरव', 'Gaurav Gourav'],
  ['अभिषेक', 'Abhishek'],
  ['लक्ष्मी', 'Lakshmi Laxmi'],
  ['कृष्ण', 'Krishna'],
  ['आदित्य', 'Aditya Aaditya'],
  ['नरेंद्र', 'Narendra'],
  ['ज्ञान', 'Gyan'],
  ['ऋषि', 'Rishi'],
  ['कार्तिक', 'Kartik Karthik'],
  ['प्रीति', 'Preeti Priti Preethi'],
  ['दिव्या', 'Divya'],
  ['सिंह', 'Singh'],
  ['वर्मा', 'Verma Varma'],
  ['चौधरी', 'Chaudhary Choudhary'],
  ['मुखर्जी', 'Mukherjee'],
  ['मोहम्मद', 'Mohammad Mohammed Mohamed'],
  ['आयशा', 'Ayesha Aisha'],
  ['फ़ातिमा', 'Fatima'],
  ['ज़ोया', 'Zoya'],
  ['गुरप्रीत', 'Gurpreet'],
  ['शाहरुख़', 'Shahrukh'],
  ['पिंकी', 'Pinky Pinki'],
  ['छोटू', 'Chhotu Chotu'],
  ['गुड्डू', 'Guddu'],
  ['जॉन', 'John'],
  ['डेविड', 'David'],
  ['एलेक्स', 'Alex'],
  ['क्रिस', 'Chris'],
  ['मेटामास्क', 'Metamask MetaMask'],
];

/** Pairs somebody could hear or type wrongly, and must never be taken for each other. */
const DIFFERENT: readonly (readonly [string, string])[] = [
  ['मम्मी', 'Mama Mom Mummy2 Mimi'],
  ['मामा', 'Mummy Mami'],
  ['पापा', 'Baba Pappu Papaji'],
  ['दीदी', 'Dada Dadi'],
  ['नाना', 'Nani'],
  ['रिया', 'Priya'],
  ['प्रिया', 'Riya Priyanka'],
  ['राहुल', 'Rohit Rahil Rahul2'],
  ['रोहन', 'Rohit Rohini Mohan'],
  ['अमित', 'Ankit Sumit Amita'],
  ['करण', 'Kiran Karina Karn2'],
  ['राज', 'Raja Raju'],
  ['रमा', 'Ram'],
  ['कमल', 'Kamala Kamla'],
  ['अनिल', 'Sunil Anita'],
  ['यश', 'Ash'],
  ['नेहा', 'Nisha'],
  ['विकास', 'Vikash Vicky'],
  ['सोनू', 'Monu Sonia'],
  ['दीपक', 'Deepika'],
];

const pairs = (table: typeof SAME) =>
  table.flatMap(([hindi, latin]) => latin.split(' ').map((name) => [hindi, name] as const));

describe('names that sound the same', () => {
  it.each(pairs(SAME))('%s is %s, whichever way round', (hindi, latin) => {
    expect(soundsLike(hindi, latin)).toBe(true);
    expect(soundsLike(latin, hindi)).toBe(true);
  });

  it.each(pairs(DIFFERENT))('%s is not %s', (hindi, latin) => {
    expect(soundsLike(hindi, latin)).toBe(false);
    expect(soundsLike(latin, hindi)).toBe(false);
  });

  it('is told in one script too, by how the letters sound', () => {
    for (const [one, other] of [
      ['Pooja', 'Puja'],
      ['Meta Mask', 'Metamask'],
      ['Deepak', 'dipak'],
      ['Preethi', 'Priti'],
      ['Zoë', 'Zoe'],
      ['पूजा', 'पुजा'],
      ['अन्किता', 'अंकिता'],
      ['प्रीया', 'प्रिया'],
    ] as const) {
      expect(soundsLike(one, other), `${one}, ${other}`).toBe(true);
    }
    for (const [one, other] of [
      ['Priya', 'Riya'],
      ['Rahul', 'Rahul bhai'],
      ['Ankit', 'Ankita'],
      ['Mumy', 'Mom'],
      ['रवि', 'रानी'],
    ] as const) {
      expect(soundsLike(one, other), `${one}, ${other}`).toBe(false);
    }
  });

  it('says no to nothing, to other scripts and to what has no sound here', () => {
    expect(soundsLike('', '')).toBe(false);
    expect(soundsLike('!', 'Mummy')).toBe(false);
    expect(soundsLike('मम्मी', 'мама')).toBe(false);
    expect(soundsLike('ॐ', 'Om')).toBe(false);
  });

  it('takes no more steps for a name made to be slow', () => {
    // Trying each way to spell each letter in turn would double the work with
    // every letter. Followed side by side, it grows with the square at most.
    const tries = vi.spyOn(String.prototype, 'startsWith');
    const stepsFor = (letters: number): number => {
      tries.mockClear();
      expect(soundsLike('म'.repeat(letters), `${'m'.repeat(letters - 1)}x`)).toBe(false);
      return tries.mock.calls.length;
    };
    const [short, long] = [stepsFor(8), stepsFor(16)];
    expect(short).toBeGreaterThan(0);
    expect(long).toBeLessThanOrEqual(short * 5);
  });
});

describe('the contact a command seems to name', () => {
  const BOOK = ['Mummy', 'Papa', 'Rahul Verma', 'Ankit'];

  it('is named with the words that sound like it, and the command with its saved name', () => {
    expect(nearName('मम्मी को ₹500 भेजो।', BOOK)).toEqual({
      said: 'मम्मी',
      name: 'Mummy',
      text: 'Mummy को ₹ 500 भेजो ।',
      intent: parseCommand('Mummy ko ₹500 bhejo', { contacts: BOOK }),
    });
    expect(nearName('राहुल वर्मा को 5 USDC भेज दो', BOOK)).toMatchObject({
      said: 'राहुल वर्मा',
      name: 'Rahul Verma',
    });
    expect(nearName('Send 5 USDC to Papaa', BOOK)).toMatchObject({ said: 'Papaa', name: 'Papa' });
  });

  it('reads back as exactly the payment that was asked for', () => {
    const near = nearName('मम्मी को ₹500 भेजो।', BOOK);
    expect(parseCommand(near?.text ?? '', { contacts: BOOK })).toEqual({
      type: 'send',
      contact: 'Mummy',
      token: 'USDC',
      amount: { value: '500', unit: 'inr' },
    });
  });

  it('is nobody when two contacts sound like it, or none does', () => {
    expect(nearName('मम्मी को ₹500 भेजो', ['Mummy', 'Mommy'])).toBeNull();
    expect(nearName('दीदी को ₹500 भेजो', BOOK)).toBeNull();
    expect(nearName('मम्मी को ₹500 भेजो', [])).toBeNull();
  });

  it('leaves every rule of the parser standing, and says what else is wrong', () => {
    const reasons = [
      ['मम्मी को SOL भेजो', 'needs_amount'],
      ['मम्मी को पैसे भेजो', 'needs_amount'],
      ['मम्मी को 500 भेजो', 'ambiguous'],
      ['मम्मी को ₹500 मत भेजो', null],
      ['राहुल के पापा को ₹500 भेजो', null],
    ] as const;
    for (const [text, reason] of reasons) {
      const near = nearName(text, BOOK);
      expect(near?.intent ?? null, text).toEqual(
        reason === null ? null : { type: 'unknown', reason },
      );
    }
  });

  it('is never a payment where the parser would refuse one', () => {
    for (const text of [
      'राहुल के पापा को ₹500 भेजो',
      'मम्मी और पापा को ₹500 भेजो',
      'मम्मी को ₹500 मत भेजो',
      'क्या मम्मी को ₹500 भेजूं?',
      'कल मम्मी को ₹500 भेजना',
      'मम्मी से ₹500 मांगो',
      'मम्मी',
      'मम्मी को ₹500 भेजो 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
    ]) {
      expect(nearName(text, BOOK)?.intent.type, text).not.toBe('send');
    }
  });

  it('compares each place with each contact once, and reads the command again for none', () => {
    const book = Array.from(
      { length: 200 },
      (_, at) => `Mummy ${String.fromCharCode(97 + (at % 26))}${String(at)}`,
    );
    vi.mocked(soundsLike).mockClear();
    vi.mocked(parseCommand).mockClear();
    expect(nearName('मम्मी को '.repeat(50), book)).toBeNull();
    // 100 words hold 100 + 99 + 98 + 97 runs of one to four.
    expect(soundsLike).toHaveBeenCalledTimes(394 * book.length);
    expect(parseCommand).not.toHaveBeenCalled();
  });
});
