/** The nukta: ज़ and ज, ड़ and ड are written both ways for the same word. */
const NUKTA = /़/g;
/** Chandrabindu, often typed as anusvara: पाँच and पांच. */
const CHANDRABINDU = /ँ/g;
const ANUSVARA = 'ं';
/**
 * Phone keyboards curl the apostrophe, and some type another mark: "don’t" is
 * "don't". An acute accent alone is here too, since NFKC turns it into a space
 * and a combining mark, which would split the word.
 */
const APOSTROPHES = /(?<=\p{L})[’‘ʼ′＇`´](?=\p{L})/gu;
/** Devanagari digits, as Hindi keyboards and speech-to-text write them. */
const DEVANAGARI_DIGITS = /[०-९]/g;

/** Every apostrophe inside a word written as the straight one. */
export const straightenApostrophes = (text: string): string => text.replace(APOSTROPHES, "'");

/**
 * The form a word is looked up in: straight apostrophes, NFKC, lower case,
 * Devanagari digits as ASCII, nukta dropped and chandrabindu written as
 * anusvara, so हज़ार and हजार, पाँच and पांच, USDC and usdc are one word each.
 */
export function wordKey(word: string): string {
  return straightenApostrophes(word)
    .normalize('NFKC')
    .toLowerCase()
    .replace(DEVANAGARI_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(NUKTA, '')
    .replace(CHANDRABINDU, ANUSVARA);
}

/**
 * A lookup table from the key of each spelling to its value. Throws if two
 * spellings with different values share a key, so a lexicon can't hold a
 * word that means two numbers.
 */
export function keyed<T>(entries: Iterable<readonly [string, T]>): ReadonlyMap<string, T> {
  const map = new Map<string, T>();
  for (const [word, value] of entries) {
    const key = wordKey(word);
    const existing = map.get(key);
    if (existing !== undefined && existing !== value) {
      throw new Error(`The lexicon gives "${key}" two meanings.`);
    }
    map.set(key, value);
  }
  return map;
}

/** Each value with every one of its spellings, flattened for `keyed`. */
export function spellings<T>(table: Iterable<readonly [T, readonly string[]]>): [string, T][] {
  const entries: [string, T][] = [];
  for (const [value, words] of table) for (const word of words) entries.push([word, value]);
  return entries;
}
