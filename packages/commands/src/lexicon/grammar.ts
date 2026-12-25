import { keyed, spellings } from '../text/key';

/** Currencies an amount can be named in. Paise are left out: "paise" also just means money. */
export const FIAT_WORDS: ReadonlyMap<string, 'inr' | 'usd'> = keyed(
  spellings<'inr' | 'usd'>([
    [
      'inr',
      [
        'rupaye',
        'rupaiye',
        'rupay',
        'rupees',
        'rupee',
        'rupiya',
        'rupya',
        'rupaya',
        'rupiye',
        'rupaiya',
        'rs',
        'inr',
        '₹',
        '/-',
        'रुपये',
        'रुपए',
        'रुपया',
        'रुपयों',
        'रुपैया',
        'रु',
      ],
    ],
    ['usd', ['dollar', 'dollars', 'usd', '$', 'डॉलर', 'डालर']],
  ]),
);

/** Words that tie a word to its neighbours. */
export type Marker = 'ko' | 'to' | 'ka' | 'se' | 'mein' | 'for' | 'with' | 'liye' | 'worth';

/**
 * "ko" follows a recipient in Hindi ("Mummy ko") and the thing changed in a
 * swap ("SOL ko USDC mein"); "to" comes before an English recipient and a
 * swap's target; "ka" ties an amount to a token ("100 USDC ka SOL"); "se"
 * marks what is paid with; "mein" what is swapped into.
 */
export const MARKERS: ReadonlyMap<string, Marker> = keyed(
  spellings<Marker>([
    ['ko', ['ko', 'को']],
    ['to', ['to', 'into']],
    ['ka', ['ka', 'ke', 'ki', 'का', 'के', 'की', 'of']],
    ['se', ['se', 'से', 'from']],
    ['mein', ['mein', 'me', 'mai', 'में', 'mei']],
    ['for', ['for']],
    ['with', ['with', 'using']],
    ['liye', ['liye', 'लिए', 'लिये']],
    ['worth', ['worth']],
  ]),
);

/** Joins two clauses: "bhejo aur kharido". */
export const CONJUNCTIONS: ReadonlySet<string> = new Set(
  keyed(
    spellings([[true, ['aur', 'and', 'और', '&', 'phir', 'fir', 'फिर', 'then', 'also']]]),
  ).keys(),
);

/** "nahi" corrects an amount ("50 nahi, 15") or, before a verb, negates it; "mat" always negates. */
export const NEGATIONS: ReadonlyMap<string, 'nahi' | 'mat'> = keyed(
  spellings<'nahi' | 'mat'>([
    ['nahi', ['nahi', 'nahin', 'nhi', 'nai', 'नहीं', 'नही', 'not', 'no', 'never']],
    ['mat', ['mat', 'मत', "don't", 'dont', "didn't", "won't"]],
  ]),
);

/** Everything, all of it, the whole balance: an amount the intent cannot express. */
export const ALL_OF_IT: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'sab',
          'sabhi',
          'saara',
          'sara',
          'saare',
          'sare',
          'saari',
          'poora',
          'pura',
          'poore',
          'pure',
          'all',
          'everything',
          'entire',
          'whole',
          'max',
          'maximum',
          'jitna',
          'jitne',
          'सब',
          'सारा',
          'सारे',
          'सारी',
          'पूरा',
          'पूरे',
        ],
      ],
    ]),
  ).keys(),
);

/** Some, a little: an amount that is not a number. */
export const VAGUE_AMOUNTS: ReadonlySet<string> = new Set(
  keyed(
    spellings([[true, ['thoda', 'thodi', 'thode', 'kuch', 'some', 'few', 'little', 'थोड़ा', 'कुछ']]]),
  ).keys(),
);

/** "mera aadha SOL" is half of a holding, not half a SOL. */
export const POSSESSIVES: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'mera',
          'meri',
          'mere',
          'apna',
          'apni',
          'apne',
          'my',
          'mine',
          'मेरा',
          'मेरी',
          'मेरे',
          'अपना',
          'अपनी',
          'अपने',
        ],
      ],
    ]),
  ).keys(),
);

/** Respectful forms that can end or start a name: "Sharma ji", "Rahul bhai", "Priya Didi". */
export const HONORIFICS: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'ji',
          'bhai',
          'bhaiya',
          'bhaia',
          'didi',
          'sir',
          'madam',
          'maam',
          'uncle',
          'aunty',
          'auntie',
          'sahab',
          'saab',
          'जी',
          'भाई',
          'भैया',
          'दीदी',
        ],
      ],
    ]),
  ).keys(),
);

/** Words that say nothing about the command: hesitations, politeness, "abhi", English glue. */
export const FILLERS: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'umm',
          'um',
          'uh',
          'uhh',
          'hmm',
          'haan',
          'han',
          'ha',
          'achha',
          'acha',
          'accha',
          'ok',
          'okay',
          'theek',
          'thik',
          'yaar',
          'yar',
          'please',
          'kripya',
          'kripaya',
          'pls',
          'plz',
          'kripya',
          'kripaya',
          'krupya',
          'dhanyavaad',
          'dhanyawad',
          'dhanyavad',
          'shukriya',
          'thanks',
          'thank',
          'thx',
          'zara',
          'jara',
          'jaldi',
          'na',
          'naa',
          'toh',
          'bas',
          'hey',
          'hi',
          'hello',
          'voxsol',
          'boss',
          'abhi',
          'now',
          'right',
          'current',
          'currently',
          'today',
          'aaj',
          'kya',
          'the',
          'i',
          'you',
          'we',
          'can',
          'could',
          'would',
          'will',
          'it',
          'mujhe',
          'main',
          'turant',
          'want',
          'wanna',
          'need',
          'like',
          'chahta',
          'chahti',
          'chahte',
          'anymore',
          'koi',
          'zarurat',
          'jarurat',
          'pe',
          'par',
          'हां',
          'हाँ',
          'अच्छा',
          'ज़रा',
          'जल्दी',
          'ना',
          'न',
          'बस',
          'तो',
          'प्लीज़',
          'कृपया',
          'धन्यवाद',
          'शुक्रिया',
          'यार',
          'अभी',
          'आज',
          'क्या',
          'मुझे',
          'मैं',
          'चाहता',
          'चाहती',
          'ज़रूरत',
          'कोई',
          'पर',
          'पे',
        ],
      ],
    ]),
  ).keys(),
);

/** Money in general, not a unit: "kitne paise hain", "paise bhej do". */
export const MONEY_WORDS: ReadonlySet<string> = new Set(
  keyed(spellings([[true, ['paise', 'paisa', 'पैसे', 'पैसा', 'money', 'funds']]])).keys(),
);

/** Words that make a recipient two or more people: "Mummy aur Papa dono ko". */
export const LIST_WORDS: ReadonlySet<string> = new Set(
  keyed(
    spellings([[true, ['dono', 'donon', 'दोनों', 'both', 'sabko', 'everyone', 'everybody']]]),
  ).keys(),
);
