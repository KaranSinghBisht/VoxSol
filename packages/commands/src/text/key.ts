/** The nukta: ज़ and ज, ड़ and ड are written both ways for the same word. */
const NUKTA = /़/g;
/** Chandrabindu, often typed as anusvara: पाँच and पांच. */
const CHANDRABINDU = /ँ/g;
const ANUSVARA = 'ं';
/** Devanagari digits, as Hindi keyboards and speech-to-text write them. */
const DEVANAGARI_DIGITS = /[०-९]/g;

/**
 * The form a word is looked up in: NFKC, lower case, Devanagari digits as
 * ASCII, nukta dropped and chandrabindu written as anusvara, so हज़ार and
 * हजार, पाँच and पांच, USDC and usdc are one word each.
 */
export function wordKey(word: string): string {
  return word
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
