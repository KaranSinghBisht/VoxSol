import { keyed, spellings } from '../text/key';

/** What a verb asks for. A quote is recognized from a question, not a verb (see QUESTION_WORDS). */
export type Action = 'send' | 'buy' | 'sell' | 'swap' | 'price' | 'portfolio' | 'cancel';

export interface Verb {
  readonly action: Action;
  /**
   * A bare stem ("bhej", "bech", "kar", "भेज") takes a softening particle
   * after it: "bhej do", "bech de", "kar dijiye". After a stem, "do" is that
   * particle, not the number two.
   */
  readonly stem: boolean;
}

const verbs = (action: Action, stem: boolean, words: readonly string[]): [string, Verb][] =>
  words.map((word) => [word, { action, stem }]);

export const VERBS: ReadonlyMap<string, Verb> = keyed([
  ...verbs('send', true, ['bhej', 'भेज', 'de', 'दे']),
  ...verbs('send', false, [
    'bhejo',
    'bhejna',
    'bhejne',
    'bhejiye',
    'bhejie',
    'bhejiyega',
    'bhejen',
    'bhejein',
    'bhejdo',
    'bhejde',
    'send',
    'transfer',
    'pay',
    'give',
    'dijiye',
    'dijie',
    'deejiye',
    'dijiyega',
    'dedo',
    'dena',
    'देना',
    'भेजो',
    'भेजना',
    'भेजने',
    'भेजिए',
    'भेजिये',
    'भेजिएगा',
    'भेजियेगा',
    'भेजें',
    'भेजदो',
    'दीजिए',
    'दीजिये',
    'दीजिएगा',
    'दीजियेगा',
    'ट्रांसफर',
    'सेंड',
  ]),
  ...verbs('buy', true, ['kharid', 'khareed', 'le', 'खरीद', 'ले']),
  ...verbs('buy', false, [
    'kharido',
    'khareedo',
    'kharidna',
    'khareedna',
    'kharidne',
    'kharidiye',
    'khareediye',
    'kharidlo',
    'kharidle',
    'lena',
    'lo',
    'लो',
    'buy',
    'purchase',
    'खरीदो',
    'खरीदना',
    'खरीदने',
    'खरीदिए',
    'खरीदें',
    'लेना',
  ]),
  ...verbs('sell', true, ['bech', 'बेच']),
  ...verbs('sell', false, [
    'becho',
    'bechna',
    'bechne',
    'bechiye',
    'bechdo',
    'bechde',
    'sell',
    'बेचो',
    'बेचना',
    'बेचने',
    'बेचिए',
    'बेचें',
  ]),
  ...verbs('swap', true, ['badal', 'बदल']),
  ...verbs('swap', false, [
    'badlo',
    'badalna',
    'badliye',
    'badaliye',
    'badaldo',
    'swap',
    'convert',
    'exchange',
    'change',
    'बदलो',
    'बदलना',
    'बदलिए',
    'स्वैप',
    'कन्वर्ट',
  ]),
  ...verbs('price', false, [
    'price',
    'prices',
    'rate',
    'rates',
    'bhav',
    'bhaav',
    'daam',
    'kimat',
    'keemat',
    'qeemat',
    'कीमत',
    'भाव',
    'दाम',
    'रेट',
    'प्राइस',
  ]),
  ...verbs('portfolio', false, [
    'balance',
    'balances',
    'portfolio',
    'holdings',
    'बैलेंस',
    'पोर्टफोलियो',
    'होल्डिंग्स',
  ]),
  ...verbs('cancel', true, ['ruk', 'rehne', 'rahne', 'chhod', 'रुक', 'रहने', 'छोड़']),
  ...verbs('cancel', false, [
    'cancel',
    'ruko',
    'rukiye',
    'rukjao',
    'roko',
    'rokiye',
    'stop',
    'abort',
    'chhodo',
    'chodo',
    'nevermind',
    'band',
    'radd',
    'raddh',
    'बंद',
    'कैंसल',
    'कैंसिल',
    'रद्द',
    'रुको',
    'रुकिए',
    'रोको',
    'छोड़ो',
  ]),
]);

/**
 * Light verbs and auxiliaries that carry no action of their own: "transfer
 * kar do", "cancel karo", "dikhao". A stem among them ("kar") takes a particle.
 */
export const LIGHT_VERBS: ReadonlyMap<string, boolean> = keyed([
  ...['kar', 'कर', 'ho', 'jao', 'जाओ'].map((word) => [word, true] as const),
  ...[
    'karo',
    'karna',
    'karne',
    'kariye',
    'kijiye',
    'kijie',
    'kijiyega',
    'karein',
    'karen',
    'kardo',
    'karde',
    'करो',
    'करना',
    'करें',
    'कीजिए',
    'कीजिएगा',
    'कीजियेगा',
    'करिए',
    'batao',
    'bataiye',
    'bata',
    'बताओ',
    'बताइए',
    'dikhao',
    'dikhaiye',
    'dikha',
    'दिखाओ',
    'दिखाइए',
    'check',
    'show',
    'tell',
    'hai',
    'hain',
    'है',
    'हैं',
    'raha',
    'rahi',
    'rahe',
    'रहा',
    'रही',
    'chal',
    'चल',
    'is',
    'are',
    'what',
    "what's",
    'whats',
  ].map((word) => [word, false] as const),
]);

/** Softening particles that follow a stem: "bhej do", "bech de", "kharid lo", "रहने दो". */
export const PARTICLES_AFTER_STEM: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'do',
          'de',
          'dena',
          'dijiye',
          'dijie',
          'deejiye',
          'dijiyega',
          'dein',
          'den',
          'lo',
          'le',
          'lijiye',
          'lena',
          'दो',
          'दे',
          'देना',
          'दीजिए',
          'दीजिये',
          'दीजिएगा',
          'दीजियेगा',
          'दें',
          'लो',
          'ले',
          'लीजिए',
          'लेना',
        ],
      ],
    ]),
  ).keys(),
);

/**
 * "Shall I send?", "kharidun?": the subjunctive asks whether to act. Inside a
 * quote ("agar main 1 SOL bechu to kitne USDC milenge") it names the trade;
 * anywhere else the command is a question, and refused.
 */
export const SUBJUNCTIVE_VERBS: ReadonlyMap<string, Action> = keyed([
  ...[
    'bhejun',
    'bhejoon',
    'bhejoo',
    'bhejdu',
    'bhejdun',
    'bhejdoon',
    'doon',
    'dun',
    'भेजूं',
    'भेजू',
    'दूं',
  ].map((word) => [word, 'send'] as const),
  ...[
    'kharidun',
    'kharidu',
    'kharidoon',
    'khareedun',
    'khareedu',
    'lun',
    'loon',
    'खरीदूं',
    'खरीदू',
    'लूं',
  ].map((word) => [word, 'buy'] as const),
  ...['bechun', 'bechu', 'bechoon', 'बेचूं', 'बेचू'].map((word) => [word, 'sell'] as const),
  ...['badlun', 'badloon', 'बदलूं'].map((word) => [word, 'swap'] as const),
]);

/** Parts of a question about amounts. */
export type QuestionWord = 'how_much' | 'yield' | 'have';

/**
 * "kitna ... milega" asks for a quote; "kitna ... hai mere paas" for the
 * portfolio; "kitne ka" for a price.
 */
export const QUESTION_WORDS: ReadonlyMap<string, QuestionWord> = keyed([
  ...spellings<QuestionWord>([
    ['how_much', ['kitna', 'kitne', 'kitni', 'कितना', 'कितने', 'कितनी']],
    [
      'yield',
      [
        'milega',
        'milenge',
        'milegi',
        'milta',
        'milte',
        'aayega',
        'aayenge',
        'ayega',
        'ayenge',
        'aaega',
        'aaenge',
        'मिलेगा',
        'मिलेंगे',
        'मिलेगी',
        'आएगा',
        'आएंगे',
        'आयेगा',
        'आयेंगे',
        'get',
        'receive',
      ],
    ],
    ['have', ['paas', 'pass', 'पास', 'have', 'wallet', 'वॉलेट', 'account']],
  ]),
]);
