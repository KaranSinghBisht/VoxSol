import type { TokenSymbol } from '@voxsol/intents/tokens';
import { keyed, spellings } from '../text/key';

/**
 * The beta's tokens and how people type or say them. Speech-to-text spells
 * tickers out ("yu es dee see"); those multi-word forms are in
 * ASSET_PHRASES. Every spoken name `@voxsol/spoken-preview` uses (Sol, सोल,
 * "U S D C", "यू एस डी सी") is here, so a spoken preview reads back.
 */
export const ASSET_WORDS: ReadonlyMap<string, TokenSymbol> = keyed(
  spellings<TokenSymbol>([
    ['SOL', ['sol', 'sols', 'solana', 'सोल', 'सोलाना']],
    ['USDC', ['usdc', 'यूएसडीसी']],
    ['USDT', ['usdt', 'tether', 'टेदर', 'यूएसडीटी']],
  ]),
);

const U = ['u', 'yu', 'you', 'यू'];
const S = ['s', 'es', 'ess', 'एस'];
const D = ['d', 'dee', 'di', 'डी'];
const C = ['c', 'see', 'si', 'cee', 'सी'];
const T = ['t', 'tee', 'ti', 'टी'];
const O = ['o', 'oh', 'ओ'];
const L = ['l', 'el', 'ell', 'एल'];

/** Every way of spelling one ticker letter by letter, from the letter names above. */
function spelled(letters: readonly (readonly string[])[]): string[][] {
  return letters.reduce<string[][]>(
    (prefixes, names) => prefixes.flatMap((prefix) => names.map((name) => [...prefix, name])),
    [[]],
  );
}

/** Multi-word names: "usd coin", "u s d c", "yu es dee see", "यू एस डी सी". */
export const ASSET_PHRASES: readonly (readonly [readonly string[], TokenSymbol])[] = [
  [['usd', 'coin'], 'USDC'],
  [['usd', 'c'], 'USDC'],
  [['usd', 't'], 'USDT'],
  ...spelled([U, S, D, C]).map((words) => [words, 'USDC'] as const),
  ...spelled([U, S, D, T]).map((words) => [words, 'USDT'] as const),
  ...spelled([S, O, L]).map((words) => [words, 'SOL'] as const),
];

/**
 * Tokens outside the beta that people ask for. Naming one gets
 * `unknown_token`. A word in a token's place that is in capitals ("BOME") or
 * followed by "coin" or "token" counts too.
 */
export const OTHER_ASSETS: ReadonlySet<string> = new Set(
  keyed(
    spellings([
      [
        true,
        [
          'btc',
          'bitcoin',
          'bitcoins',
          'बिटकॉइन',
          'बिटकोइन',
          'eth',
          'ethereum',
          'ether',
          'ईथर',
          'इथेरियम',
          'bonk',
          'jup',
          'wif',
          'doge',
          'dogecoin',
          'pepe',
          'shib',
          'trump',
          'bnb',
          'xrp',
          'matic',
          'ada',
          'avax',
          'ray',
          'pyth',
          'jto',
          'msol',
          'jitosol',
          'wbtc',
          'cbbtc',
          'pyusd',
          'usde',
          'dai',
          'busd',
          'fdusd',
          'eurc',
          'render',
          'hnt',
          'orca',
          'popcat',
          'fartcoin',
          'pengu',
          'sui',
          'ton',
          'trx',
          'ltc',
        ],
      ],
    ]),
  ).keys(),
);

/** Words that mark the word before them as a token's name: "BOME coin", "xyz token". */
export const COIN_WORDS: ReadonlySet<string> = new Set(
  keyed(spellings([[true, ['coin', 'coins', 'token', 'tokens', 'कॉइन', 'टोकन']]])).keys(),
);
